import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  ChevronRight,
  CodeXml,
  Download,
  FileText,
  Folder,
  FolderGit2,
  FolderPlus,
  GitBranch,
  HardDrive,
  House,
  LoaderCircle,
  Monitor,
  Plus,
  Search,
  TextCursorInput,
  X,
} from 'lucide-react';
import type { FolderListing, FolderRoot, Suggestion } from '../../shared/types';
import { api, timeAgo, usePersisted } from './api';

/** A folder's own icon (icon.svg, favicon …) or its first letter. */
function FolderAvatar({ name, path, icon, size = 40 }: { name: string; path: string; icon?: boolean; size?: number }) {
  const [failed, setFailed] = useState(false);
  const letter = name.replace(/[^\p{L}\p{N}]/gu, '').charAt(0).toUpperCase() || '·';
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.42, borderRadius: size * 0.28 }}>
      {icon && !failed ? (
        <img src={`/api/fs/icon?path=${encodeURIComponent(path)}`} alt="" onError={() => setFailed(true)} draggable={false} />
      ) : (
        letter
      )}
    </span>
  );
}

const ROOT_ICON = { home: House, desktop: Monitor, docs: FileText, dev: CodeXml, drive: HardDrive } as const;

/** A path's breadcrumb: drive (or /) or the home folder first, then one step per folder. */
function crumbsOf(p: string, sep: string, home: string) {
  const out: { label: string; path: string; home?: boolean }[] = [];
  const h = home.replace(/[\\/]+$/, '');
  let base: string;
  let rest: string;
  if (h && (p.toLowerCase() === h.toLowerCase() || p.toLowerCase().startsWith(h.toLowerCase() + sep))) {
    out.push({ label: h.split(sep).pop() || h, path: h, home: true });
    base = h;
    rest = p.slice(h.length);
  } else if (sep === '\\') {
    base = p.slice(0, 2);
    out.push({ label: base, path: base + '\\' });
    rest = p.slice(2);
  } else {
    out.push({ label: '/', path: '/' });
    base = '';
    rest = p;
  }
  for (const seg of rest.split(sep).filter(Boolean)) {
    base += sep + seg;
    out.push({ label: seg, path: base });
  }
  return out;
}

type Busy = null | 'main' | 'create' | 'clone' | `add:${string}`;

