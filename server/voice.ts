// Voice input for the chat box.
//
// On this computer, in a Claude tab, it is Claude Code's own dictation (/voice, hold-to-talk): Otterdeck
// holds the space key in the tab's terminal (a key repeat every 33 ms, what a held key sends), reads
// the words Claude Code writes into its input box while you speak, and when you stop takes them out
// of there again (Ctrl+U) and hands them to the chat box. Claude Code records from this computer's
// default microphone; choosing a microphone here makes it the default (Windows: audio-input.ps1,
// Linux: pactl). The language is Claude Code's "language" setting, which also sets the language of
// its answers.
//
// Everywhere else (the phone, Antigravity tabs) the web page uses the browser's speech recognition;
// the server only keeps the language.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { WebSocket } from 'ws';
import type { VoiceDevice, VoiceServerMsg, VoiceView } from '../shared/types.ts';
import { listAccounts } from './claudeData.ts';
import { DATA_DIR, DEFAULT_CLAUDE_DIR, IS_WIN, ROOT, which } from './config.ts';
import type { Tab } from './tabs.ts';

// ---------- languages ----------

/** Claude Code's dictation languages (its own list), with the name it reads in "language". */
export const VOICE_LANGUAGES: { code: string; name: string; label: string }[] = [
  { code: 'de', name: 'deutsch', label: 'Deutsch' },
  { code: 'en', name: 'english', label: 'Englisch' },
  { code: 'es', name: 'español', label: 'Spanisch' },
  { code: 'fr', name: 'français', label: 'Französisch' },
  { code: 'it', name: 'italiano', label: 'Italienisch' },
  { code: 'nl', name: 'nederlands', label: 'Niederländisch' },
  { code: 'pl', name: 'polski', label: 'Polnisch' },
  { code: 'pt', name: 'português', label: 'Portugiesisch' },
  { code: 'tr', name: 'türkçe', label: 'Türkisch' },
  { code: 'da', name: 'dansk', label: 'Dänisch' },
  { code: 'sv', name: 'svenska', label: 'Schwedisch' },
  { code: 'no', name: 'norsk', label: 'Norwegisch' },
  { code: 'cs', name: 'čeština', label: 'Tschechisch' },
  { code: 'el', name: 'ελληνικά', label: 'Griechisch' },
  { code: 'ru', name: 'русский', label: 'Russisch' },
  { code: 'uk', name: 'українська', label: 'Ukrainisch' },
  { code: 'hi', name: 'हिन्दी', label: 'Hindi' },
  { code: 'id', name: 'bahasa indonesia', label: 'Indonesisch' },
  { code: 'ja', name: '日本語', label: 'Japanisch' },
  { code: 'ko', name: '한국어', label: 'Koreanisch' },
];
const NAMES: Record<string, string> = {
  german: 'de', english: 'en', spanish: 'es', french: 'fr', italian: 'it', dutch: 'nl', polish: 'pl', portuguese: 'pt',
  turkish: 'tr', danish: 'da', swedish: 'sv', norwegian: 'no', czech: 'cs', greek: 'el', russian: 'ru', ukrainian: 'uk',
  hindi: 'hi', indonesian: 'id', japanese: 'ja', korean: 'ko', espanol: 'es', francais: 'fr', portugues: 'pt', turkce: 'tr',
  cestina: 'cs', bahasa: 'id', 'norsk bokmål': 'no', bokmål: 'no', nynorsk: 'no', nb: 'no', nn: 'no',
};

/** The language code Claude Code makes of a "language" setting (null: none it can dictate). */
export function languageCode(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const v = value.normalize('NFC').toLowerCase().trim();
  if (!v) return null;
  const known = VOICE_LANGUAGES.find((l) => l.code === v || l.name === v);
  if (known) return known.code;
  if (NAMES[v]) return NAMES[v];
  const base = v.split(/[-_]/)[0];
  return VOICE_LANGUAGES.some((l) => l.code === base) ? base : (NAMES[base] ?? null);
}

const settingsFile = (account: string) => path.join(account, 'settings.json');
function readSettings(account: string): Record<string, any> {
  try {
    return JSON.parse(fs.readFileSync(settingsFile(account), 'utf8'));
  } catch {
    return {};
  }
}

const VOICE_FILE = path.join(DATA_DIR, 'voice.json');
let chosen: string | null = null;
try {
  chosen = JSON.parse(fs.readFileSync(VOICE_FILE, 'utf8')).language ?? null;
} catch {}

