import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  FolderOpen,
  Copy,
  EyeOff,
  Globe,
  Laptop,
  Monitor,
  MoreHorizontal,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  Search,
  Server,
  Share2,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import type { AppEntry, AppPref, AppsDevice, AppsView, AppState } from '../../shared/types';
import { api, timeAgo, usePersisted } from './api';
import { ContextMenu, type MenuItem } from './bits';
import { BottomSheet, SheetItem } from './mobile';

/** How long an app counts as new. */
const NEW_FOR = 24 * 3600_000;

interface Props {
  state: AppState;
  phone: boolean;
  onOpenProject: (id: string) => void;
  onToast: (text: string, sub?: string) => void;
}

/** Why an app can't be shown live in here, or null when it can. */
function blocked(app: AppEntry, selfDevice: string | null, viewedRemotely: boolean): string | null {
  if (app.reachable === null) return 'Gerät gerade nicht erreichbar';
  if (!app.reachable) return 'Nicht erreichbar';
  if (app.source === 'local' && (app.device !== selfDevice || viewedRemotely)) return `Nur auf ${app.device}`;
  if (location.protocol === 'https:' && app.url.startsWith('http:')) return 'Vorschau nur über https';
  if (!app.framable) return 'Die App erlaubt keine Vorschau';
  return null;
}

const nameOf = (app: AppEntry, pref?: AppPref) => pref?.name || app.title || hostLabel(app);

function hostLabel(app: AppEntry) {
  try {
    const u = new URL(app.url);
    return u.hostname.split('.')[0] + (u.port ? ':' + u.port : '');
  } catch {
    return app.url;
  }
}

function DeviceIcon({ device, size = 16 }: { device: AppsDevice | undefined; size?: number }) {
  if (!device) return <Monitor size={size} />;
  if (/android|ios/i.test(device.os)) return <Smartphone size={size} />;
  if (device.self && !/linux/i.test(device.os)) return <Laptop size={size} />;
  if (/linux/i.test(device.os)) return <Server size={size} />;
  return <Monitor size={size} />;
}

/** The app's own icon; its first letter when it has none (or the icon can't load from here). */
export function AppIcon({ app, name, size = 22 }: { app: AppEntry; name: string; size?: number }) {
  const sources = useMemo(() => {
    const list: string[] = [];
    if (app.icon) list.push(app.icon);
    try {
      list.push(new URL('/favicon.ico', app.url).href);
    } catch {}
    // An http icon on an https page would be blocked anyway.
    return list.filter((s) => !(location.protocol === 'https:' && s.startsWith('http:')));
  }, [app.icon, app.url]);
  const [n, setN] = useState(0);
  const letter = (name.match(/[\p{L}\p{N}]/u)?.[0] ?? '?').toUpperCase();
  return (
    <span className="app-icon" style={{ width: size, height: size, fontSize: Math.round(size * 0.48) }}>
      {n < sources.length ? <img src={sources[n]} alt="" onError={() => setN(n + 1)} draggable={false} /> : letter}
    </span>
  );
}

/** The live page, shrunk into the card. Loads once the card comes near the screen. */
function LivePreview({ url, phone, reload }: { url: string; phone: boolean; reload: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [near, setNear] = useState(false);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setNear(true), { rootMargin: '400px' });
    io.observe(el);
    return () => {
      ro.disconnect();
      io.disconnect();
    };
  }, []);
  useEffect(() => setLoaded(false), [reload, url]);
  // The page is laid out at a real width (phone: a phone's, so you see its phone layout) and scaled down.
  const vw = phone ? 390 : 1280;
  const scale = size.w ? size.w / vw : 0;
  return (
    <div className={`app-shot live${loaded ? ' loaded' : ''}`} ref={box}>
      {near && scale > 0 && (
        <iframe
          key={reload}
          src={url}
          title=""
          aria-hidden
          tabIndex={-1}
          loading="lazy"
          referrerPolicy="no-referrer"
          sandbox="allow-scripts allow-same-origin allow-forms"
          style={{ width: vw, height: size.h / scale, transform: `scale(${scale})` }}
          onLoad={() => setLoaded(true)}
        />
      )}
    </div>
  );
}

function Placeholder({ app, name, reason }: { app: AppEntry; name: string; reason: string }) {
  return (
    <div className="app-shot still">
      <AppIcon app={app} name={name} size={44} />
      <span className="app-shot-note">{reason}</span>
    </div>
  );
}

