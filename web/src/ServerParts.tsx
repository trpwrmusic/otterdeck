import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, CloudUpload, ExternalLink, Laptop, Server, Undo2, X } from 'lucide-react';
import type { AppState, HandoffView, MachineView, RemoteSession } from '../../shared/types';
import { api, usePersisted } from './api';
import { StatusMark } from './bits';

const toast = (text: string) => window.dispatchEvent(new CustomEvent('otter:toast', { detail: text }));

function ago(ms: number) {
  const min = Math.round((Date.now() - ms) / 60_000);
  if (min < 2) return 'gerade eben';
  if (min < 60) return `vor ${min} Min.`;
  const h = Math.round(min / 60);
  return h < 24 ? `vor ${h} Std.` : `vor ${Math.round(h / 24)} T.`;
}

const STATUS: Record<string, string> = {
  starting: 'startet …',
  ready: 'bereit',
  working: 'arbeitet',
  waiting: 'wartet auf dich',
  done: 'fertig',
  exited: 'beendet',
};

export const MachineIcon = ({ kind, size = 14 }: { kind: MachineView['kind']; size?: number }) =>
  kind === 'server' ? <Server size={size} /> : <Laptop size={size} />;

/** The other Otterdecks in the tailnet (PCs first, then servers). */
export const otherMachines = (state: AppState) => (state.machines ?? []).filter((m) => !m.self);

/** Machines a task can be handed to: they take tasks, and a server has its Claude key. */
export const handoffTargets = (machines: MachineView[]) => machines.filter((m) => !m.self && m.takesTasks && (m.kind !== 'server' || !!m.tokenAt));

// ---------- side panel card: what other machines still need (Claude key on a server) ----------

/** localStorage key: the card is hidden (the settings page brings it back). */
export const SERVER_CARD_HIDDEN = 'otter.card.server.hidden';

const keyDays = (m: MachineView) => (m.tokenAt ? Math.round((m.tokenAt + 365 * 864e5 - Date.now()) / 864e5) : null);