/** The dictation language: chosen in Otterdeck, else what the default account has, else German. */
export function voiceLanguage(): string {
  return chosen ?? languageCode(readSettings(DEFAULT_CLAUDE_DIR).language) ?? 'de';
}

/**
 * Makes an account ready for dictation: voice on (hold-to-talk) and the language. Leaves a
 * "language" that already means the same (e.g. "german" for de) as it is. True when it changed
 * the file; Claude Code picks the change up by itself after a moment.
 */
function prepareAccount(account: string, code: string): boolean {
  const file = settingsFile(account);
  let raw = '';
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch {}
  let j: Record<string, any> = {};
  try {
    j = raw ? JSON.parse(raw) : {};
  } catch {
    return false; // a broken file is not ours to overwrite
  }
  let changed = false;
  if (j.voice?.enabled !== true || j.voice?.mode !== 'hold') {
    j.voice = { ...(j.voice ?? {}), enabled: true, mode: 'hold' };
    changed = true;
  }
  if (languageCode(j.language) !== code) {
    j.language = VOICE_LANGUAGES.find((l) => l.code === code)?.name ?? code;
    changed = true;
  }
  if (changed) fs.writeFileSync(file, JSON.stringify(j, null, 2) + '\n');
  return changed;
}

/** Chooses the language: for the browser and in every account (it is also the language of Claude's answers). */
export function setVoiceLanguage(code: string) {
  if (!VOICE_LANGUAGES.some((l) => l.code === code)) throw new Error('Diese Sprache kennt die Spracheingabe nicht.');
  chosen = code;
  fs.writeFileSync(VOICE_FILE, JSON.stringify({ language: code }, null, 2));
  for (const a of listAccounts()) {
    let s: Record<string, any> = {};
    try {
      s = JSON.parse(fs.readFileSync(settingsFile(a.dir), 'utf8'));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') continue; // broken: not ours to overwrite
    }
    if (languageCode(s.language) === code) continue;
    fs.writeFileSync(settingsFile(a.dir), JSON.stringify({ ...s, language: VOICE_LANGUAGES.find((l) => l.code === code)!.name }, null, 2) + '\n');
  }
}

// ---------- microphones of this computer ----------

const AUDIO_PS1 = path.join(ROOT, 'bin', 'audio-input.ps1');
const PACTL = IS_WIN ? null : which('pactl');

function run(file: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile(file, args, { timeout: 15_000, windowsHide: true, encoding: 'utf8' }, (err, out, stderr) => (err ? reject(new Error(String(stderr || err.message).trim())) : resolve(out))),
  );
}

let devicesCache: { at: number; list: VoiceDevice[] } | null = null;

/** The microphones Claude Code can record from here, the default one marked. Null: not known. */
export async function voiceDevices(fresh = false): Promise<VoiceDevice[] | null> {
  if (!fresh && devicesCache && Date.now() - devicesCache.at < 5000) return devicesCache.list;
  let list: VoiceDevice[] | null = null;
  try {
    if (IS_WIN) {
      const out = JSON.parse(await run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', AUDIO_PS1]));
      list = (Array.isArray(out) ? out : [out]).map((d: any) => ({ id: String(d.id), name: String(d.name), isDefault: !!d.default }));
    } else if (PACTL) {
      const def = (await run(PACTL, ['get-default-source'])).trim();
      const sources = JSON.parse(await run(PACTL, ['-f', 'json', 'list', 'sources']));
      list = sources
        .filter((s: any) => !String(s.name).endsWith('.monitor'))
        .map((s: any) => ({ id: String(s.name), name: String(s.description || s.name), isDefault: s.name === def }));
    }
  } catch {
    list = null;
  }
  devicesCache = list ? { at: Date.now(), list } : null;
  return list;
}

/** Makes a microphone this computer's default, the one Claude Code records from. */
export async function setVoiceDevice(id: string) {
  const list = await voiceDevices(true);
  if (!list?.some((d) => d.id === id)) throw new Error('Dieses Mikrofon gibt es hier nicht (mehr).');
  if (IS_WIN) await run('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', AUDIO_PS1, '-Default', id]);
  else if (PACTL) await run(PACTL, ['set-default-source', id]);
  return voiceDevices(true);
}

export async function voiceView(local: boolean): Promise<VoiceView> {
  return {
    language: voiceLanguage(),
    languages: VOICE_LANGUAGES.map(({ code, label }) => ({ code, label })),
    devices: local ? await voiceDevices() : null,
  };
}

// ---------- Claude Code's input box and footer ----------

