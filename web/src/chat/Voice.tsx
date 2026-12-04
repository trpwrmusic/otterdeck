// Voice input for the chat box. In a Claude tab on this computer Claude Code itself listens (the
// server holds the space key in its terminal, see server/voice.ts); elsewhere, on the phone or in an
// Antigravity tab, the browser's speech recognition does it.
import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Check, ChevronLeft, ChevronRight, ChevronUp, Languages, Mic, X } from 'lucide-react';
import type { TabView, VoiceServerMsg, VoiceView } from '../../../shared/types';
import { api, usePersisted } from '../api';

export type VoiceEngine = 'claude' | 'browser';
type State = 'idle' | 'starting' | 'listening' | 'transcribing';

const SR: any = typeof window !== 'undefined' ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition : null;
const IS_ANDROID = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
/** BCP 47 tags for the browser (Claude Code's codes as keys). */
const TAGS: Record<string, string> = {
  de: 'de-DE', en: 'en-US', es: 'es-ES', fr: 'fr-FR', it: 'it-IT', nl: 'nl-NL', pl: 'pl-PL', pt: 'pt-BR', tr: 'tr-TR', da: 'da-DK',
  sv: 'sv-SE', no: 'nb-NO', cs: 'cs-CZ', el: 'el-GR', ru: 'ru-RU', uk: 'uk-UA', hi: 'hi-IN', id: 'id-ID', ja: 'ja-JP', ko: 'ko-KR',
};

