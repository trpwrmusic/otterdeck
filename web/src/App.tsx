import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Menu, X } from 'lucide-react';
import type { AppState, Chat, TabView } from '../../shared/types';
import { api, useAppState, usePersisted } from './api';
import { AddProject } from './AddProject';
import { ChatsPage } from './ChatsPage';
import { SchedulesPage } from './SchedulesPage';
import { Connecting } from './Connecting';
import { CommandPalette, type Command } from './CommandPalette';
import { ProjectPane } from './ProjectPane';
import { SettingsPage } from './SettingsPage';
import { SetupPage } from './SetupPage';
import { fullName, Sidebar, sidebarOrder } from './Sidebar';
import { shortcutFor } from './shortcuts';
import { TabBar, usePhone, useVisualViewport, type PhoneSection } from './mobile';
import { MobileHome } from './MobileHome';
import { PluginPage } from './PluginPage';
import type { PanelFocus } from './ChangesPanel';
import { AppsPage } from './AppsPage';
import { BoardPage } from './BoardPage';
import { EditsOpen } from './chat/ToolCard';
import type { View } from './Sidebar';
import { IN_DESKTOP } from './api';

/** In the desktop app the app itself notifies (tray), so the page doesn't ask the browser to. */
const notifySupported = typeof Notification !== 'undefined' && !IN_DESKTOP;