type Term = NonNullable<Tab['term']>;
const LEVELS = '▁▂▃▄▅▆▇█';

/**
 * Claude Code's input box: all text in it (dimmed parts too, like words still being recognised) and
 * only what isn't dimmed (the placeholder and suggestions are), its level meter while it listens,
 * and the status at the right end of the line below the box.
 */
function readBox(t: Term) {
  const buf = t.buffer.active;
  const lineText = (y: number) => buf.getLine(y)?.translateToString(true) ?? '';
  const rule = (y: number) => /^\s*─{20,}\s*$/.test(lineText(y));
  let y = -1;
  for (let i = t.rows - 1; i >= 0; i--) {
    const line = buf.viewportY + i;
    if (/^\s*[>❯]\s/.test(lineText(line)) && rule(line - 1)) {
      y = line;
      break;
    }
  }
  if (y < 0) return null;
  let all = '';
  let typed = '';
  let line = y;
  for (; line < buf.viewportY + t.rows && !rule(line); line++) {
    const row = buf.getLine(line);
    if (!row) break;
    const start = line === y ? (lineText(line).match(/^\s*[>❯]\s/)?.[0].length ?? 2) : 0;
    let a = '';
    let b = '';
    for (let x = start; x < t.cols; x++) {
      const cell = row.getCell(x);
      if (!cell) break;
      const ch = cell.getChars() || ' ';
      a += ch;
      b += cell.isDim() ? ' ' : ch;
    }
    const sep = all && !row.isWrapped ? '\n' : '';
    all += sep + a.replace(/\s+$/, '');
    typed += sep + b.replace(/\s+$/, '');
  }
  all = all.trim();
  typed = typed.trim();
  let level = -1;
  const last = all.slice(-1);
  if (last && LEVELS.includes(last)) {
    level = LEVELS.indexOf(last);
    all = all.slice(0, -1).trim();
    if (LEVELS.includes(typed.slice(-1))) typed = typed.slice(0, -1).trim();
  }
  // The footer: what stands at its right end, after a wide gap.
  const footer = rule(line) ? lineText(line + 1) : '';
  const status = footer.trim().split(/\s{3,}/).pop() ?? '';
  return { all, typed, level, status };
}