interface CardProps {
  app: AppEntry;
  pref: AppPref | undefined;
  reason: string | null;
  phone: boolean;
  reload: number;
  projectName: string | null;
  renaming: boolean;
  onOpen: () => void;
  onMenu: (e: MouseEvent) => void;
  onRename: (name: string | null) => void;
}

function AppCard({ app, pref, reason, phone, reload, projectName, renaming, onOpen, onMenu, onRename }: CardProps) {
  const name = nameOf(app, pref);
  const fresh = app.firstSeen > 0 && Date.now() - app.firstSeen < NEW_FOR && app.source !== 'manual';
  const [draft, setDraft] = useState(name);
  useEffect(() => setDraft(name), [renaming, name]);
  const where = [app.port ? `Port ${app.port}` : null, projectName ?? (app.folder ? app.folder.split(/[\\/]/).filter(Boolean).at(-1) : null)].filter(Boolean).join(' · ');
  return (
    <article className={`app-card${app.reachable === false ? ' off' : ''}`} onContextMenu={phone ? undefined : onMenu}>
      <button className="app-card-shot" onClick={onOpen} aria-label={`${name} öffnen`}>
        {reason ? <Placeholder app={app} name={name} reason={reason} /> : <LivePreview url={app.url} phone={phone} reload={reload} />}
        <span className="app-card-flags">
          {pref?.pinned && (
            <span className="app-flag">
              <Pin size={11} />
            </span>
          )}
          {app.funnel && (
            <span className="app-flag warn">
              <Globe size={11} /> Öffentlich
            </span>
          )}
          {fresh && <span className="app-flag">Neu</span>}
        </span>
      </button>
      <div className="app-card-info">
        <AppIcon app={app} name={name} />
        <div className="app-card-text">
          {renaming ? (
            <input
              className="app-rename"
              autoFocus
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => onRename(draft.trim() && draft.trim() !== (app.title || hostLabel(app)) ? draft.trim() : null)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                if (e.key === 'Escape') onRename(pref?.name ?? null);
              }}
            />
          ) : (
            <span className="app-card-title" title={app.url}>
              {name}
            </span>
          )}
          <span className="app-card-meta">
            {app.reachable === false ? (
              <span className="app-off-text">
                {[app.port ? `Port ${app.port}` : null, app.source === 'serve' && app.target ? 'Freigabe ohne laufende App' : app.lastSeen ? `zuletzt ${timeAgo(app.lastSeen)}` : null]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            ) : (
              where || hostLabel(app)
            )}
          </span>
        </div>
        <button className="icon-btn app-card-more" onClick={onMenu} aria-label="Mehr">
          <MoreHorizontal size={18} />
        </button>
      </div>
    </article>
  );
}