/** Who recognises speech in this browser (its service gets the sound). */
function browserService() {
  const ua = navigator.userAgent;
  if (/Edg\//.test(ua)) return 'Microsoft';
  if (/iPhone|iPad|Macintosh/.test(ua) && !/Chrome|CriOS/.test(ua)) return 'Apple';
  return 'Google';
}

// The language and the computer's microphones, shared by all chat windows.
let viewCache: VoiceView | null = null;
const viewListeners = new Set<(v: VoiceView) => void>();
function setView(v: VoiceView) {
  viewCache = v;
  for (const l of viewListeners) l(v);
}
function useVoiceView() {
  const [view, set] = useState<VoiceView | null>(viewCache);
  useEffect(() => {
    viewListeners.add(set);
    if (!viewCache) api.voice().then(setView).catch(() => {});
    return () => void viewListeners.delete(set);
  }, []);
  return view;
}

const join = (a: string, b: string) => (!a.trim() ? b : !b ? a : a.replace(/\s*$/, ' ') + b);

interface Options {
  tab: TabView;
  remote: boolean;
  /** The chat socket of this tab (Claude Code's dictation goes through it). */
  socket: React.MutableRefObject<WebSocket | null>;
  /** Finished words; send: the message should go off right away. */
  onText: (text: string, send: boolean) => void;
}

export function useVoice({ tab, remote, socket, onText }: Options) {
  const view = useVoiceView();
  const engine: VoiceEngine | null = tab.kind === 'claude' && !remote ? 'claude' : SR ? 'browser' : null;
  const [state, setState] = useState<State>('idle');
  const [text, setText] = useState('');
  const [level, setLevel] = useState(-1);
  const [error, setError] = useState<string | null>(null);
  const [since, setSince] = useState(0);
  const [micId] = usePersisted<string>('otter.voice.mic', '');
  const sendAfter = useRef(false);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;
  const rec = useRef<any>(null);
  const stream = useRef<MediaStream | null>(null);
  const meter = useRef<number | null>(null);

  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 9000);
    return () => clearTimeout(t);
  }, [error]);

  const finish = (words: string) => {
    setState('idle');
    setText('');
    setLevel(-1);
    const send = sendAfter.current;
    sendAfter.current = false;
    if (words.trim()) onTextRef.current(words.trim(), send);
  };

  // ---------- Claude Code (server) ----------

  /** Called by the chat view for every "voice" message on the socket. */
  const onServer = (msg: VoiceServerMsg) => {
    if (msg.state === 'starting') setState('starting');
    else if (msg.state === 'listening') {
      setState((s) => {
        if (s !== 'listening') setSince(Date.now());
        return 'listening';
      });
      setText(msg.text);
      setLevel(msg.level);
    } else if (msg.state === 'transcribing') {
      setState('transcribing');
      setText(msg.text);
      setLevel(-1);
    } else if (msg.state === 'done') finish(msg.text);
    else if (msg.state === 'idle') finish('');
    else if (msg.state === 'error') {
      sendAfter.current = false;
      finish('');
      setError(msg.error);
    }
  };
  const tell = (action: 'start' | 'stop' | 'cancel') => {
    const ws = socket.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setError('Keine Verbindung zu Otterdeck. Gleich noch mal versuchen.');
      finish('');
      return false;
    }
    ws.send(JSON.stringify({ t: 'voice', action }));
    return true;
  };

  // ---------- the browser ----------

  const stopMeter = () => {
    if (meter.current) cancelAnimationFrame(meter.current);
    meter.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  };

  const browserStart = async () => {
    const lang = TAGS[view?.language ?? 'de'] ?? 'de-DE';
    let base = '';
    let wanted = true;
    let failed = false;
    const r = new SR();
    rec.current = r;
    r.lang = lang;
    r.interimResults = true;
    // Android's recogniser repeats earlier words with "continuous"; there one phrase at a time.
    r.continuous = !IS_ANDROID;
    let heard = '';
    /** What was shown last, words still being recognised included: that is what you take. */
    let shown = '';
    r.onresult = (e: any) => {
      let fin = '';
      let inter = '';
      for (let i = 0; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) fin += t;
        else inter += t;
      }
      heard = join(fin.trim(), inter.trim());
      shown = join(base, heard);
      setText(shown);
    };
    r.onspeechstart = () => setLevel((l) => Math.max(l, 3));
    r.onspeechend = () => setLevel(0);
    r.onerror = (e: any) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      failed = true;
      setError(
        e.error === 'not-allowed' || e.error === 'service-not-allowed'
          ? 'Der Browser darf nicht aufs Mikrofon. Erlaub es in den Website-Einstellungen.'
          : e.error === 'network'
            ? 'Keine Verbindung zur Spracherkennung des Browsers.'
            : e.error === 'language-not-supported'
              ? 'Diese Sprache erkennt der Browser nicht.'
              : 'Die Spracherkennung des Browsers ist ausgestiegen.',
      );
    };
    r.onend = () => {
      // Words still marked as preliminary are dropped by some browsers when it stops; keep them.
      base = shown.length > join(base, heard).length ? shown : join(base, heard);
      heard = '';
      // It stops by itself after a pause; while you still want it, it starts again.
      if (wanted && !failed && rec.current === r) {
        try {
          r.start();
          return;
        } catch {}
      }
      if (rec.current === r) rec.current = null;
      stopMeter();
      finish(failed ? '' : base);
    };
    r.otterStop = (cancel: boolean) => {
      wanted = false;
      if (cancel) {
        base = shown = heard = '';
        failed = true;
      }
      try {
        r.stop();
      } catch {}
    };
    // A chosen microphone (on a computer): handed to the recogniser where the browser can, and its level shown.
    let track: MediaStreamTrack | undefined;
    if (micId && !IS_ANDROID) {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: { exact: micId } } });
        stream.current = s;
        track = s.getAudioTracks()[0];
        const ctx = new AudioContext();
        const an = ctx.createAnalyser();
        an.fftSize = 512;
        ctx.createMediaStreamSource(s).connect(an);
        const buf = new Uint8Array(an.fftSize);
        const loop = () => {
          an.getByteTimeDomainData(buf);
          let sum = 0;
          for (const v of buf) sum += (v - 128) ** 2;
          setLevel(Math.min(7, Math.round(Math.sqrt(sum / buf.length) / 3)));
          meter.current = requestAnimationFrame(loop);
        };
        loop();
      } catch {}
    }
    try {
      if (track) r.start(track);
      else r.start();
    } catch {
      r.start();
    }
    setState('listening');
    setSince(Date.now());
    setLevel(0);
  };

  // ---------- the same for both ----------

  const start = () => {
    if (!engine || state !== 'idle') return;
    setError(null);
    setText('');
    sendAfter.current = false;
    if (engine === 'claude') {
      if (tell('start')) setState('starting');
    } else {
      setState('starting');
      browserStart().catch((e) => {
        finish('');
        setError((e as Error).message);
      });
    }
  };
  /** Stop listening and take the words; send: the message goes off as well. */
  const stop = (send = false) => {
    if (state === 'idle') return;
    sendAfter.current = send;
    if (engine === 'claude') tell('stop');
    else if (rec.current) {
      setState('transcribing');
      rec.current.otterStop(false);
    } else finish('');
  };
  const cancel = () => {
    if (state === 'idle') return;
    sendAfter.current = false;
    if (engine === 'claude') tell('cancel');
    else {
      rec.current?.otterStop(true);
      stopMeter();
      finish('');
    }
  };

  // Leaving the tab never leaves the microphone open.
  useEffect(
    () => () => {
      rec.current?.otterStop?.(true);
      stopMeter();
    },
    [tab.id],
  );

  return { engine, state, text, level, error, since, view, start, stop, cancel, onServer, clearError: () => setError(null) };
}

