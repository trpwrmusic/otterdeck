// "Chats ordnen": Claude looks at the titles and folders of your recent chats and suggests
// projects for them. Nothing changes until you take the suggestion (applyChatSort): then folders
// become projects, chats from the home folder get a topic folder of their own, and chats are
// copied (never moved) into the project they belong to.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Chat, ChatSortPlan, ChatSortProject } from '../shared/types.ts';
import { allChats, attachChat, encodeProjectDir } from './claudeData.ts';
import { HOME, claudeBin } from './config.ts';
import { newId, samePath, type ProjectRecord } from './store.ts';

/** How many of the newest chats Claude gets to see. */
const LOOK_AT = 150;
export const SORT_PARENT = path.join(HOME, 'Projekte');

const SCHEMA = {
  type: 'object',
  properties: {
    projects: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          group: { type: ['string', 'null'] },
          folder: { type: ['string', 'null'] },
          chats: { type: 'array', items: { type: 'integer' } },
        },
        required: ['name', 'group', 'folder', 'chats'],
      },
    },
  },
  required: ['projects'],
};

const tilde = (p: string) => (samePath(p, HOME) ? '~' : p.toLowerCase().startsWith(HOME.toLowerCase() + path.sep) ? '~' + p.slice(HOME.length) : p);
const untilde = (p: string) => (p === '~' ? HOME : p.startsWith('~/') || p.startsWith('~\\') ? path.join(HOME, p.slice(2)) : p);
const nameOf = (p: ProjectRecord) => p.name || path.basename(p.path);
const realFolder = (cwd: string | null) => !!cwd && !samePath(cwd, HOME) && fs.existsSync(cwd);

function prompt(chats: Chat[], projects: ProjectRecord[]) {
  const known = projects
    .filter((p) => !p.free)
    .map((p) => `- ${tilde(p.path)} · ${nameOf(p)}${p.group ? ` · Gruppe ${p.group}` : ''}`)
    .join('\n');
  const list = chats
    .map((c, i) => `#${i} | ${new Date(c.updatedAt).toISOString().slice(0, 10)} | ${realFolder(c.cwd) ? tilde(c.cwd!) : '~'} | ${c.title}`)
    .join('\n');
  return `Du ordnest Claude-Code-Chats in Projekte für die App Otterdeck. Ein Projekt ist ein Ordner.
Unten stehen die letzten Chats (Nummer | Datum | Ordner | Titel) und die Projekte, die es schon gibt.

Regeln:
- Chats in einem echten Arbeitsordner gehören zu diesem Ordner: ein Projekt mit "folder" genau so geschrieben wie in der Liste.
- Chats im Benutzerordner (~) ordnest du nach Thema. Passt einer klar zu einem Ordner-Projekt, kommt er dorthin.
  Sonst bildest du Themen-Projekte mit "folder": null, aber nur für Themen mit mindestens zwei Chats oder einem klar eigenständigen Vorhaben.
  Einzelne kurze Fragen lässt du weg, sie bleiben unter „Freie Chats“.
- Zusammengehörige Projekte (etwa App und Website desselben Kunden) bekommen denselben "group"-Namen, sonst null.
  Bestehende Gruppen übernimmst du.
- Namen kurz und sprechend, ohne Datum, in der Sprache der Chat-Titel. Bestehende Projekte behalten ihren Namen.
- Jeder Chat höchstens einmal.

Bestehende Projekte:
${known || '(noch keine)'}

Chats:
${list}`;
}

function runClaude(text: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'otter-sort-'));
    const child = execFile(
      claudeBin(),
      // No tools, no sessions saved, no MCP servers, no hooks from the user's settings: just the answer.
      ['-p', '--output-format', 'json', '--json-schema', JSON.stringify(SCHEMA), '--model', 'sonnet', '--tools', '', '--no-session-persistence', '--strict-mcp-config', '--setting-sources', 'project'],
      { cwd, timeout: 5 * 60_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
      (err, out, stderr) => {
        fs.rmSync(cwd, { recursive: true, force: true });
        let j: any = null;
        try {
          j = JSON.parse(String(out));
        } catch {}
        if (j?.is_error || (err && !j)) {
          const why = String(j?.result ?? stderr ?? err?.message ?? '').trim().split('\n').pop() || 'unbekannter Fehler';
          return reject(new Error(/login|auth|401/i.test(why) ? 'Claude ist auf diesem Computer noch nicht angemeldet. Starte einmal einen Chat und melde dich an.' : `Claude konnte nicht antworten: ${why}`));
        }
        let plan = j?.structured_output;
        if (!plan && typeof j?.result === 'string') {
          const m = j.result.match(/\{[\s\S]*\}/);
          try {
            plan = m ? JSON.parse(m[0]) : null;
          } catch {}
        }
        if (!plan || !Array.isArray(plan.projects)) return reject(new Error('Claudes Antwort ließ sich nicht lesen. Versuch es noch einmal.'));
        resolve(plan);
      },
    );
    child.stdin?.end(text);
  });
}

