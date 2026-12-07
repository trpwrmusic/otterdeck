// "Abgeben": a Claude task moves to another Otterdeck in the tailnet (a server, or another PC) and
// later comes back. Any machine can hand over and take over (machines.ts finds them). Both sides live
// in this file:
//
//   from                                     to
//   ----                                     --
//   snapshot working tree → otter/<id>       POST /api/handoff/upload  (bundle, transcript)
//   git bundle + chat transcript   ───────►  POST /api/handoff/start   → clone, resume chat, prompt
//                                            Claude works; phone talks to the server directly
//   "Zurückholen"                  ◄───────  GET  /api/handoff/<id>/result (bundle of the result)
//   apply changes, resume chat               GET  /api/handoff/<id>/transcript, POST …/close
//
// The two talk over Tailscale; the receiver's `tailscale serve` adds the caller's identity, which it
// checks like any other remote request (remote.ts).

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { CLAUDE_TOKEN_FILE, DATA_DIR, DEFAULT_CLAUDE_DIR, HOME, SERVER_MODE, SETTINGS } from './config.ts';
import { data, newId, save, type HandoffRecord } from './store.ts';
import { closeTab, createTab, tabs } from './tabs.ts';
import { machine, machineOnline, remoteTab, selfName } from './machines.ts';
import { tailnetFetch, type TailnetResponse } from './tailnet.ts';
import { encodeProjectDir } from './claudeData.ts';
import type { HandoffView } from '../shared/types.ts';

const HANDOFF_DIR = path.join(DATA_DIR, 'handoff');
/** Server: where handed-over tasks get their own checkout. */
export const FOUND_TASK_DIR = path.join(HOME, 'otter-tasks');
const TASK_DIR = SETTINGS.taskDir || FOUND_TASK_DIR;

function git(cwd: string, args: string[], env?: Record<string, string>): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      ['-c', 'core.quotepath=off', ...args],
      { cwd, env: { ...process.env, ...env }, maxBuffer: 256 * 1024 * 1024, windowsHide: true, encoding: 'utf8' },
      (err, stdout, stderr) => (err ? reject(new Error((stderr || err.message).trim())) : resolve(stdout.trim())),
    );
  });
}

/**
 * Everything in the folder as one commit on top of HEAD (tracked changes and new files, respecting
 * .gitignore) without touching the real index or working tree.
 */
async function snapshot(dir: string, message: string): Promise<string> {
  const index = path.join(os.tmpdir(), `otter-index-${newId()}`);
  const env = { GIT_INDEX_FILE: index };
  try {
    const head = await git(dir, ['rev-parse', '--verify', '-q', 'HEAD']).catch(() => '');
    if (head) await git(dir, ['read-tree', 'HEAD'], env);
    await git(dir, ['add', '-A'], env);
    const tree = await git(dir, ['write-tree'], env);
    const who = { GIT_AUTHOR_NAME: 'Otterdeck', GIT_AUTHOR_EMAIL: 'otterdeck@localhost', GIT_COMMITTER_NAME: 'Otterdeck', GIT_COMMITTER_EMAIL: 'otterdeck@localhost' };
    return await git(dir, ['commit-tree', tree, ...(head ? ['-p', head] : []), '-m', message], who);
  } finally {
    fs.rmSync(index, { force: true });
  }
}

/** Rewrites the working folder recorded in each line of a transcript (laptop path ↔ server path). */
function moveTranscript(text: string, cwd: string) {
  return text
    .split('\n')
    .map((line) => {
      if (!line.trim()) return line;
      try {
        const j = JSON.parse(line);
        if (typeof j.cwd === 'string') j.cwd = cwd;
        return JSON.stringify(j);
      } catch {
        return line;
      }
    })
    .join('\n');
}

const chatFile = (account: string, dir: string, sessionId: string) => path.join(account, 'projects', encodeProjectDir(dir), `${sessionId}.jsonl`);

// =====================================================================================
// server side
// =====================================================================================

