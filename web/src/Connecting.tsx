import { useEffect, useState } from 'react';
import './connecting.css';

/** How long a lost connection may last before anything shows: short reconnects stay invisible. */
const SHOW_AFTER = 1500;
/** When the explaining line appears: only once it really looks like the other side is down. */
const EXPLAIN_AFTER = 6000;

/** The machine this page talks to, from the address: "laptop" from laptop.tail1234.ts.net. */
export function machineName(serverMode: boolean | undefined) {
  const host = location.hostname;
  const plain = !host || host === 'localhost' || /^[\d.]+$/.test(host) || host.includes(':');
  const name = plain ? (serverMode ? 'server' : 'laptop') : host.split('.')[0];
  return name.charAt(0).toUpperCase() + name.slice(1);
}

/** Milliseconds since `connected` went false (0 while connected), ticking twice a second. */
function useDownFor(connected: boolean) {
  const [since, setSince] = useState<number | null>(connected ? null : Date.now());
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (connected) return setSince(null);
    setSince((s) => s ?? Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [connected]);
  return since === null ? 0 : Math.max(0, now - since);
}

/**
 * Lost connection to this Otterdeck. Phone: a calm full screen that says where it is connecting to;
 * desktop: the small note at the top. Both wait a moment, so a quick reconnect never flashes.
 */
export function Connecting({
  connected,
  phone,
  serverMode,
  otherUrl,
  otherName,
}: {
  connected: boolean;
  phone: boolean;
  serverMode?: boolean;
  /** Another Otterdeck that answered last time, offered as a way out. */
  otherUrl?: string | null;
  otherName?: string | null;
}) {
  const downFor = useDownFor(connected);
  // Keep the screen mounted for its fade out after the connection is back.
  const [shown, setShown] = useState(false);
  const visible = !connected && downFor >= SHOW_AFTER;
  useEffect(() => {
    if (visible) return setShown(true);
    const t = window.setTimeout(() => setShown(false), 320);
    return () => clearTimeout(t);
  }, [visible]);
  if (!shown && !visible) return null;

  const where = machineName(serverMode);
  const goLabel = `Zu ${otherName || 'einem anderen Rechner'}`;

  if (!phone)
    return !visible ? null : (
      <div className="offline" role="status">
        <span>{where} nicht erreichbar. Neuer Versuch läuft …</span>
        {otherUrl && (
          <a className="offline-go" href={otherUrl}>
            {goLabel}
          </a>
        )}
      </div>
    );

  const explain = downFor >= EXPLAIN_AFTER;
  return (
    <div className={`connecting${visible ? '' : ' connecting-out'}`} role="alertdialog" aria-live="polite" aria-label={`Verbinde mit ${where}`}>
      <div className="connecting-body">
        <div className="connecting-mark" aria-hidden="true">
          <span className="connecting-ring" />
          {/* Inline: with the server gone, /mark.svg could not load anymore. */}
          <svg viewBox="14 15 36 34">
            <defs>
              <mask id="connecting-spark">
                <rect x="0" y="0" width="64" height="64" fill="#fff" />
                <path d="M32 23C33.14 31.36 33.14 31.36 41.5 32.5C33.14 33.64 33.14 33.64 32 42C30.86 33.64 30.86 33.64 22.5 32.5C30.86 31.36 30.86 31.36 32 23Z" fill="#000" />
              </mask>
            </defs>
            <path d="M14 36c0-12 9-20 20-20 9 0 16 6 16 15 0 12-10 17-21 17-9 0-15-4-15-12z" fill="#fff" mask="url(#connecting-spark)" />
          </svg>
        </div>
        <h1>Verbinde mit {where}</h1>
        <p className={`connecting-explain${explain ? ' on' : ''}`}>
          {where} antwortet gerade nicht. Läuft Otterdeck dort und ist Tailscale an?
        </p>
      </div>
      <div className="connecting-actions">
        <button className="connecting-btn primary" onClick={() => location.reload()}>
          Erneut versuchen
        </button>
        {otherUrl && (
          <a className="connecting-btn quiet" href={otherUrl}>
            {goLabel}
          </a>
        )}
        <p className="connecting-hint">Neue Versuche laufen von selbst.</p>
      </div>
    </div>
  );
}
