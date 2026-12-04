// One question to Claude without a terminal: `claude -p`, the answer as JSON (--output-format json).
// Used for "Chats ordnen", "/btw" and the hints for skills in the "/" menu.
import { execFile } from 'node:child_process';
import { claudeBin } from './config.ts';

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