/** Claude's first start on a fresh machine asks about theme and folder trust; answer that up front. */
function prepareClaude(dir: string) {
  const file = path.join(HOME, '.claude.json');
  let cfg: any = {};
  try {
    cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {}
  cfg.hasCompletedOnboarding = true;
  cfg.theme ??= 'dark';
  cfg.projects ??= {};
  const key = dir.replace(/\\/g, '/');
  cfg.projects[key] = { ...(cfg.projects[key] ?? {}), hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true };
  fs.writeFileSync(file, JSON.stringify(cfg, null, 2));
}

async function readRaw(req: http.IncomingMessage, file: string, limit = 500 * 1024 * 1024) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const out = fs.createWriteStream(file);
  let size = 0;
  try {
    for await (const c of req) {
      size += c.length;
      if (size > limit) throw new Error('Zu groß.');
      out.write(c);
    }
  } catch (err) {
    out.destroy();
    fs.rmSync(file, { force: true });
    throw err;
  }
  await new Promise((r) => out.end(r));
  return size;
}

const safeId = (s: unknown) => (typeof s === 'string' && /^[a-f0-9]{6,32}$/.test(s) ? s : null);

export function serverInfo() {
  let tokenAt: number | null = null;
  try {
    tokenAt = fs.statSync(CLAUDE_TOKEN_FILE).mtimeMs;
  } catch {}
  // takesTasks: this Otterdeck accepts handed-over tasks (also as a PC); machines.ts reads it.
  return { app: 'otterdeck', server: SERVER_MODE, hostname: os.hostname(), name: os.hostname(), takesTasks: true, tokenAt, freeMemory: os.freemem(), totalMemory: os.totalmem() };
}

export function storeToken(token: string) {
  if (!/^sk-ant-oat01-[A-Za-z0-9_-]{20,}$/.test(token)) throw new Error('Das sieht nicht wie ein Claude-Schlüssel aus.');
  fs.writeFileSync(CLAUDE_TOKEN_FILE, token + '\n', { mode: 0o600 });
  fs.chmodSync(CLAUDE_TOKEN_FILE, 0o600);
}

export async function receiveUpload(req: http.IncomingMessage, id: string, kind: string) {
  if (!safeId(id) || !/^(bundle|transcript)$/.test(kind)) throw new Error('id/kind');
  return readRaw(req, path.join(HANDOFF_DIR, id, kind));
}

export async function startTask(body: any) {
  const id = safeId(body.id);
  if (!id) throw new Error('id');
  const name = String(body.name ?? 'aufgabe').replace(/[^\w.-]+/g, '-').slice(0, 40) || 'aufgabe';
  const dir = path.join(TASK_DIR, `${name}-${id}`);
  const bundle = path.join(HANDOFF_DIR, id, 'bundle');
  if (!fs.existsSync(bundle)) throw new Error('Kein Code hochgeladen.');
  fs.mkdirSync(TASK_DIR, { recursive: true });
  if (!fs.existsSync(dir)) await git(TASK_DIR, ['clone', '-q', '-b', `otter/${id}`, bundle, dir]);
  await git(dir, ['remote', 'remove', 'origin']).catch(() => {});
  // Commits Claude makes there need a name.
  await git(dir, ['config', 'user.name', String(body.gitName || 'Otterdeck')]);
  await git(dir, ['config', 'user.email', String(body.gitEmail || 'otterdeck@localhost')]);
  const base = await git(dir, ['rev-parse', 'HEAD']);

  // The conversation so far, so Claude continues with everything it knew on the laptop.
  let resume: string | undefined;
  const transcript = path.join(HANDOFF_DIR, id, 'transcript');
  const sessionId = typeof body.sessionId === 'string' && /^[\w-]{8,64}$/.test(body.sessionId) ? body.sessionId : null;
  if (sessionId && fs.existsSync(transcript)) {
    const dest = chatFile(DEFAULT_CLAUDE_DIR, dir, sessionId);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, moveTranscript(fs.readFileSync(transcript, 'utf8'), dir));
    resume = sessionId;
  }
  prepareClaude(dir);

  const now = Date.now();
  const from = String(body.fromName ?? '').trim().slice(0, 40);
  const project = { id: newId(), path: dir, name: String(body.title || name).slice(0, 60), group: from ? `Von ${from}` : 'Vom Laptop', addedAt: now, lastUsed: now, handoff: { id, base, from: String(body.from ?? '') } };
  data.projects.push(project);
  save();
  const mode = typeof body.mode === 'string' ? body.mode : undefined;
  const tab = createTab(project.id, 'claude', resume, String(body.prompt ?? '').trim() || undefined, undefined, { mode });
  return { projectId: project.id, tabId: tab.rec.id };
}