const LISTENING = /listening/i;
const TRANSCRIBING = /Transcribing/i;
/** Claude Code's dictation messages, in German. */
function germanError(status: string): string | null {
  if (/No speech detected/i.test(status)) return 'Nichts gehört. Sprich etwas lauter oder prüf das Mikrofon.';
  if (/Microphone access is denied/i.test(status)) return 'Windows lässt Claude Code nicht ans Mikrofon. Einstellungen → Datenschutz → Mikrofon.';
  if (/Couldn't start recording|lost the microphone/i.test(status)) return 'Das Mikrofon lässt sich nicht öffnen. Ist eins angeschlossen und frei?';
  if (/Voice connection failed/i.test(status)) return 'Keine Verbindung zur Spracherkennung. Prüf das Netz und versuch es noch mal.';
  if (/needs a Claude\.ai account|sign-in/i.test(status)) return 'Die Spracheingabe von Claude Code braucht die Anmeldung mit einem Claude.ai-Konto.';
  if (/Voice mode|Voice recording|native audio/i.test(status)) return 'Claude Code kann hier nicht aufnehmen: ' + status;
  return null;
}

// ---------- one dictation in a tab ----------

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sessions = new Map<string, Dictation>();

class Dictation {
  private pump: NodeJS.Timeout | null = null;
  private poll: NodeJS.Timeout | null = null;
  private last = '';
  private stopping = false;
  private startedAt = Date.now();

  constructor(
    private tab: Tab,
    private ws: WebSocket,
  ) {}

  private send(msg: VoiceServerMsg) {
    if (this.ws.readyState === this.ws.OPEN) this.ws.send(JSON.stringify(msg));
  }

  private fail(error: string) {
    this.end();
    this.send({ t: 'voice', state: 'error', error });
  }

  private end() {
    if (this.pump) clearInterval(this.pump);
    if (this.poll) clearInterval(this.poll);
    this.pump = this.poll = null;
    if (sessions.get(this.tab.rec.id) === this) sessions.delete(this.tab.rec.id);
  }

  private box() {
    return this.tab.term ? readBox(this.tab.term) : null;
  }

  async start() {
    const tab = this.tab;
    if (!tab.proc || !tab.term) return this.fail('Claude läuft gerade nicht.');
    const box = this.box();
    if (!box) return this.fail('Das Eingabefeld von Claude Code ist gerade nicht zu sehen. Ist im Terminal ein Dialog offen?');
    if (box.typed) return this.fail('Im Terminal steht schon Text im Eingabefeld. Schick oder lösch ihn dort zuerst.');
    this.send({ t: 'voice', state: 'starting' });
    // Voice on and the language: Claude Code reads its settings again by itself (about 2 s).
    const account = tab.rec.account || DEFAULT_CLAUDE_DIR;
    if (prepareAccount(account, voiceLanguage())) await wait(2500);
    if (this.stopping) return this.end();
    this.startedAt = Date.now();
    this.pump = setInterval(() => tab.proc?.write(' '), 33);
    this.poll = setInterval(() => this.tick(), 120);
  }

  private listening = false;

  private tick() {
    const box = this.box();
    if (!box) return;
    if (!this.listening) {
      if (LISTENING.test(box.status)) this.listening = true;
      else if (Date.now() - this.startedAt > 2000) {
        // It didn't start: the held key typed spaces instead. Take them out again.
        this.end();
        void this.clear().then(() => this.send({ t: 'voice', state: 'error', error: germanError(box.status) ?? 'Claude Code hat die Aufnahme nicht gestartet.' }));
        return;
      }
    }
    if (this.listening && !this.stopping) {
      const key = box.all + '|' + box.level;
      if (key !== this.last) {
        this.last = key;
        this.send({ t: 'voice', state: 'listening', text: box.all, level: box.level });
      }
      // Five minutes at most.
      if (Date.now() - this.startedAt > 5 * 60_000) void this.stop(false);
    }
  }

  /** Empties Claude Code's input box (what dictation put there). */
  private async clear() {
    for (let i = 0; i < 4; i++) {
      const box = this.box();
      if (!box?.typed) return;
      this.tab.proc?.write('\x15'); // Ctrl+U
      await wait(250);
    }
  }

  /** Lets go of the key and waits for the words. cancel: throw them away. */
  async stop(cancel: boolean) {
    if (this.stopping) return;
    this.stopping = true;
    if (this.pump) clearInterval(this.pump);
    this.pump = null;
    if (this.poll) clearInterval(this.poll);
    this.poll = null;
    if (!this.listening) {
      this.end();
      await this.clear();
      return this.send({ t: 'voice', state: 'idle' });
    }
    if (!cancel) this.send({ t: 'voice', state: 'transcribing', text: this.box()?.all ?? '' });
    // Until it is no longer listening or transcribing and the words stay the same for a moment.
    let text = '';
    let status = '';
    let stableSince = 0;
    const until = Date.now() + 12_000;
    while (Date.now() < until) {
      await wait(150);
      const box = this.box();
      if (!box) continue;
      status = box.status;
      const busy = LISTENING.test(box.status) || TRANSCRIBING.test(box.status);
      if (box.typed !== text) {
        text = box.typed;
        stableSince = Date.now();
      }
      if (!busy && Date.now() - stableSince > 350) break;
    }
    await this.clear();
    this.end();
    if (cancel) return this.send({ t: 'voice', state: 'idle' });
    if (!text) return this.send({ t: 'voice', state: 'error', error: germanError(status) ?? 'Nichts gehört. Sprich etwas lauter oder prüf das Mikrofon.' });
    this.send({ t: 'voice', state: 'done', text });
  }
}

/** A chat window's voice request for its tab ("start", "stop", "cancel"). */
export function voiceRequest(tab: Tab, ws: WebSocket, action: string) {
  const running = sessions.get(tab.rec.id);
  if (action === 'start') {
    if (tab.rec.kind !== 'claude') return ws.send(JSON.stringify({ t: 'voice', state: 'error', error: 'Nur Claude kann hier selbst zuhören.' } satisfies VoiceServerMsg));
    if (running) return ws.send(JSON.stringify({ t: 'voice', state: 'error', error: 'In diesem Chat nimmt gerade schon ein anderes Fenster auf.' } satisfies VoiceServerMsg));
    const d = new Dictation(tab, ws);
    sessions.set(tab.rec.id, d);
    void d.start();
    return;
  }
  if (running && (action === 'stop' || action === 'cancel')) void running.stop(action === 'cancel');
}

/** A chat window went away: never leave the key held. */
export function voiceClosed(tab: Tab, ws: WebSocket) {
  const running = sessions.get(tab.rec.id);
  if (running && (running as any).ws === ws) void running.stop(true);
}