export type Voice = ReturnType<typeof useVoice>;

// ---------- pieces of the chat box ----------

function useTicker(on: boolean) {
  const [, set] = useState(0);
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => set((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [on]);
}

/** Five bars after the level (0 to 7); still bars while nothing comes in. */
function Bars({ level }: { level: number }) {
  const shape = [0.55, 0.85, 1, 0.8, 0.6];
  const l = Math.max(0, level) / 7;
  return (
    <span className="voice-bars" aria-hidden>
      {shape.map((s, i) => (
        <span key={i} style={{ transform: `scaleY(${Math.max(0.18, l * s * (0.85 + ((i * 37) % 10) / 33))})` }} />
      ))}
    </span>
  );
}

/** The words while you speak, in place of the text field. */
export function VoiceLive({ voice, draft }: { voice: Voice; draft: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [voice.text]);
  return (
    <div className="voice-live" ref={box} aria-live="polite">
      {draft.trim() && <span className="voice-draft">{draft.replace(/\s*$/, ' ')}</span>}
      {voice.text ? (
        <span className="voice-words">{voice.text}</span>
      ) : (
        <span className="voice-hint">{voice.state === 'starting' ? 'Mikrofon geht an …' : voice.state === 'transcribing' ? 'Wird geschrieben …' : 'Sprich jetzt'}</span>
      )}
      {voice.state === 'listening' && <span className="voice-caret" />}
    </div>
  );
}

/** The row under the words while it listens: level, time, discard, take, send. */
export function VoiceBar({ voice }: { voice: Voice }) {
  useTicker(voice.state === 'listening');
  const secs = voice.state === 'listening' && voice.since ? Math.floor((Date.now() - voice.since) / 1000) : 0;
  const busy = voice.state === 'starting' || voice.state === 'transcribing';
  return (
    <div className="composer-bar voice-row">
      <span className={`voice-dot${busy ? ' busy' : ''}`} />
      <span className="voice-status">{voice.state === 'starting' ? 'Startet' : voice.state === 'transcribing' ? 'Schreibt' : `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`}</span>
      {voice.state === 'listening' && <Bars level={voice.level} />}
      <span className="voice-by">{voice.engine === 'claude' ? 'Claude hört zu' : 'Browser hört zu'}</span>
      <span className="composer-gap" />
      <button className="round-btn plain" onClick={voice.cancel} title="Verwerfen (Esc)" aria-label="Verwerfen">
        <X size={17} />
      </button>
      <button className="round-btn plain" onClick={() => voice.stop(false)} disabled={busy} title="Ins Textfeld übernehmen" aria-label="Übernehmen">
        <Check size={17} />
      </button>
      <button className="round-btn primary" onClick={() => voice.stop(true)} disabled={voice.state === 'starting'} title="Fertig und senden (Enter)" aria-label="Senden">
        <ArrowUp size={17} strokeWidth={2.6} />
      </button>
    </div>
  );
}

/** Mic button: a click starts and stops; held down it records until you let go (then the words go into the box). */
export function VoiceButton({ voice, disabled, narrow }: { voice: Voice; disabled: boolean; narrow: boolean }) {
  const [menu, setMenu] = useState(false);
  const pressed = useRef(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setMenu(false);
    window.addEventListener('mousedown', close);
    return () => window.removeEventListener('mousedown', close);
  }, [menu]);
  const title = !voice.engine
    ? 'Dieser Browser kann keine Sprache erkennen'
    : voice.engine === 'claude'
      ? 'Diktieren mit Claude Code (klicken oder gedrückt halten)'
      : 'Diktieren (klicken oder gedrückt halten)';
  return (
    <div className="voice" ref={box}>
      <button className="voice-more" onClick={() => setMenu(!menu)} title="Sprache und Mikrofon" aria-label="Sprache und Mikrofon" aria-expanded={menu}>
        <ChevronUp size={13} />
      </button>
      <button
        className="round-btn plain voice-mic"
        disabled={disabled || !voice.engine}
        title={title}
        aria-label="Diktieren"
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          pressed.current = Date.now();
          voice.start();
        }}
        onPointerUp={() => {
          // Held down: push to talk. A short click keeps it listening.
          if (pressed.current && Date.now() - pressed.current > 500) voice.stop(false);
          pressed.current = 0;
        }}
        onContextMenu={(e) => e.preventDefault()}
      >
        <Mic size={17} />
      </button>
      {menu && <VoiceMenu voice={voice} narrow={narrow} onClose={() => setMenu(false)} />}
    </div>
  );
}