function taskProject(id: string) {
  return data.projects.find((p) => p.handoff?.id === id) ?? null;
}

/** The result as a git bundle on top of the state that was handed over. */
export async function resultBundle(id: string) {
  const p = taskProject(id);
  if (!p?.handoff) throw new Error('Diese Aufgabe gibt es dort nicht (mehr).');
  const busy = data.tabs.some((t) => t.projectId === p.id && tabs.get(t.id)?.status === 'working');
  if (busy) throw new Error('Claude arbeitet dort noch. Warte, bis er fertig ist, oder halte ihn an.');
  const done = await snapshot(p.path, 'Otterdeck: Ergebnis der abgegebenen Aufgabe');
  await git(p.path, ['update-ref', `refs/heads/otter/${id}-done`, done]);
  const file = path.join(HANDOFF_DIR, id, 'result.bundle');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const range = done === p.handoff.base ? [`otter/${id}-done`] : [`otter/${id}-done`, `^${p.handoff.base}`];
  await git(p.path, ['bundle', 'create', file, ...range]);
  return { file, done };
}

export function resultTranscript(id: string) {
  const p = taskProject(id);
  if (!p) return null;
  const rec = data.tabs.find((t) => t.projectId === p.id && t.kind === 'claude');
  const tab = rec ? tabs.get(rec.id) : undefined;
  const file = tab?.transcriptFile();
  if (!file || !fs.existsSync(file)) return null;
  return { file, sessionId: path.basename(file, '.jsonl') };
}

export function closeTask(id: string) {
  const p = taskProject(id);
  if (!p) return;
  for (const t of data.tabs.filter((t) => t.projectId === p.id)) closeTab(t.id);
  data.projects = data.projects.filter((x) => x.id !== p.id);
  save();
  // The checkout stays in ~/otter-tasks for a while, in case something has to be looked up.
  fs.rmSync(path.join(HANDOFF_DIR, id), { recursive: true, force: true });
}

// =====================================================================================
// handing over (the machine the task comes from)
// =====================================================================================

const nameOf = (url: string) => data.machines?.find((m) => url.startsWith(m.url))?.name ?? new URL(url).hostname.split('.')[0];

/** A request to another Otterdeck in the tailnet, errors as readable messages. */
async function call(base: string, pathname: string, init: { method?: string; body?: string | Buffer; json?: unknown; timeout?: number } = {}): Promise<TailnetResponse> {
  const body = init.json !== undefined ? JSON.stringify(init.json) : init.body;
  let res: TailnetResponse;
  try {
    res = await tailnetFetch(base + pathname, {
      method: init.method ?? (body !== undefined ? 'POST' : 'GET'),
      body,
      // The other side checks the origin like for any page request.
      headers: { origin: base, ...(init.json !== undefined ? { 'content-type': 'application/json' } : {}) },
      timeout: init.timeout ?? 120_000,
    });
  } catch (err) {
    throw new Error(`${nameOf(base)} ist nicht erreichbar (${(err as Error).message}). Läuft Otterdeck dort, und ist Tailscale an?`);
  }
  if (!res.ok) {
    const j: any = await res.json().catch(() => ({}));
    throw new Error(j.error || `${nameOf(base)}: ${res.status}`);
  }
  return res;
}

