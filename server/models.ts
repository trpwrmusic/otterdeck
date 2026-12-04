// Which models each provider offers, for the "new chat" picker and the model switcher in the chat.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { AGY_AVAILABLE, AGY_BIN } from './agy.ts';
import { claudeBin, DATA_DIR } from './config.ts';
import type { ModelChoice, Provider } from '../shared/types.ts';

/** Until Claude Code has told us its list (first start, or it can't be asked). */
const CLAUDE_FALLBACK: ModelChoice[] = [
  { provider: 'claude', id: 'claude-opus-5-5', label: 'Opus 5.5' },
  { provider: 'claude', id: 'claude-fable-5-2', label: 'Fable 5.2' },
  { provider: 'claude', id: 'claude-sonnet-5-5', label: 'Sonnet 5.5' },
  { provider: 'claude', id: 'claude-haiku-5-5', label: 'Haiku 5.5' },
];

// ---------- Claude's models, as Claude Code's /model lists them ----------
// Claude Code answers the SDK's "initialize" request with its model list for the signed-in account:
// the main entries (what /model shows first) and older ones marked "overflow". The picker shows the
// main ones; every one of them is accepted (a chat that already runs an older model keeps it).

const MODELS_FILE = path.join(DATA_DIR, 'claude-models.json');
let claudeMain: ModelChoice[] = CLAUDE_FALLBACK;
let claudeAll: ModelChoice[] = CLAUDE_FALLBACK;
let claudeAt = 0;
let claudeLoading: Promise<void> | null = null;
try {
  const saved = JSON.parse(fs.readFileSync(MODELS_FILE, 'utf8'));
  if (Array.isArray(saved.main) && saved.main.length) {
    claudeMain = saved.main;
    claudeAll = saved.all ?? saved.main;
    claudeAt = saved.at ?? 0;
  }
} catch {}

/** Asks Claude Code (stream-json, no prompt sent: costs nothing) for its models. */
function askClaudeModels(): Promise<any[]> {
  return new Promise((resolve) => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'otter-models-'));
    let out = '';
    let done = false;
    const child = spawn(claudeBin(), ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--strict-mcp-config', '--setting-sources', 'project'], {
      cwd,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const finish = (list: any[]) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.kill();
      setTimeout(() => fs.rmSync(cwd, { recursive: true, force: true }), 2000);
      resolve(list);
    };
    const timer = setTimeout(() => finish([]), 45_000);
    child.on('error', () => finish([]));
    child.on('exit', () => finish([]));
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      out += chunk;
      let nl;
      while ((nl = out.indexOf('\n')) >= 0) {
        const line = out.slice(0, nl);
        out = out.slice(nl + 1);
        let j: any;
        try {
          j = JSON.parse(line);
        } catch {
          continue;
        }
        if (j.type === 'control_response' && j.response?.request_id === 'otter-models') {
          const r = j.response.response ?? j.response;
          finish(Array.isArray(r?.models) ? r.models : []);
        }
      }
    });
    // stdin stays open until the answer: without it Claude Code would end before answering.
    child.stdin.write(JSON.stringify({ type: 'control_request', request_id: 'otter-models', request: { subtype: 'initialize' } }) + '\n');
  });
}

function loadClaudeModels() {
  claudeLoading ??= askClaudeModels()
    .then((raw) => {
      const all: ModelChoice[] = [];
      const main: ModelChoice[] = [];
      for (const m of raw) {
        // "default" is Claude's recommendation under another name; the picker has its own "Standard".
        const id = String(m?.resolvedModel || m?.value || '');
        if (!/^[\w.-]{2,80}$/.test(id) || m?.value === 'default' || all.some((x) => x.id === id)) continue;
        const choice: ModelChoice = { provider: 'claude', id, label: String(m.displayName || id) };
        all.push(choice);
        if (!m.overflow) main.push(choice);
      }
      if (!main.length) return;
      claudeMain = main;
      claudeAll = all;
      claudeAt = Date.now();
      try {
        fs.writeFileSync(MODELS_FILE, JSON.stringify({ at: claudeAt, main, all }, null, 1));
      } catch {}
    })
    .finally(() => {
      claudeLoading = null;
    });
  return claudeLoading;
}

// Fresh at every start (in the background), then every 6 hours when someone looks.
setTimeout(() => void loadClaudeModels(), 5000).unref?.();

let agyList: ModelChoice[] = [];
let agyAt = 0;

/** `agy models` prints "slug<TAB>Label" per line. */
function loadAgy(): Promise<ModelChoice[]> {
  return new Promise((resolve) => {
    if (!AGY_AVAILABLE) return resolve([]);
    execFile(AGY_BIN, ['models'], { timeout: 30_000, windowsHide: true, encoding: 'utf8' }, (_err, stdout) => {
      const list: ModelChoice[] = [];
      for (const line of String(stdout ?? '').split(/\r?\n/)) {
        const m = line.match(/^([a-z0-9][\w.-]+)\t(.+)$/i);
        if (m) list.push({ provider: 'agy', id: m[1], label: m[2].trim() });
      }
      resolve(list);
    });
  });
}

export async function models(): Promise<Record<Provider, ModelChoice[]>> {
  // Never saved yet: wait for Claude's list once. Older than 6 hours: refresh in the background.
  if (!claudeAt) await loadClaudeModels();
  else if (Date.now() - claudeAt > 6 * 3600_000) void loadClaudeModels();
  if (AGY_AVAILABLE && (!agyList.length || Date.now() - agyAt > 6 * 3600_000)) {
    const fresh = await loadAgy();
    if (fresh.length) {
      agyList = fresh;
      agyAt = Date.now();
    }
  }
  return { claude: claudeMain, agy: agyList };
}

/** Accept only model ids a provider really offers (they go onto a command line). */
export async function validModel(provider: Provider, id: unknown): Promise<string | undefined> {
  if (typeof id !== 'string' || !/^[\w.-]{2,80}$/.test(id)) return undefined;
  const list = provider === 'claude' ? (await models(), claudeAll) : (await models())[provider];
  return list.some((m) => m.id === id) ? id : undefined;
}

export function claudeLabel(id: string) {
  return claudeAll.find((m) => m.id === id)?.label ?? id;
}