/** Language and microphone, and who listens. */
function VoiceMenu({ voice, narrow, onClose }: { voice: Voice; narrow: boolean; onClose: () => void }) {
  const [page, setPage] = useState<'main' | 'lang' | 'mic'>('main');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [micId, setMicId] = usePersisted<string>('otter.voice.mic', '');
  const [browserMics, setBrowserMics] = useState<MediaDeviceInfo[] | null>(null);
  const view = voice.view;
  const claude = voice.engine === 'claude';

  // The browser's microphones (names only after it may use one).
  useEffect(() => {
    if (claude || narrow || page !== 'mic' || browserMics) return;
    (async () => {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: true });
        s.getTracks().forEach((t) => t.stop());
      } catch {}
      const all = await navigator.mediaDevices.enumerateDevices();
      setBrowserMics(all.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications'));
    })().catch(() => setBrowserMics([]));
  }, [page, claude, narrow, browserMics]);
  // Fresh list of the computer's microphones each time the page opens.
  useEffect(() => {
    if (claude && page === 'mic') api.voice().then(setView).catch(() => {});
  }, [page, claude]);

  const run = async (f: () => Promise<VoiceView>) => {
    setBusy(true);
    setErr(null);
    try {
      setView(await f());
      setPage('main');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const langLabel = view?.languages.find((l) => l.code === view.language)?.label ?? 'Deutsch';
  const micLabel = claude
    ? (view?.devices?.find((d) => d.isDefault)?.name ?? 'Standardmikrofon')
    : narrow
      ? 'Wie am Gerät eingestellt'
      : (browserMics?.find((d) => d.deviceId === micId)?.label || 'Standard des Systems');

  return (
    <div className="mode-menu voice-menu" role="dialog" aria-label="Spracheingabe">
      {page === 'main' && (
        <>
          <div className="voice-menu-head">Spracheingabe</div>
          <button className="mode-item" onClick={() => setPage('lang')}>
            <Languages size={15} />
            <span className="mode-text">
              <span className="mode-label">Sprache</span>
              <span className="mode-hint">{langLabel}</span>
            </span>
            <ChevronRight size={14} />
          </button>
          <button className="mode-item" onClick={() => setPage('mic')} disabled={!claude && narrow}>
            <Mic size={15} />
            <span className="mode-text">
              <span className="mode-label">Mikrofon</span>
              <span className="mode-hint">{micLabel}</span>
            </span>
            {(claude || !narrow) && <ChevronRight size={14} />}
          </button>
          <div className="voice-menu-note">
            {claude
              ? 'Claude Code hört auf diesem PC zu und schreibt mit. Die Sprache gilt in Claude Code auch für die Antworten.'
              : voice.engine
                ? `Hier erkennt der Browser die Sprache, dafür geht der Ton an ${browserService()}. Halt den Knopf gedrückt oder klick einmal zum Starten.`
                : 'Dieser Browser kann keine Sprache erkennen. Chrome, Edge und Safari können es.'}
          </div>
        </>
      )}
      {page !== 'main' && (
        <button className="voice-menu-back" onClick={() => setPage('main')}>
          <ChevronLeft size={15} /> {page === 'lang' ? 'Sprache' : 'Mikrofon'}
        </button>
      )}
      {page === 'lang' && (
        <div className="voice-menu-list">
          {view?.languages.map((l) => (
            <button key={l.code} className={`mode-item${l.code === view.language ? ' sel' : ''}`} disabled={busy} onClick={() => run(() => api.setVoiceLanguage(l.code))}>
              <span className="mode-text">
                <span className="mode-label">{l.label}</span>
              </span>
              {l.code === view.language && <Check size={14} />}
            </button>
          ))}
        </div>
      )}
      {page === 'mic' && claude && (
        <div className="voice-menu-list">
          {view?.devices?.length ? (
            view.devices.map((d) => (
              <button key={d.id} className={`mode-item${d.isDefault ? ' sel' : ''}`} disabled={busy} onClick={() => run(() => api.setVoiceDevice(d.id))}>
                <span className="mode-text">
                  <span className="mode-label">{d.name}</span>
                </span>
                {d.isDefault && <Check size={14} />}
              </button>
            ))
          ) : (
            <div className="voice-menu-note">{view?.devices ? 'Kein Mikrofon gefunden.' : 'Die Mikrofone dieses PCs lassen sich nicht auslesen.'}</div>
          )}
          <div className="voice-menu-note">Claude Code nimmt mit dem Standardmikrofon auf. Die Auswahl macht es zum Standard, auch für andere Programme.</div>
        </div>
      )}
      {page === 'mic' && !claude && (
        <div className="voice-menu-list">
          {[{ deviceId: '', label: 'Standard des Systems' } as MediaDeviceInfo, ...(browserMics ?? [])].map((d) => (
            <button
              key={d.deviceId || 'default'}
              className={`mode-item${d.deviceId === micId ? ' sel' : ''}`}
              onClick={() => {
                setMicId(d.deviceId);
                setPage('main');
              }}
            >
              <span className="mode-text">
                <span className="mode-label">{d.label || 'Mikrofon'}</span>
              </span>
              {d.deviceId === micId && <Check size={14} />}
            </button>
          ))}
          {!browserMics && <div className="voice-menu-note">Mikrofone werden gesucht …</div>}
        </div>
      )}
      {err && <div className="mode-error">{err}</div>}
      {page === 'main' && (
        <button className="voice-menu-close" onClick={onClose} aria-label="Schließen">
          <X size={14} />
        </button>
      )}
    </div>
  );
}