export function App() {
  const { state, connected } = useAppState();
  const [selected, setSelected] = usePersisted<string | null>('otter.project', null);
  /** Per project: which tab is in front (null = start page). */
  const [activeTabs, setActiveTabs] = usePersisted<Record<string, string | null>>('otter.tabs', {});
  const [view, setView] = usePersisted<View>('otter.view', 'project');
  const adding = view !== 'project';
  const setAdding = (on: boolean) => setView(on ? 'add' : 'project');
  const [dragging, setDragging] = useState(false);
  const [chatsReload, setChatsReload] = useState(0);
  const [toast, setToast] = useState<{ text: string; sub?: string; action?: { label: string; run: () => void } } | null>(null);
  /** The pointer rests on the toast: it stays until you leave it. */
  const [toastHold, setToastHold] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(notifySupported ? Notification.permission : 'unsupported');
  const [visible, setVisible] = useState(!document.hidden && document.hasFocus());

  const project = state?.projects.find((p) => p.id === selected) ?? null;
  const tabs = state?.tabs.filter((t) => t.projectId === project?.id) ?? [];
  const stored = project ? activeTabs[project.id] : undefined;
  // A stored tab that no longer exists falls back to the first tab, or the start page.
  // Diff/file tabs ("view:…") are checked by the project pane itself.
  const activeTab = stored === null ? null : stored?.startsWith('view:') ? stored : (tabs.find((t) => t.id === stored)?.id ?? tabs[0]?.id ?? null);

  /** Narrow windows: the sidebar is a sheet that opens over the work. */
  const [navOpen, setNavOpen] = useState(false);
  /** Phone: the start screen (sessions that need you, then projects) instead of the sidebar. */
  const phone = usePhone();
  const [phoneHome, setPhoneHome] = useState(true);
  const phoneRef = useRef(phone);
  phoneRef.current = phone;
  useVisualViewport(phone);
  /** Phone: into a project. A history entry makes the system back gesture return to the start screen. */
  const enterPane = useCallback(() => {
    if (!phoneRef.current) return;
    if (history.state?.otter !== 'pane') history.pushState({ otter: 'pane' }, '');
    setPhoneHome(false);
  }, []);
  const goHome = useCallback(() => {
    if (history.state?.otter === 'pane') history.back();
    else setPhoneHome(true);
  }, []);
  useEffect(() => {
    const onPop = () => {
      if (!phoneRef.current) return;
      setPhoneHome(true);
      setView('project');
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  // Phone start: the start screen shows what needs you first. A link with ?project=… goes straight there.
  const booted = useRef(false);
  const justAdded = useRef<{ id: string; at: number } | null>(null);
  useEffect(() => {
    if (booted.current || !state) return;
    booted.current = true;
    // Opened from elsewhere (e.g. the server's "Laptop" list): ?project=<id> goes straight there.
    const wanted = new URLSearchParams(location.search).get('project');
    if (wanted) {
      history.replaceState(null, '', location.pathname);
      if (state.projects.some((p) => p.id === wanted)) {
        setView('project');
        setSelected(wanted);
        setPhoneHome(false);
        return;
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);
  const [palette, setPalette] = useState(false);
  /** A plugin's search result to show in its side-panel tab. */
  const [panelFocus, setPanelFocus] = useState<PanelFocus | null>(null);
  const selectProject = useCallback(
    (id: string) => {
      setView('project');
      setSelected(id);
      setNavOpen(false);
      enterPane();
    },
    [setSelected, enterPane],
  );

  // Short messages from anywhere in the app (e.g. an icon that could not be stored).
  useEffect(() => {
    const on = (e: Event) => {
      // A plain text, or { text, sub, action } (e.g. "Rückgängig" after archiving a chat).
      const d = (e as CustomEvent).detail;
      setToast(d && typeof d === 'object' && typeof d.text === 'string' ? d : { text: String(d) });
    };
    window.addEventListener('otter:toast', on);
    return () => window.removeEventListener('otter:toast', on);
  }, []);

  useEffect(() => {
    if (!toast || toastHold) return;
    const t = setTimeout(() => setToast(null), 7000);
    return () => clearTimeout(t);
  }, [toast, toastHold]);
  useEffect(() => {
    if (!toast) setToastHold(false);
  }, [toast]);

  /** Continue a chat inside a project (copies it there first if needed). */
  const openChat = useCallback(
    async (chat: Chat, projectId: string) => {
      try {
        const { tabId } = await api.attachChat(chat, projectId, true);
        selectProject(projectId);
        if (tabId) activate(projectId, tabId);
      } catch (e) {
        setToast({ text: (e as Error).message });
      }
    },
    [selectProject],
  );

  const dropChat = useCallback(
    async (projectId: string, chat: Chat) => {
      setDragging(false);
      const name = state?.projects.find((p) => p.id === projectId)?.displayName ?? 'das Projekt';
      try {
        const { copied } = await api.attachChat(chat, projectId);
        setChatsReload((n) => n + 1);
        setToast({
          text: copied ? `„${chat.title}“ liegt jetzt bei ${name}` : `„${chat.title}“ liegt schon bei ${name}`,
          action: { label: 'Fortsetzen', run: () => openChat(chat, projectId) },
        });
      } catch (e) {
        setToast({ text: (e as Error).message });
      }
    },
    [state, openChat],
  );
  const activate = useCallback((projectId: string, tabId: string | null) => setActiveTabs((m) => ({ ...m, [projectId]: tabId })), [setActiveTabs]);
  /** A plugin started a session: go there. The tab may reach the state a moment later. */
  const openPluginTab = useCallback(
    (projectId: string, tabId: string | null) => {
      selectProject(projectId);
      if (tabId) setTimeout(() => activate(projectId, tabId), 300);
    },
    [selectProject, activate],
  );
  const showPluginToast = useCallback((text: string, sub?: string) => setToast({ text, sub }), []);
  const panelPlugins = useMemo(() => (state?.plugins ?? []).filter((p) => p.panel && !p.error), [state?.plugins]);

  // Select something sensible once the state arrives. A project that was just added may come a
  // moment after the "added" answer; keep it selected for a few seconds instead of jumping away.
  useEffect(() => {
    const fresh = justAdded.current && justAdded.current.id === selected && Date.now() - justAdded.current.at < 8000;
    if (state && !fresh && (!selected || !state.projects.some((p) => p.id === selected)) && state.projects.length)
      setSelected(sidebarOrder(state, false)[0]?.id ?? state.projects[0].id);
  }, [state, selected, setSelected]);

  // ---------- visibility & "seen" ----------
  useEffect(() => {
    const update = () => setVisible(!document.hidden && document.hasFocus());
    window.addEventListener('focus', update);
    window.addEventListener('blur', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.removeEventListener('focus', update);
      window.removeEventListener('blur', update);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);

  const current = tabs.find((t) => t.id === activeTab);
  useEffect(() => {
    if (visible && !adding && !(phone && phoneHome) && current?.unseen) api.seen(current.id).catch(() => {});
  }, [visible, adding, phone, phoneHome, current?.id, current?.unseen]);

  // ---------- notifications ----------
  const prev = useRef<Map<string, TabView>>(new Map());
  const viewing = useRef<{ tab: string | null; visible: boolean }>({ tab: null, visible });
  viewing.current = { tab: adding || (phone && phoneHome) ? null : activeTab, visible };

  const openTab = useCallback(
    (tabId: string) => {
      const t = state?.tabs.find((x) => x.id === tabId);
      if (!t) return;
      selectProject(t.projectId);
      activate(t.projectId, t.id);
    },
    [state, selectProject, activate],
  );
  const openTabRef = useRef(openTab);
  openTabRef.current = openTab;

  // Desktop app: the tray opens a waiting tab (event), or the address carries ?tab=<id>.
  const tabParam = useRef(new URLSearchParams(location.search).get('tab'));
  useEffect(() => {
    if (!state || !tabParam.current) return;
    openTabRef.current(tabParam.current);
    tabParam.current = null;
    const q = new URLSearchParams(location.search);
    q.delete('tab');
    history.replaceState(history.state, '', location.pathname + (q.size ? '?' + q : '') + location.hash);
  }, [state]);
  useEffect(() => {
    const onOpen = (e: Event) => openTabRef.current((e as CustomEvent<string>).detail);
    // Folders dropped on the window (not into a chat) can become projects.
    const onDrop = async (e: Event) => {
      const { paths } = (e as CustomEvent<{ paths: string[] }>).detail;
      for (const p of paths) {
        const r = await api.uploadPath(p, false).catch(() => null);
        if (!r?.dir || stateRef.current?.projects.some((x) => x.path === r.path)) continue;
        if (!confirm(`Ordner „${r.name}“ als Projekt hinzufügen?`)) continue;
        await api
          .addProject(r.path)
          .then((x) => selectProject(x.id))
          .catch((err) => setToast({ text: 'Projekt nicht hinzugefügt', sub: (err as Error).message }));
      }
    };
    window.addEventListener('otter:open-tab', onOpen);
    window.addEventListener('otter:drop-paths', onDrop);
    return () => {
      window.removeEventListener('otter:open-tab', onOpen);
      window.removeEventListener('otter:drop-paths', onDrop);
    };
  }, [selectProject]);

  useEffect(() => {
    if (!state) return;
    const before = prev.current;
    const next = new Map(state.tabs.map((t) => [t.id, t]));
    prev.current = next;
    if (!before.size) return;
    for (const t of state.tabs) {
      const old = before.get(t.id);
      if (!old || old.status === t.status) continue;
      const looking = viewing.current.visible && viewing.current.tab === t.id;
      if (looking) continue;
      const p = state.projects.find((x) => x.id === t.projectId);
      const name = p ? fullName(p) : 'Claude';
      const waiting = t.status === 'waiting';
      const finished = t.status === 'done' && old.status === 'working';
      if (!waiting && !finished) continue;
      const title = waiting ? `${name} wartet auf dich` : `${name} ist fertig`;
      const body = waiting ? (t.question ?? 'Claude braucht eine Antwort') : (t.lastMessage ?? t.title);
      // In the window: a short note with a way there. Outside it: a Windows notification.
      if (viewing.current.visible)
        setToast({ text: title, sub: body ?? undefined, action: { label: waiting ? 'Antworten' : 'Ansehen', run: () => openTabRef.current(t.id) } });
      else if (permission === 'granted') notify(title, body, t.id, openTabRef);
    }
  }, [state, permission]);

  // Where the other Otterdecks are: the service worker keeps them for its offline page, and the note
  // about a lost connection offers one that answers.
  const others = state ? (state.machines ?? []).filter((m) => !m.self && !!m.url) : [];
  const fallback = others.find((m) => m.online) ?? null;
  const othersKey = JSON.stringify(others.map((m) => [m.name, m.url]));
  useEffect(() => {
    if (!othersKey || !('serviceWorker' in navigator)) return;
    const links = { self: location.origin, others: (JSON.parse(othersKey) as string[][]).map(([name, url]) => ({ name, url })) };
    navigator.serviceWorker.ready.then((reg) => reg.active?.postMessage({ type: 'links', links })).catch(() => {});
  }, [othersKey]);

  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
      const onMsg = (e: MessageEvent) => e.data?.type === 'open-tab' && e.data.tab && openTabRef.current(e.data.tab);
      navigator.serviceWorker.addEventListener('message', onMsg);
      return () => navigator.serviceWorker.removeEventListener('message', onMsg);
    }
  }, []);

  // ---------- window title ----------
  useEffect(() => {
    const n = state?.tabs.filter((t) => t.status === 'waiting').length ?? 0;
    document.title = n ? `(${n}) Otterdeck` : 'Otterdeck';
  }, [state]);

  // ---------- shortcuts ----------
  const stateRef = useRef<AppState | null>(null);
  stateRef.current = state;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const action = shortcutFor(e);
      const s = stateRef.current;
      if (!action || !s) return;
      e.preventDefault();
      const order = sidebarOrder(s, true);
      const pid = selected;
      const ptabs = s.tabs.filter((t) => t.projectId === pid);
      switch (action.type) {
        case 'next-attention': {
          const rank = (t: TabView) => (t.status === 'waiting' ? 0 : t.status === 'done' && t.unseen ? 1 : 9);
          const list = s.tabs.filter((t) => rank(t) < 9).sort((a, b) => rank(a) - rank(b) || a.changedAt - b.changedAt);
          const next = list.find((t) => t.id !== activeTab) ?? list[0];
          if (next) openTab(next.id);
          break;
        }
        case 'project': {
          const i = order.findIndex((p) => p.id === pid);
          const next = order[(i + action.delta + order.length) % order.length];
          if (next) selectProject(next.id);
          break;
        }
        case 'new-claude':
        case 'new-shell':
          if (pid)
            api.newTab(pid, action.type === 'new-claude' ? 'claude' : 'shell').then(({ id }) => {
              setAdding(false);
              activate(pid, id);
            });
          break;
        case 'toggle-view':
          window.dispatchEvent(new Event('otter:toggle-view'));
          break;
        case 'palette':
          setPalette((o) => !o);
          break;
        case 'tab-index':
          if (pid && ptabs[action.index]) activate(pid, ptabs[action.index].id);
          break;
        case 'tab': {
          if (!pid || !ptabs.length) break;
          const i = ptabs.findIndex((t) => t.id === activeTab);
          const next = ptabs[(i + action.delta + ptabs.length) % ptabs.length];
          activate(pid, next.id);
          break;
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [selected, activeTab, openTab, selectProject, activate]);

  /** What the palette offers to do, in the order it lists them. */
  function paletteActions(): Command[] {
    const pid = project?.id;
    const list: Command[] = [];
    if (pid) {
      list.push(
        {
          id: 'a:claude',
          group: 'Aktionen',
          title: `Neuer Chat in ${fullName(project!)}`,
          keys: 'Strg ⇧ Enter',
          run: () => api.newTab(pid, 'claude').then(({ id }) => activate(pid, id)),
        },
        {
          id: 'a:shell',
          group: 'Aktionen',
          title: `Neue Shell in ${fullName(project!)}`,
          keys: 'Strg ⇧ ^',
          run: () => api.newTab(pid, 'shell').then(({ id }) => activate(pid, id)),
        },
        {
          id: 'a:view',
          group: 'Aktionen',
          title: 'Terminal oder Chat umschalten',
          keys: 'Strg ⇧ Leer',
          run: () => window.dispatchEvent(new Event('otter:toggle-view')),
        },
        { id: 'a:panel', group: 'Aktionen', title: 'Änderungen ein- oder ausblenden', run: () => window.dispatchEvent(new Event('otter:toggle-panel')) },
      );
    }
    if (state!.tabs.some((t) => t.status === 'waiting'))
      list.push({
        id: 'a:next',
        group: 'Aktionen',
        title: 'Zur Sitzung, die auf dich wartet',
        keys: 'Strg ⇧ J',
        run: () => {
          const t = state!.tabs.filter((x) => x.status === 'waiting').sort((a, b) => a.changedAt - b.changedAt)[0];
          if (t) openTab(t.id);
        },
      });
    list.push(
      { id: 'a:chats', group: 'Aktionen', title: 'Alle Chats durchsuchen', run: () => setView('chats') },
      { id: 'a:schedules', group: 'Aktionen', title: 'Geplante Läufe', run: () => setView('schedules') },
      { id: 'a:apps', group: 'Aktionen', title: 'Apps im Tailnet', run: () => setView('apps') },
      { id: 'a:board', group: 'Aktionen', title: 'Tafel: alle Sitzungen', run: () => setView('board') },
      { id: 'a:add', group: 'Aktionen', title: 'Projekt hinzufügen', run: () => setView('add') },
      { id: 'a:settings', group: 'Aktionen', title: 'Einstellungen', run: () => setView('settings') },
      ...(state!.plugins ?? []).map((p) => ({ id: `plugin:${p.id}`, group: 'Aktionen' as const, title: p.name, run: () => setView(`plugin:${p.id}`) })),
    );
    if (state!.update.available) list.push({ id: 'a:restart', group: 'Aktionen', title: 'Otterdeck neu starten (neue Version)', run: () => api.restart() });
    return list;
  }

  if (!state)
    return (
      <div className="boot">
        <img src="/icon.svg" alt="" />
        {!connected && <p>Otterdeck startet …</p>}
        {phone && <Connecting connected={connected} phone />}
      </div>
    );

  // Phone: start screen, chats and settings carry the tab bar; inside a project the chat box takes the edge.
  const onHome = phone && view === 'project' && (phoneHome || !project);
  const section: PhoneSection | null =
    view === 'chats' ? 'chats' : view === 'apps' ? 'apps' : view === 'settings' ? 'settings' : view === 'add' || onHome ? 'home' : null;
  const goSection = (s: PhoneSection) => {
    if (s === 'home') {
      setView('project');
      setPhoneHome(true);
    } else setView(s);
  };

  return (
    <EditsOpen.Provider value={state.editsOpen !== false}>
      <div className={`app${navOpen ? ' nav-open' : ''}${phone ? ' phone' : ''}${phone && section ? ' with-tabbar' : ''}`}>
        {!phone && (
          <button className="icon-btn menu-btn nav-toggle" onClick={() => setNavOpen(!navOpen)} aria-label="Projekte">
            <Menu size={18} />
          </button>
        )}
        {navOpen && !phone && <div className="nav-scrim" onClick={() => setNavOpen(false)} />}
        {!phone && (
          <Sidebar
            state={state}
            selectedId={project?.id ?? null}
            onSelect={selectProject}
            view={!project && view === 'project' ? 'add' : view}
            onAdd={() => setView('add')}
            onChats={() => setView('chats')}
            onApps={() => setView('apps')}
            onBoard={() => setView('board')}
            onSchedules={() => setView('schedules')}
            onSettings={() => setView('settings')}
            onPlugin={(id) => setView(`plugin:${id}`)}
            dragging={dragging}
            onDropChat={dropChat}
            notifyPermission={permission}
            onEnableNotifications={() => Notification.requestPermission().then(setPermission)}
            onPalette={() => setPalette(true)}
            onOpenTab={(pid, tid) => {
              selectProject(pid);
              if (tid) setTimeout(() => activate(pid, tid), 400);
            }}
            onJump={(status) => {
              // The oldest one first, and a different one than you're looking at when there are several.
              const list = state.tabs.filter((t) => t.status === status && (status !== 'done' || t.unseen)).sort((a, b) => a.changedAt - b.changedAt);
              const next = list.find((t) => t.id !== activeTab) ?? list[0];
              if (next) openTab(next.id);
            }}
          />
        )}
        {state.setup ? (
          <SetupPage state={state} />
        ) : onHome ? (
          <MobileHome
            state={state}
            onOpenTab={openTab}
            onOpenProject={selectProject}
            onOpenHandoff={(pid, tid) => {
              selectProject(pid);
              if (tid) setTimeout(() => activate(pid, tid), 400);
            }}
            onAdd={() => setView('add')}
            onSearch={() => setPalette(true)}
            onSettings={() => setView('settings')}
            notifyPermission={permission}
            onEnableNotifications={() => Notification.requestPermission().then(setPermission)}
          />
        ) : view === 'settings' ? (
          <SettingsPage state={state} />
        ) : view === 'board' ? (
          <BoardPage state={state} onOpenTab={openTab} />
        ) : view === 'apps' ? (
          <AppsPage state={state} phone={phone} onOpenProject={selectProject} onToast={showPluginToast} />
        ) : view.startsWith('plugin:') && (state.plugins ?? []).some((p) => `plugin:${p.id}` === view) ? (
          <PluginPage plugin={(state.plugins ?? []).find((p) => `plugin:${p.id}` === view)!} onOpenTab={openPluginTab} onToast={showPluginToast} />
        ) : view === 'schedules' ? (
          <SchedulesPage state={state} onOpenTab={openTab} />
        ) : view === 'chats' ? (
          <ChatsPage
            projects={state.projects}
            accounts={state.accounts}
            reload={chatsReload}
            onDragState={setDragging}
            onOpen={(chat) =>
              chat.projectId
                ? openChat(chat, chat.projectId)
                : setToast({
                    text: phone
                      ? 'Dieser Chat gehört noch zu keinem Projekt. Ordne ihn am Computer einem Projekt zu.'
                      : 'Dieser Chat gehört noch zu keinem Projekt. Zieh ihn auf eins in der Seitenleiste.',
                  })
            }
          />
        ) : adding || !project ? (
          <AddProject
            sep={state.sep}
            home={state.home}
            onClose={phone ? () => goSection('home') : project ? () => setAdding(false) : undefined}
            onAdded={(id) => {
              justAdded.current = { id, at: Date.now() };
              setAdding(false);
              setSelected(id);
              enterPane();
            }}
          />
        ) : (
          <ProjectPane
            key={project.id}
            project={project}
            tabs={tabs}
            accounts={state.accounts}
            usage={state.usage ?? []}
            remote={state.remote}
            isRemote={!!state.isRemote}
            machines={state.machines ?? []}
            serverMode={state.serverMode}
            agy={state.agy}
            plugins={panelPlugins}
            panelFocus={panelFocus}
            onOpenPluginTab={openPluginTab}
            activeTab={activeTab}
            onActivate={(id) => activate(project.id, id)}
            onHome={goHome}
          />
        )}
        {phone && section && !state.setup && <TabBar section={section} waiting={state.tabs.filter((t) => t.status === 'waiting').length} onGo={goSection} />}
        {palette && (
          <CommandPalette
            state={state}
            actions={paletteActions()}
            onOpenProject={selectProject}
            onOpenTab={openTab}
            onOpenChat={(chat) =>
              chat.projectId
                ? openChat(chat, chat.projectId)
                : (setView('chats'), setToast({ text: 'Zieh den Chat auf ein Projekt, um ihn dort fortzusetzen.' }))
            }
            onOpenPluginResult={(plugin, item) => {
              if (item.projectId) {
                selectProject(item.projectId);
                setPanelFocus({ pluginId: plugin.id, value: item.focus ?? item.id, nonce: Date.now() });
              } else if (item.url) window.open(item.url, '_blank', 'noopener');
            }}
            onClose={() => setPalette(false)}
          />
        )}
        {toast && (
          // Top right (phone: top), away from the chat box, so it never covers what you type.
          <div className="toast" role="status" onMouseEnter={() => setToastHold(true)} onMouseLeave={() => setToastHold(false)}>
            <span className="toast-text">
              <span className="toast-title">{toast.text}</span>
              {toast.sub && <span className="toast-sub">{toast.sub}</span>}
            </span>
            {toast.action && (
              <button
                className="btn small primary"
                onClick={() => {
                  toast.action!.run();
                  setToast(null);
                }}
              >
                {toast.action.label}
              </button>
            )}
            <button className="toast-close" onClick={() => setToast(null)} aria-label="Schließen">
              <X size={14} />
            </button>
          </div>
        )}
        <Connecting connected={connected} phone={phone} serverMode={state.serverMode} otherUrl={fallback?.url ?? null} otherName={fallback?.name ?? null} />
      </div>
    </EditsOpen.Provider>
  );
}

async function notify(title: string, body: string, tab: string, open: { current: (id: string) => void }) {
  const options: NotificationOptions = { body, icon: '/icon-192.png', tag: tab, data: { tab } };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) return reg.showNotification(title, options);
  } catch {}
  const n = new Notification(title, options);
  n.onclick = () => {
    window.focus();
    open.current(tab);
    n.close();
  };
}