/** The machine a task goes to: the one asked for, or the only one there is. */
function target(machineId?: string) {
  const able = (data.machines ?? []).filter((m) => m.takesTasks);
  const m = machineId ? machine(machineId) : able.length === 1 ? able[0] : null;
  if (!m) throw new Error(machineId ? 'Diesen Rechner gibt es nicht (mehr).' : 'Wähle, an welchen Rechner die Aufgabe geht.');
  if (!m.takesTasks) throw new Error(`Das Otterdeck auf ${m.name} ist zu alt, um Aufgaben anzunehmen. Aktualisiere es dort.`);
  if (m.kind === 'server' && !m.tokenAt) throw new Error(`Auf ${m.name} fehlt noch der Claude-Schlüssel. Einrichten im Seitenbereich eines Projekts, Karte „Rechner“.`);
  if (machineOnline(m.id) === false) throw new Error(`${m.name} ist gerade nicht erreichbar.`);
  return m;
}

/** Starts `claude setup-token` in a tab and sends the key to that server as soon as it appears. */
export function connectToken(projectId: string, machineId: string, onDone: (err: Error | null, name: string) => void) {
  const m = machine(machineId);
  if (!m) throw new Error('Diesen Rechner gibt es nicht (mehr).');
  const tab = createTab(projectId, 'shell', undefined, undefined, undefined, { setupToken: true });
  let seen = '';
  const watch = (d: string) => {
    // Strip colours and line breaks the terminal may put inside the long token.
    seen = (seen + d.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, '').replace(/[\r\n]/g, '')).slice(-4000);
    const found = seen.match(/sk-ant-oat01-[A-Za-z0-9_-]{60,}/);
    if (!found) return;
    tab.watchers.delete(watch);
    // Give the terminal a moment so the whole token has arrived.
    setTimeout(async () => {
      const full = (seen.match(/sk-ant-oat01-[A-Za-z0-9_-]+/) ?? found)[0];
      try {
        await call(m.url, '/api/server/token', { json: { token: full } });
        m.tokenAt = Date.now();
        save();
        closeTab(tab.rec.id); // the token is on that screen; don't leave it around
        onDone(null, m.name);
      } catch (err) {
        onDone(err as Error, m.name);
      }
    }, 600);
  };
  tab.watchers.add(watch);
  return tab.rec.id;
}

export async function handOff(tabId: string, prompt: string, gitName?: string, gitEmail?: string, machineId?: string) {
  const tab = tabs.get(tabId);
  if (!tab || tab.rec.kind !== 'claude') throw new Error('Nur Claude-Tabs lassen sich abgeben.');
  if (tab.status === 'working') throw new Error('Claude arbeitet gerade. Warte, bis er fertig ist, oder halte ihn an.');
  const project = data.projects.find((p) => p.id === tab.rec.projectId);
  if (!project) throw new Error('Projekt fehlt.');
  const top = await git(project.path, ['rev-parse', '--show-toplevel']).catch(() => null);
  if (!top) throw new Error('Abgeben geht im Moment nur bei Git-Projekten.');
  const m = target(machineId);

  const id = newId();
  const base = await snapshot(project.path, `Otterdeck: Stand beim Abgeben an ${m.name}\n\n${prompt}`);
  await git(project.path, ['update-ref', `refs/heads/otter/${id}`, base]);
  const bundle = path.join(HANDOFF_DIR, `${id}.bundle`);
  fs.mkdirSync(HANDOFF_DIR, { recursive: true });
  await git(project.path, ['bundle', 'create', bundle, `otter/${id}`]);
  try {
    await call(m.url, `/api/handoff/upload?id=${id}&kind=bundle`, { method: 'POST', body: fs.readFileSync(bundle), timeout: 300_000 });
    const chat = tab.transcriptFile();
    const sessionId = chat && fs.existsSync(chat) ? path.basename(chat, '.jsonl') : null;
    if (chat && sessionId) await call(m.url, `/api/handoff/upload?id=${id}&kind=transcript`, { method: 'POST', body: fs.readFileSync(chat) });
    const title = tab.view().title && tab.view().title !== 'Claude' ? tab.view().title : project.name || path.basename(project.path);
    const res = await call(m.url, '/api/handoff/start', {
      json: { id, name: path.basename(project.path), title, from: project.path, fromName: selfName(), sessionId, prompt, mode: tab.view().mode ?? undefined, gitName, gitEmail },
    });
    const { projectId: serverProjectId, tabId: serverTabId } = await res.json();
    const rec: HandoffRecord = { id, projectId: project.id, title, prompt, base, serverProjectId, serverTabId, createdAt: Date.now(), machineId: m.id, machineName: m.name, url: m.url };
    (data.handoffs ??= []).push(rec);
    save();
    // The tab here stops, so the same chat doesn't go on in two places.
    closeTab(tabId);
    return rec;
  } finally {
    fs.rmSync(bundle, { force: true });
  }
}