/** Full view of one app inside Otterdeck: live and usable, as desktop or phone width. */
function AppViewer({ app, name, phone, onClose, onToast }: { app: AppEntry; name: string; phone: boolean; onClose: () => void; onToast: Props['onToast'] }) {
  const [as, setAs] = usePersisted<'desktop' | 'phone'>('otter.apps.viewer', 'desktop');
  const [reload, setReload] = useState(0);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const mode = phone ? 'desktop' : as;
  return (
    <div className="app-viewer" role="dialog" aria-label={name}>
      <header className="app-viewer-bar">
        <button className="icon-btn" onClick={onClose} aria-label="Zurück">
          <ArrowLeft size={18} />
        </button>
        <AppIcon app={app} name={name} size={22} />
        <div className="app-viewer-title">
          <span>{name}</span>
          <span className="app-viewer-url">{app.url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</span>
        </div>
        {!phone && (
          <div className="segmented app-viewer-size">
            <button className={mode === 'desktop' ? 'on' : ''} onClick={() => setAs('desktop')} aria-label="Desktop-Breite">
              <Monitor size={15} />
            </button>
            <button className={mode === 'phone' ? 'on' : ''} onClick={() => setAs('phone')} aria-label="Handy-Breite">
              <Smartphone size={15} />
            </button>
          </div>
        )}
        <button className="icon-btn" onClick={() => setReload((r) => r + 1)} aria-label="Neu laden">
          <RefreshCw size={16} />
        </button>
        <button
          className="icon-btn"
          onClick={() => navigator.clipboard.writeText(app.url).then(() => onToast('Link kopiert', app.url))}
          aria-label="Link kopieren"
        >
          <Copy size={16} />
        </button>
        <a className="btn small primary" href={app.url} target="_blank" rel="noopener noreferrer">
          Öffnen <ArrowUpRight size={14} />
        </a>
      </header>
      <div className={`app-viewer-stage ${mode}`}>
        <iframe
          key={reload}
          src={app.url}
          title={name}
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads"
        />
      </div>
    </div>
  );
}

const sourceOrder = { serve: 0, port: 1, manual: 2, local: 3 } as const;

export function AppsPage({ state, phone, onOpenProject, onToast }: Props) {
  const [view, setView] = useState<AppsView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [device, setDevice] = usePersisted<string>('otter.apps.device', '');
  const [q, setQ] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addUrl, setAddUrl] = useState('');
  const [open, setOpen] = useState<AppEntry | null>(null);
  const [menu, setMenu] = useState<{ app: AppEntry; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [armed, setArmed] = useState<string | null>(null);

  const load = useCallback(async (fresh = false) => {
    setLoading(true);
    try {
      setView(await api.apps(fresh));
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(() => document.visibilityState === 'visible' && load(), 20_000);
    const vis = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', vis);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', vis);
    };
  }, [load]);

  const prefs = view?.prefs ?? {};
  const self = view?.devices.find((d) => d.self) ?? null;
  const devices = new Map((view?.devices ?? []).map((d) => [d.name, d]));
  const projectName = (id: string | null) => (id ? state.projects.find((p) => p.id === id)?.displayName ?? null : null);

  const all = useMemo(() => {
    const list = [...(view?.apps ?? [])];
    return list.sort(
      (a, b) =>
        Number(!!prefs[b.id]?.pinned) - Number(!!prefs[a.id]?.pinned) ||
        Number(b.reachable !== false) - Number(a.reachable !== false) ||
        sourceOrder[a.source] - sourceOrder[b.source] ||
        nameOf(a, prefs[a.id]).localeCompare(nameOf(b, prefs[b.id]), 'de'),
    );
  }, [view, prefs]);

  const needle = q.trim().toLowerCase();
  const matches = (a: AppEntry) => !needle || [nameOf(a, prefs[a.id]), a.url, a.device, a.folder ?? ''].some((s) => s.toLowerCase().includes(needle));
  const visible = all.filter((a) => !prefs[a.id]?.hidden && matches(a));
  const hidden = all.filter((a) => prefs[a.id]?.hidden && matches(a));
  const withApps = [...new Set(all.filter((a) => !prefs[a.id]?.hidden).map((a) => a.device))];
  const activeDevice = device && withApps.includes(device) ? device : '';
  const shown = activeDevice ? visible.filter((a) => a.device === activeDevice) : visible;

  // Sections: this device first, then the others by name.
  const order = [...new Set([self?.name, ...[...devices.keys()].sort((a, b) => a.localeCompare(b, 'de')), ...shown.map((a) => a.device)])].filter(
    (d): d is string => !!d,
  );
  const sections = order
    .filter((d) => !activeDevice || d === activeDevice)
    .map((d) => ({ name: d, device: devices.get(d), apps: shown.filter((a) => a.device === d) }))
    .filter((s) => s.apps.length || (s.device?.otterdeck === 'old' && s.device.online && !needle));

  const setPref = async (app: AppEntry, pref: AppPref) => {
    setView((v) => (v ? { ...v, prefs: { ...v.prefs, [app.id]: { ...v.prefs[app.id], ...pref } } } : v));
    try {
      await api.appPref(app.id, pref);
    } catch (err) {
      onToast('Ging nicht', (err as Error).message);
      load();
    }
  };

  const act = async (label: string, run: () => Promise<unknown>, done: string) => {
    try {
      onToast(label);
      await run();
      onToast(done);
      load(true);
    } catch (err) {
      onToast('Ging nicht', (err as Error).message);
    }
  };

  const openApp = (app: AppEntry) => {
    const reason = blocked(app, self?.name ?? null, !!state.isRemote);
    if (!reason) return setOpen(app);
    if (app.reachable && !(app.source === 'local' && reason.startsWith('Nur auf'))) return window.open(app.url, '_blank', 'noopener');
    setMenu({ app, x: innerWidth / 2, y: innerHeight / 2 });
  };

  const items = (app: AppEntry): (MenuItem & { icon: ReactNode })[] => {
    const pref = prefs[app.id];
    const dev = devices.get(app.device);
    const canAct = !!dev && (dev.self || dev.otterdeck === 'yes');
    const list: (MenuItem & { icon: ReactNode })[] = [
      { label: 'In neuem Tab öffnen', icon: <ArrowUpRight size={18} />, onClick: () => window.open(app.url, '_blank', 'noopener') },
      {
        label: 'Link kopieren',
        icon: <Copy size={18} />,
        onClick: () => navigator.clipboard.writeText(app.url).then(() => onToast('Link kopiert', app.url)),
      },
    ];
    if (app.projectId && projectName(app.projectId))
      list.push({ label: `Projekt ${projectName(app.projectId)} öffnen`, icon: <FolderOpen size={18} />, onClick: () => onOpenProject(app.projectId!) });
    list.push(
      { label: 'Umbenennen', icon: <Pencil size={18} />, separatorBefore: true, onClick: () => setRenaming(app.id) },
      { label: pref?.pinned ? 'Nicht mehr anheften' : 'Anheften', icon: <Pin size={18} />, onClick: () => setPref(app, { pinned: !pref?.pinned }) },
      { label: pref?.hidden ? 'Wieder einblenden' : 'Ausblenden', icon: <EyeOff size={18} />, onClick: () => setPref(app, { hidden: !pref?.hidden }) },
    );
    if (app.source === 'local' && canAct && app.port)
      list.push({
        label: 'Im Tailnet freigeben',
        icon: <Share2 size={18} />,
        hint: `https, Port ${app.port}`,
        separatorBefore: true,
        onClick: () => act('Wird freigegeben …', () => api.appShare(app.device, app.port!), 'Im Tailnet freigegeben'),
      });
    if (app.source === 'serve' && canAct && !app.funnel)
      list.push({
        label: 'Freigabe beenden',
        icon: <Trash2 size={18} />,
        danger: true,
        separatorBefore: app.source !== 'serve',
        confirm: 'Wirklich beenden?',
        onClick: () => act('Freigabe wird beendet …', () => api.appUnshare(app.device, app.id), 'Freigabe beendet'),
      });
    if (app.source === 'manual')
      list.push({
        label: 'Aus der Liste entfernen',
        icon: <Trash2 size={18} />,
        danger: true,
        confirm: 'Wirklich entfernen?',
        onClick: () => act('Wird entfernt …', () => api.appRemove(app.id), 'Entfernt'),
      });
    return list;
  };

  const add = async () => {
    const url = addUrl.trim();
    if (!url) return;
    try {
      await api.appAdd(url);
      setAddUrl('');
      setAdding(false);
      load(true);
    } catch (err) {
      onToast('Ging nicht', (err as Error).message);
    }
  };

  const count = visible.length;
  const deviceCount = withApps.length;
  const publicCount = visible.filter((a) => a.funnel).length;
  const offline = visible.filter((a) => a.reachable === false).length;
  const lead =
    view === null
      ? 'Sucht auf deinen Geräten …'
      : count === 0
        ? 'Auf deinen Geräten läuft gerade keine Web-App.'
        : [
            `${count} ${count === 1 ? 'App' : 'Apps'} auf ${deviceCount} ${deviceCount === 1 ? 'Gerät' : 'Geräten'}`,
            publicCount ? `${publicCount} davon öffentlich` : null,
            offline ? `${offline} nicht erreichbar` : null,
          ]
            .filter(Boolean)
            .join(', ') + '.';

  const card = (app: AppEntry) => (
    <AppCard
      key={app.id}
      app={app}
      pref={prefs[app.id]}
      reason={blocked(app, self?.name ?? null, !!state.isRemote)}
      phone={phone}
      reload={reload}
      projectName={projectName(app.projectId)}
      renaming={renaming === app.id}
      onOpen={() => openApp(app)}
      onMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setArmed(null);
        setMenu({ app, x: e.clientX, y: e.clientY });
      }}
      onRename={(name) => {
        setRenaming(null);
        setPref(app, { name: name ?? '' });
      }}
    />
  );

  return (
    <main className="pane apps">
      <div className="apps-scroll">
        <div className="apps-inner">
          <div className="apps-head">
            <h1>Apps</h1>
            <div className="apps-head-actions">
              <button className={`icon-btn${loading ? ' spinning' : ''}`} onClick={() => (setReload((r) => r + 1), load(true))} aria-label="Neu suchen" title="Neu suchen">
                <RefreshCw size={17} />
              </button>
              <button className="btn" onClick={() => setAdding(!adding)}>
                <Plus size={15} /> {phone ? 'Hinzufügen' : 'App hinzufügen'}
              </button>
            </div>
          </div>
          <p className="apps-lead">{lead}</p>

          {adding && (
            <form
              className="apps-add"
              onSubmit={(e) => {
                e.preventDefault();
                add();
              }}
            >
              <div className="field">
                <Globe size={17} className="field-icon" />
                <input autoFocus value={addUrl} onChange={(e) => setAddUrl(e.target.value)} placeholder="Adresse, z. B. https://nas.tailnet.ts.net:5000" inputMode="url" />
              </div>
              <button className="btn primary" disabled={!addUrl.trim()}>
                Hinzufügen
              </button>
              <button type="button" className="icon-btn" onClick={() => setAdding(false)} aria-label="Abbrechen">
                <X size={17} />
              </button>
            </form>
          )}

          {(withApps.length > 1 || all.length > 8) && (
            <div className="apps-bar">
              {all.length > 8 && (
                <div className="field">
                  <Search size={17} className="field-icon" />
                  <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Apps durchsuchen" />
                </div>
              )}
              {withApps.length > 1 && (
                <div className="apps-chips" role="tablist">
                  <button className={!activeDevice ? 'on' : ''} onClick={() => setDevice('')}>
                    Alle
                  </button>
                  {order
                    .filter((d) => withApps.includes(d))
                    .map((d) => (
                      <button key={d} className={activeDevice === d ? 'on' : ''} onClick={() => setDevice(d)}>
                        <DeviceIcon device={devices.get(d)} size={14} /> {d}
                      </button>
                    ))}
                </div>
              )}
            </div>
          )}

          {error && <div className="apps-error">Die Übersicht konnte nicht laden: {error}</div>}

          {view === null && !error && (
            <div className="app-grid">
              {[0, 1, 2].map((i) => (
                <div key={i} className="app-card skeleton">
                  <div className="app-shot" />
                  <div className="app-card-info">
                    <span className="app-icon" />
                    <span className="skeleton-line" />
                  </div>
                </div>
              ))}
            </div>
          )}

          {sections.map((s) => (
            <section key={s.name} className="apps-device">
              <h2 className="apps-device-head">
                <span className="apps-device-icon">
                  <DeviceIcon device={s.device} size={16} />
                </span>
                <span className="apps-device-name">{s.name}</span>
                {s.device?.self && <span className="apps-device-note">{state.isRemote ? 'Hier läuft Otterdeck' : 'Dieses Gerät'}</span>}
                {s.device && !s.device.self && !s.device.online && <span className="apps-device-note">offline</span>}
              </h2>
              {s.device?.otterdeck === 'old' && (
                <p className="apps-device-hint">Otterdeck auf {s.name} ist älter und meldet noch keine Apps. Nach dem Update erscheinen sie hier.</p>
              )}
              {!!s.apps.length && <div className="app-grid">{s.apps.map(card)}</div>}
            </section>
          ))}

          {view && count === 0 && !needle && (
            <div className="apps-empty">
              <p>Sobald du eine Web-App startest oder mit <code>tailscale serve</code> freigibst, erscheint sie hier.</p>
            </div>
          )}
          {view && needle && !visible.length && <div className="apps-empty">Keine App passt zu „{q}“.</div>}

          {!!hidden.length && (
            <section className="apps-hidden">
              <button className="apps-hidden-toggle" onClick={() => setShowHidden(!showHidden)}>
                {showHidden ? 'Ausgeblendete verbergen' : `${hidden.length} ausgeblendet`}
              </button>
              {showHidden && <div className="app-grid">{hidden.map(card)}</div>}
            </section>
          )}
        </div>
      </div>

      {open && <AppViewer app={open} name={nameOf(open, prefs[open.id])} phone={phone} onClose={() => setOpen(null)} onToast={onToast} />}

      {menu && !phone && <ContextMenu x={menu.x} y={menu.y} items={items(menu.app)} onClose={() => setMenu(null)} />}
      {menu && phone && (
        <BottomSheet
          title={
            <span className="apps-sheet-title">
              <AppIcon app={menu.app} name={nameOf(menu.app, prefs[menu.app.id])} size={28} />
              <span>
                {nameOf(menu.app, prefs[menu.app.id])}
                <small>{menu.app.url.replace(/^https?:\/\//, '').replace(/\/$/, '')}</small>
              </span>
            </span>
          }
          onClose={() => setMenu(null)}
        >
          {items(menu.app).map((it) => (
            <SheetItem
              key={it.label}
              icon={armed === it.label ? <Check size={18} /> : it.icon}
              label={armed === it.label && it.confirm ? it.confirm : it.label}
              sub={it.hint}
              danger={it.danger}
              onClick={() => {
                if (it.confirm && armed !== it.label) return setArmed(it.label);
                setMenu(null);
                setArmed(null);
                it.onClick?.();
              }}
            />
          ))}
        </BottomSheet>
      )}
    </main>
  );
}