export function MachinesCard({ machines, projectId, onActivate }: { machines: MachineView[]; projectId: string; onActivate: (tabId: string) => void }) {
  const [url, setUrl] = useState('');
  const [unfolded, setUnfolded] = usePersisted('otter.card.server', false);
  const [hidden, setHidden] = usePersisted(SERVER_CARD_HIDDEN, false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const others = machines.filter((m) => !m.self);
  // A server takes tasks only with a Claude key (valid for a year).
  const needKey = others.filter((m) => m.kind === 'server' && m.takesTasks && (keyDays(m) ?? 0) < 21);
  if (hidden) return null;
  const folded = !unfolded && !needKey.length && !error;
  const setKey = (m: MachineView) => run(async () => onActivate((await api.connectServer(projectId, m.id)).tabId));

  return (
    <section className={`usage-card fold${folded ? ' folded' : ''}`} aria-label="Rechner">
      <div className="usage-head" role="button" tabIndex={0} onClick={() => setUnfolded(!unfolded)} title={folded ? 'Aufklappen' : 'Einklappen'}>
        <span className="usage-title">
          <Server size={14} /> Rechner
        </span>
        <span className={`usage-account${others.some((m) => m.online) ? ' on' : ''}`}>{others.length ? `${others.length} weitere` : 'nur dieser'}</span>
        <button
          className="usage-hide"
          title="Ausblenden"
          aria-label="Rechner-Karte ausblenden"
          onClick={(e) => {
            e.stopPropagation();
            setHidden(true);
            window.dispatchEvent(new CustomEvent('otter:toast', { detail: { text: 'Rechner-Karte ausgeblendet', sub: 'Zurückholen unter Einstellungen → Rechner' } }));
          }}
        >
          <X size={13} />
        </button>
      </div>
      {!folded && (
        <>
          {needKey.map((m) => (
            <div key={m.id} className="machine-key-row">
              <div className="usage-empty">
                {m.tokenAt
                  ? `Der Claude-Schlüssel auf ${m.name} läuft in ${keyDays(m)} Tagen ab.`
                  : `Damit ${m.name} Aufgaben übernehmen kann, braucht Claude dort einmal einen Schlüssel (gilt ein Jahr). Es öffnet sich ein Tab, du bestätigst im Browser, Otterdeck schickt den Schlüssel hinüber.`}
              </div>
              <button className="copy-btn primary remote-on" disabled={busy} onClick={() => setKey(m)}>
                {m.tokenAt ? 'Schlüssel erneuern' : 'Claude-Schlüssel einrichten'}
              </button>
            </div>
          ))}
          {!needKey.length && (
            <>
              <div className="usage-empty">
                Andere Rechner mit Otterdeck in deinem Tailnet erscheinen von selbst in der Seitenleiste. Einen, der nicht auftaucht, trägst du hier mit seiner Adresse ein.
              </div>
              <input className="server-url" value={url} onChange={(e) => setUrl(e.target.value)} spellCheck={false} placeholder="https://rechner.dein-tailnet.ts.net" />
              <button className="copy-btn remote-on" disabled={busy || !url.trim()} onClick={() => run(async () => (await api.setServer(url.trim()), setUrl('')))}>
                {busy ? 'Verbinde …' : 'Rechner eintragen'}
              </button>
            </>
          )}
        </>
      )}
      {error && <div className="remote-error">{error}</div>}
    </section>
  );
}

// ---------- dialog: hand a Claude tab to another machine ----------

export function HandoffDialog({ tabId, machines, onClose }: { tabId: string; machines: MachineView[]; onClose: () => void }) {
  const targets = handoffTargets(machines);
  const first = targets.find((m) => m.online && m.kind === 'server') ?? targets.find((m) => m.online) ?? targets[0];
  const [to, setTo] = useState<string | null>(first?.id ?? null);
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const target = targets.find((m) => m.id === to) ?? null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);

  const submit = async () => {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      await api.handOff(tabId, prompt.trim(), target.id);
      toast(`Claude macht auf ${target.name} weiter.`);
      onClose();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="dialog-scrim" onClick={() => !busy && onClose()}>
      <div className="dialog handoff-dialog" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Abgeben">
        <div className="dialog-title">
          <CloudUpload size={16} /> {target && targets.length === 1 ? `An ${target.name} abgeben` : 'Abgeben'}
        </div>
        {targets.length > 1 && (
          <div className="handoff-targets" role="radiogroup" aria-label="Rechner">
            {targets.map((m) => (
              <button
                key={m.id}
                role="radio"
                aria-checked={m.id === to}
                className={`handoff-target${m.id === to ? ' on' : ''}${m.online === false ? ' off' : ''}`}
                disabled={m.online === false}
                title={m.online === false ? `${m.name} ist gerade nicht erreichbar` : undefined}
                onClick={() => setTo(m.id)}
              >
                <MachineIcon kind={m.kind} /> {m.name}
              </button>
            ))}
          </div>
        )}
        <div className="usage-empty">
          Code (auch nicht Committetes) und dieser Chat gehen an {target?.name ?? 'den anderen Rechner'}. Claude macht dort weiter, hier stoppt der Tab. Mit „Zurückholen“ kommt
          alles wieder.
        </div>
        <textarea
          autoFocus
          rows={4}
          placeholder={`Was soll Claude auf ${target?.name ?? 'dem anderen Rechner'} erledigen? (leer = einfach weitermachen)`}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) submit();
          }}
        />
        {error && <div className="remote-error">{error}</div>}
        <div className="dialog-actions">
          <button className="copy-btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button className="copy-btn primary" disabled={busy || !target || target.online === false} onClick={submit}>
            {busy ? 'Packe ein …' : 'Abgeben'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------- sidebar: tasks running on another machine ----------

function HandoffRow({ h, state, onOpened }: { h: HandoffView; state: AppState; onOpened: (tabId: string | null) => void }) {
  const [busy, setBusy] = useState(false);
  const project = state.projects.find((p) => p.id === h.projectId);
  const m = (state.machines ?? []).find((x) => x.id === h.machineId);
  const attention = h.status === 'working' || h.status === 'waiting' || h.status === 'done' ? h.status : null;
  const back = async () => {
    setBusy(true);
    try {
      const r = await api.bringBack(h.id);
      toast(r.conflict ? `Zurückgeholt, aber mit Konflikten. Das Ergebnis liegt auch im Branch ${r.branch}.` : 'Zurückgeholt. Die Änderungen stehen unter „Änderungen“.');
      onOpened(r.tabId);
    } catch (err) {
      toast((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="row handoff-row" title={h.prompt || h.title}>
      <span className="handoff-icon">
        <MachineIcon kind={m?.kind ?? 'server'} />
      </span>
      <div className="row-text">
        <div className="row-name">{h.title}</div>
        <div className={`row-line${h.status === 'waiting' ? ' waiting' : ''}`}>
          {[h.machineName, h.status ? (STATUS[h.status] ?? h.status) : 'nicht erreichbar', project?.displayName].filter(Boolean).join(' · ')}
        </div>
      </div>
      <div className="row-mark handoff-actions">
        {attention && <StatusMark attention={attention} />}
        {h.url && (
          <a className="icon-btn" title={`Auf ${h.machineName} öffnen`} href={`${h.url}/?tab=${encodeURIComponent(h.serverTabId)}`}>
            <ExternalLink size={14} />
          </a>
        )}
        <button className="icon-btn" title="Zurückholen" disabled={busy || h.status === 'working'} onClick={back}>
          <Undo2 size={14} />
        </button>
      </div>
    </div>
  );
}

const SESSION_STATE: Record<string, string> = { waiting: 'wartet', working: 'arbeitet', done: 'fertig', ready: 'bereit', starting: 'startet', dormant: 'pausiert' };

export const sessionAttention = (s: RemoteSession) =>
  s.status === 'waiting' || s.status === 'working' ? s.status : s.status === 'done' && s.unseen ? ('done' as const) : null;

/** One session on another machine; a tap opens it there. */
export function RemoteSessionRow({ s, m, where = false }: { s: RemoteSession; m: MachineView; where?: boolean }) {
  const a = sessionAttention(s);
  const off = m.online === false || !m.url;
  const what = (s.status === 'waiting' || s.status === 'working') && s.detail ? s.detail : (SESSION_STATE[s.status] ?? s.status);
  return (
    <a className={`row other-row${off ? ' off' : ''}`} href={off ? undefined : `${m.url}/?tab=${encodeURIComponent(s.id)}`} title={off ? `${m.name} ist nicht erreichbar` : `Auf ${m.name} öffnen`}>
      <span className="avatar" style={{ width: 30, height: 30, fontSize: 13.8, borderRadius: 8.4 }}>
        {s.project.replace(/[^\p{L}\p{N}]/gu, '').charAt(0).toUpperCase() || '·'}
      </span>
      <div className="row-text">
        <div className="row-name">{s.title}</div>
        <div className={`row-line${s.status === 'waiting' ? ' waiting' : ''}`}>{[where ? m.name : s.project, what].filter(Boolean).join(' · ')}</div>
      </div>
      <div className="row-mark">{a && !off && <StatusMark attention={a} />}</div>
    </a>
  );
}

const rank = { waiting: 3, working: 2, done: 1 } as const;

/** Where this machine is, and what is going on over there: for the menu entries. */
function machineState(m: MachineView) {
  if (m.self) return { text: 'hier', wait: 0, attention: null };
  if (m.online === false) return { text: m.seenAt ? `aus, ${ago(m.seenAt)}` : 'aus', wait: 0, attention: null };
  const wait = m.sessions.filter((s) => s.status === 'waiting').length;
  const working = m.sessions.filter((s) => s.status === 'working').length;
  return { text: wait ? `${wait} ${wait === 1 ? 'wartet' : 'warten'}` : working ? `${working} ${working === 1 ? 'arbeitet' : 'arbeiten'}` : '', wait, attention: wait ? 'waiting' : working ? 'working' : null };
}

/** All Otterdecks as a menu under the current machine; a tap switches to that machine's page. */
function MachineMenu({ machines, anchor, onClose }: { machines: MachineView[]; anchor: HTMLElement; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState(() => {
    const r = anchor.getBoundingClientRect();
    return { x: r.left, y: r.bottom + 6, w: r.width };
  });
  useLayoutEffect(() => {
    const r = anchor.getBoundingClientRect();
    setPos({ x: r.left, y: r.bottom + 6, w: r.width });
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && !anchor.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('mousedown', down);
    window.addEventListener('keydown', key);
    window.addEventListener('blur', onClose);
    ref.current?.querySelector<HTMLElement>('.machine-item:not(.here)')?.focus();
    return () => {
      window.removeEventListener('mousedown', down);
      window.removeEventListener('keydown', key);
      window.removeEventListener('blur', onClose);
    };
  }, [anchor, onClose]);

  // On the page itself, not inside the sidebar: it floats above everything there.
  return createPortal(
    <div className="menu machine-menu" ref={ref} style={{ left: pos.x, top: pos.y, width: pos.w }} role="menu" aria-label="Rechner">
      {machines.map((m) => {
        const st = machineState(m);
        const off = !m.self && (m.online === false || !m.url);
        const body = (
          <>
            <span className="machine-item-icon">
              <MachineIcon kind={m.kind} size={15} />
            </span>
            <span className="machine-item-name">{m.name}</span>
            <span className={`machine-item-state${st.wait ? ' waiting' : ''}`}>
              {st.attention === 'working' && <StatusMark attention="working" size={11} />}
              {st.text}
            </span>
          </>
        );
        if (m.self)
          return (
            <button key={m.id} className="machine-item here" role="menuitem" aria-current="true" onClick={onClose}>
              {body}
            </button>
          );
        return (
          <a
            key={m.id}
            className={`machine-item${off ? ' off' : ''}`}
            role="menuitem"
            href={off ? undefined : m.url!}
            aria-disabled={off}
            title={off ? `${m.name} ist gerade nicht erreichbar` : `Zu ${m.name} wechseln`}
          >
            {body}
          </a>
        );
      })}
    </div>,
    document.body,
  );
}

/**
 * The machine you are on, as one line; a tap opens the list of all your Otterdecks. Below it, without
 * folding, what needs you on the others (and tasks handed to them); everything else is on the board.
 */
export function MachineCard({
  state,
  onOpened,
  onBoard,
  all = false,
}: {
  state: AppState;
  onOpened: (projectId: string, tabId: string | null) => void;
  onBoard?: () => void;
  /** Phone: list every session (there is no board next to it). */
  all?: boolean;
}) {
  const [menu, setMenu] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const others = otherMachines(state);
  if (!others.length) return null;
  const here = (state.machines ?? []).find((m) => m.self) ?? (state.machines ?? [])[0];
  const handoffs = state.handoffs ?? [];
  const handed = new Set(handoffs.map((h) => h.serverTabId));
  const items = others.flatMap((m) => m.sessions.filter((s) => !handed.has(s.id)).map((s) => ({ s, m })));
  const urgent = items
    .filter(({ s, m }) => m.online !== false && sessionAttention(s))
    .sort((a, b) => rank[sessionAttention(b.s)!] - rank[sessionAttention(a.s)!]);
  const shown = all ? items : urgent.slice(0, Math.max(0, 3 - handoffs.length));
  const hidden = items.length - shown.length;
  const waiting = others.reduce((n, m) => n + (m.online === false ? 0 : m.sessions.filter((s) => s.status === 'waiting').length), 0);
  const where = others.length > 1;

  return (
    <div className="machine">
      <button
        ref={button}
        className={`machine-current${menu ? ' open' : ''}`}
        aria-haspopup="menu"
        aria-expanded={menu}
        onClick={() => setMenu(!menu)}
        title="Rechner wechseln"
      >
        <span className="machine-item-icon">
          <MachineIcon kind={here.kind} size={15} />
        </span>
        <span className="machine-item-name">{here.name}</span>
        {waiting > 0 && (
          <span className="machine-wait" title={`${waiting} ${waiting === 1 ? 'Sitzung wartet' : 'Sitzungen warten'} auf anderen Rechnern auf dich`}>
            {waiting}
          </span>
        )}
        <ChevronDown size={14} className="machine-chev" />
      </button>
      {menu && button.current && <MachineMenu machines={state.machines ?? []} anchor={button.current} onClose={() => setMenu(false)} />}
      {(handoffs.length > 0 || shown.length > 0) && (
        <div className="machine-rows">
          {handoffs.map((h) => (
            <HandoffRow key={h.id} h={h} state={state} onOpened={(tabId) => onOpened(h.projectId, tabId)} />
          ))}
          {shown.map(({ s, m }) => (
            <RemoteSessionRow key={m.id + s.id} s={s} m={m} where={where} />
          ))}
        </div>
      )}
      {hidden > 0 && onBoard && (
        <button className="machine-more" onClick={onBoard}>
          {shown.length + handoffs.length > 0
            ? `${hidden} weitere ${where ? 'auf anderen Rechnern' : `auf ${others[0].name}`}`
            : `${hidden} ${hidden === 1 ? 'Sitzung' : 'Sitzungen'} ${where ? 'auf anderen Rechnern' : `auf ${others[0].name}`}`}
        </button>
      )}
    </div>
  );
}
