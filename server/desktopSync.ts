// Chats started in Otterdeck also show up in the Claude desktop app (its "Code" sessions).
//
// The desktop app lists only sessions it has a record for: one small JSON file per session in
// <app data>/claude-code-sessions/<account uuid>/<org uuid>/local_<uuid>.json, pointing at the
// Claude Code session (cliSessionId). It reads them when it starts. To continue a session it runs
// Claude Code with its own config folder (~/.claude), so the transcript has to be there:
// chats of another account (e.g. ~/.claude-work) get a hard link there, the same file under a
// second name, so both sides always see the whole conversation.
//
// Otterdeck writes a record once per chat and keeps title, time and "archived" current, as long as
// the desktop app hasn't changed the file itself since. Deleting a chat removes its records.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { HOME } from './config.ts';
import { encodeProjectDir, transcriptInfo } from './claudeData.ts';
import { settings } from './settings.ts';
import { data, save } from './store.ts';

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The desktop app's data folder, or null when it isn't installed. */
const APP_DIR = (() => {
  const dir =
    process.platform === 'win32'
      ? path.join(process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming'), 'Claude')
      : process.platform === 'darwin'
        ? path.join(HOME, 'Library', 'Application Support', 'Claude')
        : path.join(process.env.XDG_CONFIG_HOME || path.join(HOME, '.config'), 'Claude');
  return fs.existsSync(dir) ? dir : null;
})();
const SESSIONS_DIR = APP_DIR ? path.join(APP_DIR, 'claude-code-sessions') : null;
/** The config folder the desktop app runs Claude Code with. */
const DESKTOP_CLAUDE = path.join(HOME, '.claude');

const same = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

/** Where the desktop app keeps the records of the account it is signed in with. */
function accountDir(): string | null {
  if (!SESSIONS_DIR) return null;
  // The folder the app wrote to last is the account it uses.
  let best: { dir: string; at: number } | null = null;
  try {
    for (const acc of fs.readdirSync(SESSIONS_DIR, { withFileTypes: true })) {
      if (!acc.isDirectory() || !SESSION_ID.test(acc.name)) continue;
      for (const org of fs.readdirSync(path.join(SESSIONS_DIR, acc.name), { withFileTypes: true })) {
        if (!org.isDirectory() || !SESSION_ID.test(org.name)) continue;
        const dir = path.join(SESSIONS_DIR, acc.name, org.name);
        const at = fs.statSync(dir).mtimeMs;
        if (!best || at > best.at) best = { dir, at };
      }
    }
  } catch {}
  if (best) return best.dir;
  // Not used yet: the account Claude Code is signed in with in ~/.claude, which the app shares.
  try {
    const a = JSON.parse(fs.readFileSync(path.join(DESKTOP_CLAUDE, '.claude.json'), 'utf8')).oauthAccount;
    if (SESSION_ID.test(a?.accountUuid) && SESSION_ID.test(a?.organizationUuid)) return path.join(SESSIONS_DIR, a.accountUuid, a.organizationUuid);
  } catch {}
  return null;
}

/** A stable record id per chat, so a second sync finds its own file again. */
function recordId(sessionId: string) {
  const h = crypto.createHash('sha1').update('otterdeck:' + sessionId).digest('hex');
  return `local_${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Session ids the desktop app already has a record for (its own or ours). */
function knownSessions(dir: string) {
  const known = new Set<string>();
  let files: string[] = [];
  try {
    files = fs.readdirSync(dir);
  } catch {}
  for (const f of files) {
    if (!f.startsWith('local_') || !f.endsWith('.json')) continue;
    try {
      const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      for (const id of [r.cliSessionId, r.unarchivedCliSessionId, ...(Array.isArray(r.priorCliSessionIds) ? r.priorCliSessionIds : [])])
        if (typeof id === 'string') known.add(id);
    } catch {}
  }
  return known;
}

/** Makes the transcript reachable from ~/.claude (a hard link: one file, two names). */
function linkTranscript(account: string, cwd: string, sessionId: string): boolean {
  const name = `${sessionId}.jsonl`;
  const from = path.join(account, 'projects', encodeProjectDir(cwd), name);
  if (!fs.existsSync(from)) return false;
  if (same(account, DESKTOP_CLAUDE)) return true;
  const to = path.join(DESKTOP_CLAUDE, 'projects', encodeProjectDir(cwd), name);
  try {
    const a = fs.statSync(from);
    if (fs.existsSync(to)) {
      const b = fs.statSync(to);
      if (a.ino === b.ino && a.dev === b.dev) return true;
      // Two separate files: Claude Code rewrote one of them. The newer one wins.
      if (b.mtimeMs >= a.mtimeMs) return true;
      fs.rmSync(to);
    }
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.linkSync(from, to);
    return true;
  } catch {
    return false;
  }
}

interface Mine {
  file: string;
  /** Modification time after our last write: a different one means the desktop app changed it. */
  mtime: number;
}
const mine = () => (data.desktopRecords ??= {});

function writeRecord(file: string, record: object) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.otter-tmp';
  fs.writeFileSync(tmp, JSON.stringify(record, null, 2));
  fs.renameSync(tmp, file);
  return fs.statSync(file).mtimeMs;
}

/** Registers the Claude chats of Otterdeck's tabs with the desktop app, or brings their records up to date. */
export function syncDesktop(isArchived: (sessionId: string) => boolean) {
  if (!settings().desktopChats) return;
  const dir = accountDir();
  if (!dir) return;
  let known: Set<string> | null = null;
  let changed = false;
  for (const tab of data.tabs) {
    const id = tab.claudeSessionId;
    if (tab.kind !== 'claude' || !id || !SESSION_ID.test(id)) continue;
    const project = data.projects.find((p) => p.id === tab.projectId);
    if (!project) continue;
    const account = tab.account || DESKTOP_CLAUDE;
    const transcript = path.join(account, 'projects', encodeProjectDir(project.path), `${id}.jsonl`);
    let info: ReturnType<typeof transcriptInfo>;
    try {
      info = transcriptInfo(transcript);
    } catch {
      continue; // no transcript yet: Claude hasn't written the first message
    }
    if (!info.title) continue;
    const own = mine()[id];
    const record = (createdAt: number) => ({
      sessionId: path.basename(own?.file ?? recordId(id), '.json'),
      cliSessionId: id,
      cwd: project.path,
      originCwd: project.path,
      createdAt,
      lastActivityAt: info.lastAt ?? Date.now(),
      isArchived: isArchived(id),
      title: info.title,
      permissionMode: 'default',
      remoteMcpServersConfig: [],
    });
    if (own) {
      // Ours, and the desktop app hasn't touched it: keep title, time and archive state current.
      try {
        if (fs.statSync(own.file).mtimeMs !== own.mtime) continue;
        const old = JSON.parse(fs.readFileSync(own.file, 'utf8'));
        if (old.title === info.title && old.lastActivityAt === (info.lastAt ?? old.lastActivityAt) && old.isArchived === isArchived(id)) continue;
        if (!linkTranscript(account, project.path, id)) continue;
        own.mtime = writeRecord(own.file, record(old.createdAt ?? tab.createdAt));
        changed = true;
      } catch {
        // Gone (deleted in the desktop app): leave it gone.
      }
      continue;
    }
    known ??= knownSessions(dir);
    if (known.has(id)) continue;
    if (!linkTranscript(account, project.path, id)) continue;
    const file = path.join(dir, recordId(id) + '.json');
    try {
      mine()[id] = { file, mtime: writeRecord(file, record(tab.createdAt)) } satisfies Mine;
      known.add(id);
      changed = true;
    } catch {}
  }
  if (changed) save();
}

/** Removes the desktop app's records of a deleted chat (and the hard link went with the chat's files). */
export function forgetDesktop(sessionId: string) {
  delete mine()[sessionId];
  save();
  if (!SESSIONS_DIR) return;
  let accounts: string[] = [];
  try {
    accounts = fs.readdirSync(SESSIONS_DIR);
  } catch {
    return;
  }
  for (const acc of accounts) {
    let orgs: string[] = [];
    try {
      orgs = fs.readdirSync(path.join(SESSIONS_DIR, acc));
    } catch {
      continue;
    }
    for (const org of orgs) {
      const dir = path.join(SESSIONS_DIR, acc, org);
      let files: string[] = [];
      try {
        files = fs.readdirSync(dir);
      } catch {
        continue;
      }
      for (const f of files) {
        if (!f.startsWith('local_') || !f.endsWith('.json')) continue;
        try {
          const r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
          if (r.cliSessionId === sessionId) fs.rmSync(path.join(dir, f));
        } catch {}
      }
    }
  }
}