/** Asks Claude for a suggestion. Leaves out what is already sorted, so only changes come back. */
export async function planChatSort(projects: ProjectRecord[]): Promise<ChatSortPlan> {
  const chats = allChats(projects, LOOK_AT);
  if (!chats.length) return { projects: [], parent: SORT_PARENT, looked: 0 };
  const raw = await runClaude(prompt(chats, projects));
  const used = new Set<number>();
  const out: ChatSortProject[] = [];
  for (const r of raw.projects as any[]) {
    const name = String(r?.name ?? '').replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!name || /^\.+$/.test(name)) continue;
    const mine = (Array.isArray(r.chats) ? r.chats : [])
      .map(Number)
      .filter((i: number) => Number.isInteger(i) && chats[i] && !used.has(i) && (used.add(i), true))
      .map((i: number) => chats[i]);
    // The folder must be one Claude was shown; anything else (or the home folder) is a new topic folder.
    let folder: string | null = typeof r.folder === 'string' ? untilde(r.folder.trim()) : null;
    const shown = !!folder && (chats.some((c) => !!c.cwd && samePath(c.cwd, folder!)) || projects.some((p) => !p.free && samePath(p.path, folder!)));
    if (!shown || !realFolder(folder)) folder = null;
    let existing = folder ? projects.find((p) => !p.free && samePath(p.path, folder!)) : undefined;
    if (!folder) {
      existing = projects.find((p) => !p.free && nameOf(p).toLowerCase() === name.toLowerCase());
      if (existing) folder = existing.path;
    }
    if (!mine.length && !existing) continue;
    const group = typeof r.group === 'string' && r.group.trim() ? r.group.trim().slice(0, 40) : null;
    const target = folder ? encodeProjectDir(folder).toLowerCase() : null;
    const toCopy = mine.filter((c: Chat) => c.dir.toLowerCase() !== target);
    // Already a project, nothing to copy, group unchanged: no news.
    if (existing && !toCopy.length && (group ?? null) === (existing.group ?? null)) continue;
    out.push({ name: existing ? nameOf(existing) : name, group, folder, projectId: existing?.id ?? null, chats: mine });
  }
  // Same topic twice (Claude sometimes splits): merge by folder or name.
  const merged: ChatSortProject[] = [];
  for (const p of out) {
    const twin = merged.find((m) => (p.folder && m.folder ? samePath(p.folder, m.folder) : !p.folder && !m.folder && m.name.toLowerCase() === p.name.toLowerCase()));
    if (twin) twin.chats.push(...p.chats);
    else merged.push(p);
  }
  return { projects: merged, parent: SORT_PARENT, looked: chats.length };
}

export interface ApplyResult {
  projects: number;
  copied: number;
  errors: string[];
}

/**
 * Takes the suggestion (as the window sends it back, possibly with projects left out). Projects are
 * added quietly (lastUsed 0): their chats decide where they show up in the sidebar.
 */
export function applyChatSort(body: any, projects: ProjectRecord[], add: (rec: ProjectRecord) => void): ApplyResult {
  const res: ApplyResult = { projects: 0, copied: 0, errors: [] };
  const given = untilde(String(body?.parent || SORT_PARENT).trim());
  // A relative path would land in Otterdeck's own folder.
  if (!path.isAbsolute(given)) return { ...res, errors: [`„${given}“ ist kein vollständiger Pfad für die neuen Ordner.`] };
  const parent = path.resolve(given);
  for (const s of Array.isArray(body?.projects) ? body.projects : []) {
    const name = String(s?.name ?? '').trim();
    try {
      let dir: string;
      if (typeof s.folder === 'string' && s.folder) {
        dir = path.resolve(s.folder);
        if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error('Den Ordner gibt es nicht mehr.');
      } else {
        if (!name || /[<>:"/\\|?*\x00-\x1f]/.test(name) || /^\.+$/.test(name)) throw new Error('Ungültiger Name.');
        dir = path.join(parent, name);
        // A folder of that name is used as it is (it may be yours already).
        if (fs.existsSync(dir) && !fs.statSync(dir).isDirectory()) throw new Error(`${dir} ist eine Datei.`);
        fs.mkdirSync(dir, { recursive: true });
      }
      let p = projects.find((x) => !x.free && samePath(x.path, dir));
      if (!p) {
        p = { id: newId(), path: dir, addedAt: Date.now(), lastUsed: 0 };
        if (name && name.toLowerCase() !== path.basename(dir).toLowerCase()) p.name = name;
        add(p);
        res.projects++;
      }
      const group = typeof s.group === 'string' ? s.group.trim() : '';
      if (group) p.group = group;
      for (const c of Array.isArray(s.chats) ? s.chats : []) {
        try {
          if (attachChat({ account: String(c.account), dir: String(c.dir), sessionId: String(c.sessionId) }, dir).copied) res.copied++;
        } catch (err) {
          res.errors.push(`${c.title ?? c.sessionId}: ${(err as Error).message}`);
        }
      }
    } catch (err) {
      res.errors.push(`${name || 'Projekt'}: ${(err as Error).message}`);
    }
  }
  return res;
}
