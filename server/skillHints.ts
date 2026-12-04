// Short German hints for skills and own commands in the "/" menu: what each one does and when it is
// used. Their descriptions are often long and English; Claude (Haiku) writes the hints once, in the
// background, and they are kept until a description changes. "when" stays empty where the
// description doesn't say it clearly.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { askClaude } from './claudeOnce.ts';
import { DATA_DIR } from './config.ts';

export interface Hint {
  what: string;
  when: string;
}

const FILE = path.join(DATA_DIR, 'skill-hints.json');
/** At most this many in one call; the rest follow on the next look at the menu. */
const BATCH = 40;

let cache: Record<string, Hint> = {};
try {
  cache = JSON.parse(fs.readFileSync(FILE, 'utf8'));
} catch {}
let running = false;
let failedAt = 0;

const key = (name: string, raw: string) => `${name}:${crypto.createHash('sha1').update(raw).digest('hex').slice(0, 12)}`;

export function hintFor(name: string, raw: string): Hint | undefined {
  return raw ? cache[key(name, raw)] : undefined;
}

const SCHEMA = {
  type: 'object',
  properties: {
    skills: {
      type: 'array',
      items: {
        type: 'object',
        properties: { name: { type: 'string' }, what: { type: 'string' }, when: { type: 'string' } },
        required: ['name', 'what', 'when'],
      },
    },
  },
  required: ['skills'],
};

function prompt(list: { name: string; raw: string }[]) {
  return `Du bekommst Skills und Befehle von Claude Code, jeweils mit Name und Beschreibung. Schreib für jeden auf Deutsch:
- what: was er tut. Ein kurzer Satz ohne Punkt am Ende, höchstens 70 Zeichen. Fachbegriffe und Produktnamen bleiben.
- when: wann man ihn nutzt oder wann Claude ihn nimmt, beginnend mit „Wenn“ oder „Für“, höchstens 100 Zeichen. Nur wenn die Beschreibung das klar sagt; sonst ein leerer String. Nichts erfinden, nichts wiederholen, was schon in what steht.
Keine Gedankenstriche (weder — noch –). Gib jeden Namen genau so zurück, wie er hier steht.

${list.map((s) => `## ${s.name}\n${s.raw}`).join('\n\n')}`;
}

const clean = (s: unknown, n: number) => {
  const t = String(s ?? '').replace(/\s*[—–]\s*/g, ', ').replace(/\s+/g, ' ').replace(/\.$/, '').trim();
  return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t;
};

/** Writes the missing hints in the background; the menu shows them the next time it loads. */
export function fillHints(list: { name: string; raw: string }[]) {
  const missing = list.filter((s) => s.raw && !cache[key(s.name, s.raw)]).slice(0, BATCH);
  if (!missing.length || running || Date.now() - failedAt < 10 * 60_000) return;
  running = true;
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'otter-hints-'));
  askClaude({
    // No tools, no session saved, no MCP servers, no hooks from the user's settings: just the answer.
    args: ['--json-schema', JSON.stringify(SCHEMA), '--model', 'haiku', '--tools', '', '--no-session-persistence', '--strict-mcp-config', '--setting-sources', 'project'],
    input: prompt(missing),
    cwd,
    timeout: 3 * 60_000,
  })
    .then((j) => {
      let out = j?.structured_output;
      if (!out && typeof j?.result === 'string') {
        const m = j.result.match(/\{[\s\S]*\}/);
        try {
          out = m ? JSON.parse(m[0]) : null;
        } catch {}
      }
      const got = new Map<string, any>((Array.isArray(out?.skills) ? out.skills : []).map((r: any) => [String(r?.name ?? ''), r]));
      // Every one asked for gets an entry, so a skill Claude skipped isn't asked about again and again.
      for (const s of missing) {
        const r = got.get(s.name);
        cache[key(s.name, s.raw)] = { what: clean(r?.what, 90), when: clean(r?.when, 120) };
      }
      fs.writeFileSync(FILE, JSON.stringify(cache, null, 1));
    })
    .catch(() => {
      failedAt = Date.now();
    })
    .finally(() => {
      running = false;
      fs.rmSync(cwd, { recursive: true, force: true });
    });
}