export function AddProject({
  onAdded,
  onClose,
  sep = '\\',
  home = '',
}: {
  onAdded: (id: string) => void;
  /** Leaves the page (none on the very first start without projects). */
  onClose?: () => void;
  sep?: string;
  home?: string;
}) {
  const win = sep === '\\';
  const fine = typeof matchMedia !== 'undefined' && matchMedia('(pointer: fine)').matches;

  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  const [allSugg, setAllSugg] = useState(false);
  const [roots, setRoots] = useState<FolderRoot[]>([]);

  const [dir, setDir] = usePersisted('otter.browseDir', '');
  const [listing, setListing] = useState<FolderListing | null>(null);
  const listingRef = useRef<FolderListing | null>(null);
  listingRef.current = listing;
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState('');
  const [hi, setHi] = useState(-1);
  const [notice, setNotice] = useState<string | null>(null);

  const [editing, setEditing] = useState(false);
  const [pathText, setPathText] = useState('');
  const [pathError, setPathError] = useState<string | null>(null);

  const [compose, setCompose] = useState<null | 'folder' | 'clone'>(null);
  const [name, setName] = useState('');
  const [repo, setRepo] = useState('');
  const [git, setGit] = usePersisted('otter.newGit', true);

  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<{ where: 'sugg' | 'browser' | 'compose'; text: string } | null>(null);

  const filterRef = useRef<HTMLInputElement>(null);
  const pathRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const crumbRef = useRef<HTMLElement>(null);
  const seq = useRef(0);

  const go = useCallback(
    async (p: string, o: { typed?: boolean; select?: string } = {}) => {
      const n = ++seq.current;
      setLoading(true);
      try {
        const l = await api.folder(p);
        if (n !== seq.current) return;
        setListing(l);
        setDir(l.path);
        setFilter('');
        setEditing(false);
        setPathError(null);
        setNotice(null);
        setError(null);
        setHi(o.select ? l.entries.findIndex((e) => e.name === o.select) : -1);
        if (!o.select && listRef.current) listRef.current.scrollTop = 0;
      } catch (err) {
        if (n !== seq.current) return;
        const msg = (err as Error).message;
        if (o.typed) setPathError(msg);
        else if (!listingRef.current) void go('');
        else setNotice(msg);
      } finally {
        if (n === seq.current) setLoading(false);
      }
    },
    [setDir],
  );

  useEffect(() => {
    api.suggestions().then(setSuggestions).catch(() => setSuggestions([]));
    api.folderRoots().then(setRoots).catch(() => {});
    void go(dir);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const q = filter.trim().toLowerCase();
  const shown = listing ? (q ? listing.entries.filter((e) => e.name.toLowerCase().includes(q)) : listing.entries) : [];

  // The breadcrumb always shows its end (the current folder).
  useLayoutEffect(() => {
    if (crumbRef.current) crumbRef.current.scrollLeft = crumbRef.current.scrollWidth;
  }, [listing?.path, editing]);
  useEffect(() => {
    listRef.current?.querySelector('.ap-row.hi')?.scrollIntoView({ block: 'nearest' });
  }, [hi, listing]);
  useEffect(() => {
    if (fine && !compose && !editing && listing) (filterRef.current ?? listRef.current)?.focus({ preventScroll: true });
  }, [fine, compose, editing, listing]);
  useEffect(() => {
    if (editing) pathRef.current?.select();
  }, [editing]);

  const startEdit = () => {
    setPathText(listing?.path ?? '');
    setPathError(null);
    setEditing(true);
  };
  // Ctrl+L: type a path, like in Explorer and the browser.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l' && !compose) {
        e.preventDefault();
        startEdit();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const up = () => {
    if (listing?.parent) void go(listing.parent, { select: listing.name });
  };

  const add = async (p: string, key: Busy, where: 'sugg' | 'browser' | 'compose', fn = () => api.addProject(p)) => {
    setBusy(key);
    setError(null);
    try {
      const { id } = await fn();
      onAdded(id);
    } catch (err) {
      setError({ where, text: (err as Error).message });
    } finally {
      setBusy(null);
    }
  };

  const composeRef = useRef<HTMLFormElement>(null);
  const openCompose = (kind: 'folder' | 'clone') => {
    setCompose(kind);
    setError(null);
  };
  useEffect(() => {
    if (compose) composeRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [compose]);
  const repoName = repo.trim().replace(/\/+$/, '').split(/[/:]/).pop()?.replace(/\.git$/, '') ?? '';
  const newName = compose === 'clone' ? repoName : name.trim();
  const taken = !!newName && !!listing?.entries.some((e) => e.name.toLowerCase() === newName.toLowerCase());
  const target = listing ? `${listing.path.replace(/[\\/]+$/, '')}${sep}${newName || '…'}` : '';
  const submitCompose = () => {
    if (!listing) return;
    if (taken) return setError({ where: 'compose', text: `„${newName}“ gibt es hier schon.` });
    if (compose === 'folder') {
      if (!name.trim()) return setError({ where: 'compose', text: 'Wie soll der Ordner heißen?' });
      void add('', 'create', 'compose', () => api.createProject(listing.path, name.trim(), git));
    } else {
      if (!repo.trim()) return setError({ where: 'compose', text: 'Welches Repo? Zum Beispiel name/repo.' });
      void add('', 'clone', 'compose', () => api.cloneProject(repo.trim(), listing.path));
    }
  };

  const looksLikePath = (t: string) => (win ? /^"?[a-zA-Z]:[\\/]/ : /^(\/|~)/).test(t.trim());

  const onBrowserKey = (e: React.KeyboardEvent) => {
    if (compose || editing || !listing) return;
    const t = e.target as HTMLElement;
    const inFilter = t === filterRef.current;
    if (!inFilter && t.tagName !== 'DIV') return; // buttons handle their own keys
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHi((h) => Math.min(shown.length - 1, h + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHi((h) => Math.max(0, h - 1));
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      const row = shown[hi];
      void add(row?.path ?? listing.path, row ? `add:${row.path}` : 'main', 'browser');
    } else if (e.key === 'Enter') {
      const row = shown[hi] ?? (shown.length === 1 ? shown[0] : null);
      if (row) {
        e.preventDefault();
        void go(row.path);
      }
    } else if (e.key === 'Backspace' && !filter) {
      e.preventDefault();
      up();
    } else if (e.key === 'Escape') {
      if (filter) setFilter('');
      else onClose?.();
    }
  };

  const crumbs = listing ? crumbsOf(listing.path, sep, home) : [];
  const activeRoot = listing
    ? roots
        .filter((r) => {
          const a = listing.path.toLowerCase();
          const b = r.path.toLowerCase().replace(/[\\/]+$/, '');
          return a === b || a.startsWith(b + sep) || (r.kind === 'drive' && a.startsWith(b));
        })
        .sort((a, b) => b.path.length - a.path.length)[0]?.path
    : undefined;

  const sugg = suggestions ?? [];
  const suggLimit = allSugg ? sugg.length : 4;
  const tidy = (p: string) => {
    const h = home.replace(/[\\/]+$/, '');
    return h && p.toLowerCase().startsWith(h.toLowerCase() + sep) ? '~' + p.slice(h.length) : p;
  };
  /** The folder a suggestion lies in, short: ~\Documents\…\Projects */
  const where = (p: string) => {
    const t = tidy(p.slice(0, p.lastIndexOf(sep)) || p);
    const parts = t.split(sep);
    return t.length > 34 && parts.length > 3 ? [parts[0], '…', ...parts.slice(-2)].join(sep) : t;
  };

  const spinner = <LoaderCircle size={16} className="spin" />;

  return (
    <main className="pane add">
      <div className="ap">
        <header className="ap-head">
          <h1>Projekt hinzufügen</h1>
          {onClose && (
            <button className="icon-btn ap-close" onClick={onClose} aria-label="Schließen" title="Schließen">
              <X size={20} />
            </button>
          )}
        </header>

        {(suggestions === null || sugg.length > 0) && (
          <section className="ap-section">
            <h2 className="ap-h2">Zuletzt mit Claude Code benutzt</h2>
            <div className="ap-sugg-grid">
              {suggestions === null
                ? [0, 1].map((i) => <div key={i} className="ap-sugg ap-skel" />)
                : sugg.slice(0, suggLimit).map((s) => (
                    <button
                      key={s.path}
                      className="ap-sugg"
                      disabled={!!busy}
                      onClick={() => add(s.path, `add:${s.path}`, 'sugg')}
                      title={`${s.path} hinzufügen`}
                    >
                      <FolderAvatar name={s.name} path={s.path} icon={s.icon} />
                      <span className="ap-sugg-text">
                        <span className="ap-sugg-name">{s.name}</span>
                        <span className="ap-sugg-path">{where(s.path)}</span>
                        <span className="ap-sugg-meta">
                          {s.branch && (
                            <span className="ap-branch">
                              <GitBranch size={12} />
                              {s.branch}
                            </span>
                          )}
                          <span>{timeAgo(s.lastUsed)}</span>
                        </span>
                      </span>
                      <span className="ap-sugg-add">{busy === `add:${s.path}` ? spinner : <Plus size={18} />}</span>
                    </button>
                  ))}
            </div>
            {sugg.length > 4 && (
              <button className="ap-more" onClick={() => setAllSugg(!allSugg)}>
                {allSugg ? 'Weniger anzeigen' : `Alle ${sugg.length} anzeigen`}
              </button>
            )}
            {error?.where === 'sugg' && <div className="ap-error">{error.text}</div>}
          </section>
        )}

        <section className="ap-section">
          <h2 className="ap-h2">Ordner wählen</h2>
          <div className="ap-browser" onKeyDown={onBrowserKey}>
            {roots.length > 0 && (
              <div className="ap-quick">
                {roots.map((r) => {
                  const Icon = ROOT_ICON[r.kind];
                  return (
                    <button key={r.path} className={`ap-chip${r.path === activeRoot ? ' on' : ''}`} onClick={() => go(r.path)} title={r.path}>
                      <Icon size={15} />
                      {r.label}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="ap-bar">
              <button className="icon-btn ap-up" onClick={up} disabled={!listing?.parent} aria-label="Übergeordneter Ordner" title="Übergeordneter Ordner (Rücktaste)">
                <ArrowUp size={18} />
              </button>
              {editing ? (
                <form
                  className="field ap-pathfield"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (pathText.trim()) void go(pathText, { typed: true });
                  }}
                >
                  <input
                    ref={pathRef}
                    value={pathText}
                    spellCheck={false}
                    autoCapitalize="off"
                    autoCorrect="off"
                    aria-label="Pfad"
                    placeholder={win ? 'C:\\dev\\mein-projekt' : '~/dev/mein-projekt'}
                    onChange={(e) => {
                      setPathText(e.target.value);
                      setPathError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        e.preventDefault();
                        e.stopPropagation();
                        setEditing(false);
                        setPathError(null);
                      }
                    }}
                  />
                  <button className="btn primary small" type="submit" disabled={loading}>
                    Öffnen
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label="Abbrechen"
                    onClick={() => {
                      setEditing(false);
                      setPathError(null);
                    }}
                  >
                    <X size={16} />
                  </button>
                </form>
              ) : (
                <>
                  <nav className="ap-crumbs" ref={crumbRef} aria-label="Pfad" onDoubleClick={startEdit}>
                    {crumbs.map((c, i) => {
                      const last = i === crumbs.length - 1;
                      return (
                        <span key={c.path} className="ap-crumb-wrap">
                          {i > 0 && <ChevronRight size={14} className="ap-crumb-sep" />}
                          <button className={`ap-crumb${last ? ' on' : ''}`} onClick={() => !last && go(c.path)} title={c.path}>
                            {c.home && <House size={14} />}
                            {c.label}
                            {last && listing?.branch && (
                              <span className="ap-branch">
                                <GitBranch size={12} />
                                {listing.branch}
                              </span>
                            )}
                          </button>
                        </span>
                      );
                    })}
                  </nav>
                  <button className="icon-btn ap-type" onClick={startEdit} aria-label="Pfad eingeben" title="Pfad eingeben (Strg+L)">
                    <TextCursorInput size={18} />
                  </button>
                </>
              )}
            </div>
            {pathError && <div className="ap-error ap-path-error">{pathError}</div>}

            {listing && listing.entries.length > 6 && !editing && (
              <label className="field ap-filter">
                <Search size={16} className="field-icon" />
                <input
                  ref={filterRef}
                  value={filter}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoCorrect="off"
                  placeholder={`In „${listing.name}“ suchen`}
                  onChange={(e) => {
                    setFilter(e.target.value);
                    setHi(e.target.value.trim() ? 0 : -1);
                  }}
                  onPaste={(e) => {
                    // A pasted path opens that folder right away.
                    const t = e.clipboardData.getData('text');
                    if (looksLikePath(t) && !t.includes('\n')) {
                      e.preventDefault();
                      void go(t, { typed: true });
                    }
                  }}
                />
                {filter && (
                  <button type="button" className="icon-btn ap-filter-clear" aria-label="Suche leeren" onClick={() => setFilter('')}>
                    <X size={15} />
                  </button>
                )}
              </label>
            )}

            {notice && <div className="ap-error ap-notice">{notice}</div>}

            <div className={`ap-list${loading ? ' loading' : ''}`} ref={listRef} role="listbox" aria-label="Unterordner" tabIndex={-1}>
              {!listing ? (
                <div className="ap-empty">{spinner}</div>
              ) : shown.length === 0 ? (
                <div className="ap-empty">{q ? `Kein Ordner mit „${filter.trim()}“` : 'Keine Unterordner'}</div>
              ) : (
                shown.map((e, i) => (
                  <div
                    key={e.path}
                    className={`ap-row${i === hi ? ' hi' : ''}${e.git ? ' git' : ''}`}
                    role="option"
                    aria-selected={i === hi}
                    onClick={() => go(e.path)}
                    title={e.path}
                  >
                    <span className="ap-row-icon">{e.git ? <FolderGit2 size={19} /> : <Folder size={19} />}</span>
                    <span className="ap-row-name">{e.name}</span>
                    {e.branch && (
                      <span className="ap-branch">
                        <GitBranch size={12} />
                        {e.branch}
                      </span>
                    )}
                    {e.project && <span className="ap-tag">In Otterdeck</span>}
                    {e.git && !e.project && (
                      <button
                        className="ap-row-add"
                        disabled={!!busy}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          void add(e.path, `add:${e.path}`, 'browser');
                        }}
                        aria-label={`„${e.name}“ hinzufügen`}
                        title={`„${e.name}“ hinzufügen (Strg+Enter)`}
                      >
                        {busy === `add:${e.path}` ? spinner : <Plus size={17} />}
                      </button>
                    )}
                    <ChevronRight size={17} className="ap-row-go" />
                  </div>
                ))
              )}
              {listing?.truncated && <div className="ap-empty">Nur die ersten 500 Ordner. Such nach dem Namen.</div>}
            </div>

            {compose ? (
              <form
                ref={composeRef}
                className="ap-compose"
                onSubmit={(e) => {
                  e.preventDefault();
                  submitCompose();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    e.stopPropagation();
                    setCompose(null);
                  }
                }}
              >
                <div className="ap-compose-title">
                  {compose === 'folder' ? <FolderPlus size={17} /> : <Download size={17} />}
                  {compose === 'folder' ? 'Neuer Ordner in' : 'Von GitHub klonen nach'} <b>{listing?.name}</b>
                </div>
                <div className="field">
                  {compose === 'folder' ? (
                    <input
                      key="name"
                      autoFocus
                      value={name}
                      spellCheck={false}
                      autoCapitalize="off"
                      onChange={(e) => {
                        setName(e.target.value);
                        setError(null);
                      }}
                      placeholder="mein-projekt"
                      aria-label="Ordnername"
                    />
                  ) : (
                    <input
                      key="repo"
                      autoFocus
                      value={repo}
                      spellCheck={false}
                      autoCapitalize="off"
                      autoCorrect="off"
                      onChange={(e) => {
                        setRepo(e.target.value);
                        setError(null);
                      }}
                      placeholder="name/repo oder https://github.com/…"
                      aria-label="Repo"
                    />
                  )}
                </div>
                <div className="ap-compose-row">
                  <code className="ap-target" title={target}>{tidy(target)}</code>
                  {compose === 'folder' && (
                    <label className="ap-check">
                      <input type="checkbox" checked={git} onChange={(e) => setGit(e.target.checked)} />
                      Git einrichten
                    </label>
                  )}
                </div>
                {(error?.where === 'compose' || taken) && (
                  <div className="ap-error">{error?.where === 'compose' ? error.text : `„${newName}“ gibt es hier schon.`}</div>
                )}
                <div className="ap-compose-actions">
                  <button type="button" className="btn quiet big" onClick={() => setCompose(null)} disabled={busy === 'create' || busy === 'clone'}>
                    Abbrechen
                  </button>
                  <button className="btn primary big" type="submit" disabled={!!busy || !newName || taken}>
                    {busy === 'create' ? 'Lege an …' : busy === 'clone' ? 'Klone …' : compose === 'folder' ? 'Anlegen und hinzufügen' : 'Klonen und hinzufügen'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="ap-foot">
                {error?.where === 'browser' && <div className="ap-error">{error.text}</div>}
                <div className="ap-foot-row">
                  <div className="ap-foot-alt">
                    <button className="btn quiet" onClick={() => openCompose('folder')} disabled={!listing}>
                      <FolderPlus size={16} /> Neuer Ordner
                    </button>
                    <button className="btn quiet" onClick={() => openCompose('clone')} disabled={!listing}>
                      <Download size={16} /> Von GitHub klonen
                    </button>
                  </div>
                  <button
                    className="btn primary big ap-main"
                    disabled={!listing || !!busy || loading}
                    onClick={() => listing && add(listing.path, 'main', 'browser')}
                    title={listing ? `${listing.path} (Strg+Enter)` : undefined}
                  >
                    {busy === 'main' ? spinner : listing?.project ? null : <Plus size={18} />}
                    <span className="ap-main-label">
                      {listing ? (listing.project ? `„${listing.name}“ öffnen` : `„${listing.name}“ hinzufügen`) : 'Hinzufügen'}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
