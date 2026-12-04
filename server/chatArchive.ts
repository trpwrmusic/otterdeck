// Archiving and deleting chats.
//
// Archived chats stay where Claude keeps them; Otterdeck only stops listing them (Chats page,
// "Weitermachen", search). Deleting removes the chat from this computer for good: the transcript in
// every folder it was copied to, its subagent and tool-result folder, session-env and file-history,
// and its lines in Claude's input history, in every account. There is no trash and no undo.

import fs from 'node:fs';
import path from 'node:path';
import { listAccounts } from './claudeData.ts';
import { data, save } from './store.ts';

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const archived = () => (data.archived ??= []);

export const isArchived = (sessionId: string) => archived().includes(sessionId);

export function setArchived(sessionId: string, on: boolean) {
  // Claude's session ids, or Antigravity's conversation ids.
  if (!/^[\w-]{6,80}$/.test(sessionId)) throw new Error('Ungültiger Chat.');
  const list = archived().filter((id) => id !== sessionId);
  if (on) list.push(sessionId);
  data.archived = list;
  save();
}

/** Every file and folder that belongs to this chat, in all accounts. */
function chatFiles(sessionId: string) {
  const out: string[] = [];
  for (const acc of listAccounts()) {
    const root = path.join(acc.dir, 'projects');
    let dirs: string[] = [];
    try {
      dirs = fs.readdirSync(root);
    } catch {}
    for (const d of dirs)
      for (const f of [path.join(root, d, `${sessionId}.jsonl`), path.join(root, d, sessionId)]) if (fs.existsSync(f)) out.push(f);
    for (const sub of ['session-env', 'file-history']) {
      const f = path.join(acc.dir, sub, sessionId);
      if (fs.existsSync(f)) out.push(f);
    }
  }
  return out;
}

/** Drops the chat's lines from an account's history.jsonl (what the arrow-up key brings back). */
function dropHistory(accountDir: string, sessionId: string) {
  const file = path.join(accountDir, 'history.jsonl');
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return;
  }
  const mark = `"sessionId":"${sessionId}"`;
  if (!text.includes(mark)) return;
  const kept = text.split('\n').filter((l) => !l.includes(mark));
  const tmp = file + '.otter-tmp';
  fs.writeFileSync(tmp, kept.join('\n'));
  fs.renameSync(tmp, file);
}

/** Removes the chat from this computer. */
export function deleteChat(sessionId: string) {
  if (!SESSION_ID.test(sessionId)) throw new Error('Ungültiger Chat.');
  const files = chatFiles(sessionId);
  if (!files.some((f) => f.endsWith('.jsonl'))) throw new Error('Diesen Chat gibt es nicht mehr.');
  try {
    // A moment of patience for a Claude that is just closing and still holds the file (Windows).
    for (const f of files) fs.rmSync(f, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (err) {
    const busy = /EBUSY|EPERM|EACCES/.test(String((err as NodeJS.ErrnoException).code));
    throw new Error(busy ? 'Der Chat ist gerade in Benutzung. Versuch es gleich noch einmal.' : (err as Error).message);
  }
  for (const acc of listAccounts()) {
    try {
      dropHistory(acc.dir, sessionId);
    } catch {}
  }
  if (isArchived(sessionId)) setArchived(sessionId, false);
}
