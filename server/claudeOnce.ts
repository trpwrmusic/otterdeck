// One question to Claude without a terminal: `claude -p`, the answer as JSON (--output-format json).
// Used for "Chats ordnen", "/btw" and the hints for skills in the "/" menu.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claudeBin, CLAUDE_TOKEN_FILE, HOME, SERVER_MODE } from './config.ts';

export interface AskOptions {
  /** Arguments after `-p --output-format json`. */
  args: string[];
  /** The prompt, on stdin (no length limit, no quoting). */
  input: string;
  cwd: string;
  env?: NodeJS.ProcessEnv;
  timeout?: number;
}

/** Claude's JSON result. Rejects with a sentence you can show. */
export function askClaude(o: AskOptions): Promise<any> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      claudeBin(),
      ['-p', '--output-format', 'json', ...o.args],
      { cwd: o.cwd, env: o.env, timeout: o.timeout ?? 5 * 60_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true },
      (err, out, stderr) => {
        let j: any = null;
        try {
          j = JSON.parse(String(out));
        } catch {}
        if (j?.is_error || (err && !j)) {
          const why = String(j?.result ?? stderr ?? err?.message ?? '').trim().split('\n').pop() || 'unbekannter Fehler';
          return reject(new Error(/login|auth|401/i.test(why) ? 'Claude ist auf diesem Computer noch nicht angemeldet. Starte einmal einen Chat und melde dich an.' : `Claude konnte nicht antworten: ${why}`));
        }
        resolve(j);
      },
    );
    child.stdin?.end(o.input);
  });
}

// Variables a parent Claude Code session sets (when Otterdeck itself was started from one);
// a claude in our tabs must not inherit them, or it thinks it is a child session.
const STRIP_ENV = new Set([
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_SSE_PORT',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_SESSION_ATTENDED',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_PID',
  'CLAUDE_EFFORT',
  'OTTER_TAB',
  'OTTER_TOKEN',
  'OTTER_URL',
]);

/** The server's environment without what belongs to the Claude session Otterdeck itself may run in. */
export function baseEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !STRIP_ENV.has(k)) env[k] = v;
  return env;
}

/** Points Claude at an account (its config folder) and, on the server, at the long-lived token. */
export function useAccount(env: Record<string, string>, account: string) {
  // The default account (~/.claude) keeps its main file at ~/.claude.json, which Claude only
  // finds when CLAUDE_CONFIG_DIR is unset. Setting it would make Claude look inside the folder
  // and start its first-run setup.
  if (path.resolve(account).toLowerCase() === path.join(HOME, '.claude').toLowerCase()) delete env.CLAUDE_CONFIG_DIR;
  else env.CLAUDE_CONFIG_DIR = account;
  // On the server Claude signs in with the long-lived token instead of a login that expires.
  if (SERVER_MODE && !env.CLAUDE_CONFIG_DIR) {
    try {
      const token = fs.readFileSync(CLAUDE_TOKEN_FILE, 'utf8').trim();
      if (token) env.CLAUDE_CODE_OAUTH_TOKEN = token;
    } catch {}
  }
  return env;
}

/** The environment for a Claude of this account. */
export const claudeEnv = (account: string) => useAccount(baseEnv(), account);

/**
 * Asks Claude Code things the Agent SDK asks over its control protocol (stream-json): no prompt
 * is sent, so it costs nothing. "initialize" goes first (models, commands …), then the others
 * (e.g. "get_usage"). Answers by subtype; missing ones when Claude Code didn't answer in time.
 */
export function askControl(subtypes: string[], o: { env?: NodeJS.ProcessEnv; timeout?: number } = {}): Promise<Record<string, any>> {
  return new Promise((resolve) => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'otter-ask-'));
    const want = ['initialize', ...subtypes.filter((s) => s !== 'initialize')];
    const got: Record<string, any> = {};
    let out = '';
    let done = false;
    const child = spawn(claudeBin(), ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--strict-mcp-config', '--setting-sources', 'project'], {
      cwd,
      env: o.env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      child.kill();
      setTimeout(() => fs.rmSync(cwd, { recursive: true, force: true }), 2000);
      resolve(got);
    };
    const timer = setTimeout(finish, o.timeout ?? 45_000);
    child.on('error', finish);
    child.on('exit', finish);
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
        const id = j.type === 'control_response' ? String(j.response?.request_id ?? '') : '';
        if (!id.startsWith('otter-')) continue;
        got[id.slice(6)] = j.response.response ?? j.response;
        if (want.every((s) => s in got)) finish();
      }
    });
    // stdin stays open until the answers: without it Claude Code would end before answering.
    for (const s of want) child.stdin.write(JSON.stringify({ type: 'control_request', request_id: 'otter-' + s, request: { subtype: s } }) + '\n');
  });
}