/** Where a handed-over task runs (older records: the one server of data.server). */
const urlOf = (h: HandoffRecord) => (h.machineId ? machine(h.machineId)?.url : undefined) ?? h.url ?? data.server?.url ?? null;

export async function bringBack(id: string) {
  const h = data.handoffs?.find((x) => x.id === id && !x.returnedAt);
  if (!h) throw new Error('Diese Aufgabe gibt es nicht (mehr).');
  const project = data.projects.find((p) => p.id === h.projectId);
  if (!project) throw new Error('Das Projekt fehlt hier.');
  const base = urlOf(h);
  if (!base) throw new Error('Der Rechner dieser Aufgabe ist nicht mehr bekannt.');

  // 1. code: fetch the result and put its changes into the working tree, unstaged
  const res = await call(base, `/api/handoff/${id}/result`, { timeout: 300_000 });
  const file = path.join(HANDOFF_DIR, `${id}-result.bundle`);
  fs.mkdirSync(HANDOFF_DIR, { recursive: true });
  fs.writeFileSync(file, await res.buffer());
  let conflict = false;
  try {
    await git(project.path, ['fetch', '-q', file, `otter/${id}-done:refs/heads/otter/${id}-done`]);
    const diff = await git(project.path, ['diff', '--binary', h.base, `otter/${id}-done`]);
    if (diff) {
      const patch = path.join(HANDOFF_DIR, `${id}.patch`);
      fs.writeFileSync(patch, diff + '\n');
      try {
        await git(project.path, ['apply', '--whitespace=nowarn', patch]);
      } catch {
        // The folder here changed meanwhile: merge with conflict markers instead of failing.
        await git(project.path, ['apply', '--3way', '--whitespace=nowarn', patch]).catch(() => {
          conflict = true;
        });
      } finally {
        fs.rmSync(patch, { force: true });
      }
    }
  } finally {
    fs.rmSync(file, { force: true });
  }

  // 2. chat: the conversation from over there replaces the copy here, then it goes on here
  let tabId: string | null = null;
  try {
    const t = await call(base, `/api/handoff/${id}/transcript`);
    const sessionId = t.headers['x-otter-session'];
    if (sessionId && /^[\w-]{8,64}$/.test(sessionId)) {
      const account = project.account || DEFAULT_CLAUDE_DIR;
      const dest = chatFile(account, project.path, sessionId);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, moveTranscript(await t.text(), project.path));
      tabId = createTab(project.id, 'claude', sessionId).rec.id;
    }
  } catch {}

  if (!conflict) await call(base, `/api/handoff/${id}/close`, { method: 'POST' }).catch(() => {});
  h.returnedAt = Date.now();
  save();
  return { tabId, conflict, branch: `otter/${id}-done` };
}

// ---------- tasks handed away, for the sidebar ----------

export function handoffsView(): HandoffView[] {
  const legacy = data.server?.url ? new URL(data.server.url).hostname.toLowerCase() : '';
  return (data.handoffs ?? [])
    .filter((h) => !h.returnedAt)
    .map((h): HandoffView => {
      const machineId = h.machineId ?? legacy;
      const m = machine(machineId);
      const t = remoteTab(machineId, h.serverTabId);
      return {
        id: h.id,
        projectId: h.projectId,
        title: t?.title && t.title !== 'Claude' ? t.title : h.title,
        prompt: h.prompt,
        createdAt: h.createdAt,
        status: t?.status ?? null,
        question: t?.question ?? null,
        serverTabId: h.serverTabId,
        serverProjectId: h.serverProjectId,
        machineId,
        machineName: m?.name ?? h.machineName ?? 'Server',
        url: urlOf(h),
      };
    });
}
