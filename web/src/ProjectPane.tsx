import { useEffect, useRef, useState } from 'react';
import { ArrowRightLeft, CloudUpload, MessageSquare, MoreHorizontal, Orbit, RotateCcw, FileCode2, FileDiff as FileDiffIcon, GitBranch, PanelRight, Plus, Sparkles, SquareTerminal, X } from 'lucide-react';
import type { AccountView, MachineView, RemoteView, UsageView, CompareMode, Conversation, PluginView, ProjectView, TabView } from '../../shared/types';
import { api, timeAgo, usePersisted } from './api';
import { ContextMenu, Dropdown, Kbd, ProjectAvatar, StatusMark, type MenuItem } from './bits';
import { CardMore, chatMenuItems } from './chatActions';
import { ChangesPanel, type PanelFocus } from './ChangesPanel';
import { UsageCard } from './UsageCard';
import { RemoteCard } from './RemoteCard';
import { HandoffDialog, MachinesCard, handoffTargets } from './ServerParts';
import { NewChatButton, ProviderDialog } from './ModelPicker';
import { COMMENTS_LEAD, DiffView, FileView, formatComments, type ReviewComment } from './DiffView';
import { TerminalView } from './TerminalView';
import { ChatView } from './chat/ChatView';
import { Glide } from './Glide';
import { PHONE_QUERY, usePhone } from './mobile';
import { PhoneLayer, PhoneSessionHead } from './MobileSession';

/** Diff and file tabs live only in this window, next to the terminal tabs. */
interface ViewTab {
  id: string; // "view:diff:<path>" | "view:file:<path>"
  kind: 'diff' | 'file';
  path: string;
}

interface Props {
  project: ProjectView;
  tabs: TabView[];
  accounts: AccountView[];
  usage: UsageView[];
  remote?: RemoteView;
  isRemote?: boolean;
  /** All Otterdecks in the tailnet (this one first). */
  machines?: MachineView[];
  serverMode?: boolean;
  /** Antigravity CLI installed. */
  agy?: boolean;
  /** Plugins with a tab in the side panel. */
  plugins?: PluginView[];
  /** A plugin's search result to show in its side-panel tab. */
  panelFocus?: PanelFocus | null;
  onOpenPluginTab?: (projectId: string, tabId: string | null) => void;
  activeTab: string | null; // null = start page
  onActivate: (tabId: string | null) => void;
  /** Phone: back to the start screen. */
  onHome?: () => void;
}

function tabAttention(t: TabView) {
  if (t.status === 'waiting') return 'waiting' as const;
  if (t.status === 'working') return 'working' as const;
  if (t.status === 'done' && t.unseen) return 'done' as const;
  return null;
}

const RUNNING = new Set(['starting', 'ready', 'working', 'waiting', 'done']);
const fileName = (p: string) => p.split('/').pop() ?? p;

export function ProjectPane({ project, tabs, accounts, usage, remote, isRemote, machines = [], serverMode, agy, plugins, panelFocus, onOpenPluginTab, activeTab, onActivate, onHome }: Props) {
  const [handoffTab, setHandoffTab] = useState<string | null>(null);
  const targets = handoffTargets(machines);
  const phone = usePhone();
  /** Phone: the changes panel as a full-screen layer instead of the side column. */
  const [phoneChanges, setPhoneChanges] = useState(false);
  // A plugin's search result shows up in the side panel, so the panel has to be open.
  useEffect(() => {
    if (panelFocus) {
      setPanelOpen(true);
      if (window.matchMedia(PHONE_QUERY).matches) setPhoneChanges(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panelFocus]);
  const [views, setViews] = usePersisted<ViewTab[]>(`otter.views.${project.id}`, []);
  const [comments, setComments] = usePersisted<ReviewComment[]>(`otter.comments.${project.id}`, []);
  const [panelOpen, setPanelOpen] = usePersisted('otter.panel', true);
  const [mode, setMode] = usePersisted<CompareMode>(`otter.mode.${project.id}`, 'head');
  const [sending, setSending] = useState(false);
  const lastClaude = useRef<string | null>(null);
  /** Per Claude tab: terminal or chat. */
  const [tabViews, setTabViews] = usePersisted<Record<string, 'chat' | 'terminal'>>('otter.tabViews', {});
  const [defaultView] = usePersisted<'chat' | 'terminal'>('otter.defaultView', 'chat');

  const currentView = views.find((v) => v.id === activeTab) ?? null;
  const current = currentView ? null : tabs.find((t) => t.id === activeTab) ?? (activeTab?.startsWith('view:') ? tabs[0] ?? null : null);
  if (current && (current.kind === 'claude' || current.kind === 'agy')) lastClaude.current = current.id;
  const viewOf = (t: TabView) => ((t.kind === 'claude' || t.kind === 'agy') ? tabViews[t.id] ?? defaultView : 'terminal');
  const setViewOf = (id: string, v: 'chat' | 'terminal') => setTabViews((m) => ({ ...m, [id]: v }));
  const currentMode = current ? viewOf(current) : 'terminal';

  // The palette can show or hide the changes panel.
  useEffect(() => {
    const t = () => setPanelOpen((o) => !o);
    window.addEventListener('otter:toggle-panel', t);
    return () => window.removeEventListener('otter:toggle-panel', t);
  }, [setPanelOpen]);

  // Ctrl+Shift+Space (see shortcuts.ts) flips the Claude tab in front.
  useEffect(() => {
    const flip = () => current && (current.kind === 'claude' || current.kind === 'agy') && setViewOf(current.id, viewOf(current) === 'chat' ? 'terminal' : 'chat');
    window.addEventListener('otter:toggle-view', flip);
    return () => window.removeEventListener('otter:toggle-view', flip);
  });
  const [accountMenu, setAccountMenu] = useState<{ x: number; y: number } | null>(null);
  /** "⋯" at the top right of a chat, and the tab whose chat goes on with another provider. */
  const [moreMenu, setMoreMenu] = useState<DOMRect | null>(null);
  const [continueFor, setContinueFor] = useState<string | null>(null);
  const multi = accounts.length > 1;
  const accountOf = (dir: string | null | undefined) => accounts.find((a) => a.dir.toLowerCase() === (dir ?? '').toLowerCase());
  const projectDefault = accountOf(project.account) ?? accounts.find((a) => a.isDefault);
  // The header shows the account of the chat you're looking at, else the one new chats get.
  const shownAccount = multi ? (current?.kind === 'claude' ? accountOf(current.account) : null) ?? projectDefault : null;

  const open = async (kind: 'claude' | 'agy' | 'shell', resume?: string, account?: string, model?: string | null, effort?: string | null) => {
    const { id } = await api.newTab(project.id, kind, resume, undefined, account, model, effort);
    onActivate(id);
  };

  const close = async (t: TabView) => {
    const all = [...tabs.map((x) => x.id), ...views.map((v) => v.id)];
    const i = all.indexOf(t.id);
    if (t.id === activeTab) onActivate(all[i + 1] ?? all[i - 1] ?? null);
    await api.closeTab(t.id);
  };

  const openView = (kind: 'diff' | 'file', path: string) => {
    const id = `view:${kind}:${path}`;
    if (!views.some((v) => v.id === id)) setViews((vs) => [...vs, { id, kind, path }]);
    onActivate(id);
  };

  const closeView = (v: ViewTab) => {
    const all = [...tabs.map((x) => x.id), ...views.map((x) => x.id)];
    const i = all.indexOf(v.id);
    if (v.id === activeTab) onActivate(all[i + 1] ?? all[i - 1] ?? null);
    setViews((vs) => vs.filter((x) => x.id !== v.id));
  };

  // A remembered view tab that is gone falls back to the start page.
  useEffect(() => {
    if (activeTab?.startsWith('view:') && !currentView && !tabs.length) onActivate(null);
  }, [activeTab, currentView, tabs.length, onActivate]);

  /** Sends all comments as one message: into the Claude tab you used last, or a new one. */
  const sendComments = async () => {
    if (!comments.length) return;
    setSending(true);
    const text = formatComments(comments);
    try {
      const claudeTabs = tabs.filter((t) => t.kind === 'claude' && RUNNING.has(t.status));
      const target = claudeTabs.find((t) => t.id === lastClaude.current) ?? claudeTabs[0];
      if (target) {
        await api.sendToTab(target.id, text, COMMENTS_LEAD);
        onActivate(target.id);
      } else {
        // A new tab gets everything as its first message (typed, not pasted).
        const { id } = await api.newTab(project.id, 'claude', undefined, `${COMMENTS_LEAD}\n\n${text}`);
        onActivate(id);
      }
      setComments([]);
    } finally {
      setSending(false);
    }
  };

  const hasTabs = tabs.length + views.length > 0;

  const continueDialog = continueFor && (
    <ProviderDialog
      agy={!!agy}
      accounts={accounts}
      title="Chat fortsetzen mit …"
      note="Der bisherige Chat geht als Datei mit. Der neue Anbieter liest ihn und macht an derselben Stelle weiter; der alte Tab bleibt offen."
      current={null}
      onClose={() => setContinueFor(null)}
      onPick={(c) => {
        const from = continueFor;
        setContinueFor(null);
        api
          .continueWith(from, c)
          .then(({ id }) => setTimeout(() => onActivate(id), 300))
          .catch((err) => window.dispatchEvent(new CustomEvent('otter:toast', { detail: err.message })));
      }}
    />
  );

  const changesPanel = (onOpened?: () => void) => (
    <ChangesPanel
      project={project}
      mode={mode}
      onMode={setMode}
      onOpenDiff={(p) => (onOpened?.(), openView('diff', p))}
      onOpenFile={(p) => (onOpened?.(), openView('file', p))}
      activePath={currentView?.path ?? null}
      plugins={plugins}
      focus={panelFocus}
      onOpenTab={(projectId, tabId) => {
        onOpened?.();
        if (projectId === project.id && tabId) setTimeout(() => onActivate(tabId), 300);
        else onOpenPluginTab?.(projectId, tabId);
      }}
      footer={
        <>
          <UsageCard
            account={(current?.kind === 'claude' ? current.account : null) ?? tabs.find((t) => t.kind === 'claude')?.account ?? project.account}
            accounts={accounts}
            usage={usage}
            agy={current?.kind === 'agy'}
          />
          {remote && !serverMode && <RemoteCard remote={remote} isRemote={!!isRemote} />}
          {!isRemote && <MachinesCard machines={machines} projectId={project.id} onActivate={(id) => setTimeout(() => onActivate(id), 300)} />}
        </>
      }
    />
  );

  if (phone)
    return (
      <main className="pane m-pane">
        <PhoneSessionHead
          project={project}
          tabs={tabs}
          views={views}
          current={current}
          currentView={currentView}
          mode={currentMode}
          canHandoff={targets.length > 0}
          onBack={() => onHome?.()}
          onActivate={onActivate}
          onNewChat={() => open('claude')}
          onShell={() => open('shell')}
          onToggleView={() => current && setViewOf(current.id, currentMode === 'chat' ? 'terminal' : 'chat')}
          onChanges={() => setPhoneChanges(true)}
          onHandoff={(t) => setHandoffTab(t.id)}
          onContinue={(t) => setContinueFor(t.id)}
          onRestart={(t) => api.restartTab(t.id)}
          onClose={close}
          onCloseView={closeView}
          usage={
            <UsageCard
              account={(current?.kind === 'claude' ? current.account : null) ?? tabs.find((t) => t.kind === 'claude')?.account ?? project.account}
              accounts={accounts}
              usage={usage}
              agy={current?.kind === 'agy'}
            />
          }
        />
        <div className="sheet">
          <div className="pane-col">
            <div className="pane-body">
              {currentView ? (
                <div className="doc-card" key={currentView.id}>
                  {currentView.kind === 'diff' ? (
                    <DiffView
                      project={project}
                      path={currentView.path}
                      mode={mode}
                      comments={comments}
                      onAddComment={(c) => setComments((cs) => [...cs, c])}
                      onRemoveComment={(c) => setComments((cs) => cs.filter((x) => x !== c))}
                      onSend={sendComments}
                      sending={sending}
                    />
                  ) : (
                    <FileView project={project} path={currentView.path} />
                  )}
                </div>
              ) : current && currentMode === 'chat' ? (
                <div className="doc-card chat-pane" key={`chat-${current.id}`}>
                  <ChatView tab={current} remote={!!isRemote} onShowTerminal={() => setViewOf(current.id, 'terminal')} />
                </div>
              ) : current ? (
                <div className="term-card" key={current.id}>
                  <TerminalView tab={current} active />
                </div>
              ) : (
                <StartPage project={project} accounts={accounts} onOpen={open} agy={agy} />
              )}
            </div>
          </div>
        </div>
        {continueDialog}
        {handoffTab && <HandoffDialog tabId={handoffTab} machines={machines} onClose={() => setHandoffTab(null)} />}
        {phoneChanges && (
          <PhoneLayer title="Änderungen" onClose={() => setPhoneChanges(false)}>
            {changesPanel(() => setPhoneChanges(false))}
          </PhoneLayer>
        )}
      </main>
    );

  return (
    <main className="pane">
      <header className="pane-head">
        <div className="pane-title">
          {project.group && <span className="crumb">{project.group}</span>}
          <h1>{project.displayName}</h1>
          {project.branch && (
            <span className="pill">
              <GitBranch size={12} strokeWidth={2.4} /> {project.branch}
            </span>
          )}
          {shownAccount && (
            <span className="pill quiet" title={shownAccount.email ?? undefined}>
              {shownAccount.label}
            </span>
          )}
        </div>
        <div className="pane-actions">
          {current && (current.kind === 'claude' || current.kind === 'agy') && !currentView && (
            <div className="segmented view-switch" title="Strg+Umschalt+Leertaste">
              <Glide selector="button.on" watch={[currentMode, current.id]} />
              <button className={currentMode === 'terminal' ? 'on' : ''} onClick={() => setViewOf(current.id, 'terminal')}>
                Terminal
              </button>
              <button className={currentMode === 'chat' ? 'on' : ''} onClick={() => setViewOf(current.id, 'chat')}>
                Chat
              </button>
            </div>
          )}
          {current?.kind === 'claude' && !currentView && targets.length > 0 && (
            <button
              className="btn small"
              onClick={() => setHandoffTab(current.id)}
              title={`${targets.length === 1 ? `An ${targets[0].name}` : 'An einen anderen Rechner'} abgeben: Claude macht dort weiter, dieser Rechner darf aus`}
            >
              <CloudUpload size={15} /> {targets.length === 1 ? `Auf ${targets[0].name}` : 'Abgeben'}
            </button>
          )}
          <button className="btn small" onClick={() => open('shell')} title="Shell öffnen (Strg+Umschalt+^)">
            <SquareTerminal size={15} /> Shell
          </button>
          <NewChatButton agy={!!agy} accounts={accounts} onStart={(c) => open(c.provider, undefined, c.account ?? undefined, c.model, c.effort)} />
          {accountMenu && (
            <ContextMenu
              x={accountMenu.x}
              y={accountMenu.y}
              onClose={() => setAccountMenu(null)}
              items={accounts.map((a) => ({
                label: `Neuer Chat mit ${a.label}`,
                hint: a.email ?? undefined,
                checked: a.dir === projectDefault?.dir,
                onClick: () => open('claude', undefined, a.dir),
              }))}
            />
          )}
          {current && (current.kind === 'claude' || current.kind === 'agy') && !currentView && (
            <button
              className={`icon-btn more-btn${moreMenu ? ' on' : ''}`}
              data-dropdown-anchor
              title="Mehr"
              aria-label="Mehr"
              onClick={(e) => setMoreMenu(moreMenu ? null : e.currentTarget.getBoundingClientRect())}
            >
              <MoreHorizontal size={18} />
            </button>
          )}
          {moreMenu && current && (
            <Dropdown
              anchor={moreMenu}
              onClose={() => setMoreMenu(null)}
              items={[
                {
                  label: 'Mit anderem Anbieter fortsetzen',
                  hint: 'z. B. wenn das Limit erreicht ist',
                  icon: <ArrowRightLeft size={16} />,
                  onClick: () => setContinueFor(current.id),
                },
                {
                  label: currentMode === 'chat' ? 'Als Terminal ansehen' : 'Als Chat ansehen',
                  icon: currentMode === 'chat' ? <SquareTerminal size={16} /> : <MessageSquare size={16} />,
                  separatorBefore: true,
                  onClick: () => setViewOf(current.id, currentMode === 'chat' ? 'terminal' : 'chat'),
                },
                { label: 'Sitzung neu starten', icon: <RotateCcw size={16} />, onClick: () => api.restartTab(current.id) },
                { label: 'Tab schließen', icon: <X size={16} />, danger: true, separatorBefore: true, onClick: () => close(current) },
              ]}
            />
          )}
          {continueDialog}
          <button
            className={`icon-btn panel-toggle${panelOpen ? ' on' : ''}`}
            onClick={() => setPanelOpen(!panelOpen)}
            title={panelOpen ? 'Änderungen ausblenden' : 'Änderungen einblenden'}
          >
            <PanelRight size={18} />
          </button>
        </div>
      </header>

      {hasTabs && (
        <nav className="tabs">
          <Glide selector=".tab.active" watch={[activeTab, current?.id, currentView?.id, tabs.length, views.length, current?.title]} />
          {tabs.map((t) => (
            <div
              key={t.id}
              className={`tab${t.id === current?.id ? ' active' : ''}`}
              onClick={() => onActivate(t.id)}
              onAuxClick={(e) => e.button === 1 && close(t)}
              title={t.lastPrompt ?? t.title}
            >
              <span className="tab-icon">
                {tabAttention(t) ? (
                  <StatusMark attention={tabAttention(t)} size={12} />
                ) : t.kind === 'claude' ? (
                  <Sparkles size={13} />
                ) : t.kind === 'agy' ? (
                  <Orbit size={13} />
                ) : (
                  <SquareTerminal size={13} />
                )}
              </span>
              <span className="tab-title">{t.title}</span>
              <button
                className="tab-close"
                onClick={(e) => {
                  e.stopPropagation();
                  close(t);
                }}
                title="Schließen"
              >
                <X size={13} />
              </button>
            </div>
          ))}
          {views.map((v) => (
            <div
              key={v.id}
              className={`tab view${v.id === currentView?.id ? ' active' : ''}`}
              onClick={() => onActivate(v.id)}
              onAuxClick={(e) => e.button === 1 && closeView(v)}
              title={v.path}
            >
              <span className="tab-icon">{v.kind === 'diff' ? <FileDiffIcon size={13} /> : <FileCode2 size={13} />}</span>
              <span className="tab-title">{fileName(v.path)}</span>
              <button
                className="tab-close"
                onClick={(e) => {
                  e.stopPropagation();
                  closeView(v);
                }}
                title="Schließen"
              >
                <X size={13} />
              </button>
            </div>
          ))}
          <button className={`tab add${activeTab === null ? ' active' : ''}`} onClick={() => onActivate(null)} title="Neuer Tab">
            <Plus size={14} />
          </button>
        </nav>
      )}

      <div className="sheet">
        <div className="pane-col">

          <div className="pane-body">
            {currentView ? (
              <div className="doc-card" key={currentView.id}>
                {currentView.kind === 'diff' ? (
                  <DiffView
                    project={project}
                    path={currentView.path}
                    mode={mode}
                    comments={comments}
                    onAddComment={(c) => setComments((cs) => [...cs, c])}
                    onRemoveComment={(c) => setComments((cs) => cs.filter((x) => x !== c))}
                    onSend={sendComments}
                    sending={sending}
                  />
                ) : (
                  <FileView project={project} path={currentView.path} />
                )}
              </div>
            ) : current && currentMode === 'chat' ? (
              <div className="doc-card chat-pane" key={`chat-${current.id}`}>
                <ChatView tab={current} remote={!!isRemote} onShowTerminal={() => setViewOf(current.id, 'terminal')} />
              </div>
            ) : current ? (
              <div className="term-card" key={current.id}>
                <TerminalView tab={current} active />
              </div>
            ) : (
              <StartPage project={project} accounts={accounts} onOpen={open}  agy={agy} />
            )}
          </div>
        </div>

        {handoffTab && <HandoffDialog tabId={handoffTab} machines={machines} onClose={() => setHandoffTab(null)} />}
        {panelOpen && changesPanel()}
      </div>
    </main>
  );
}

function StartPage({
  project,
  accounts,
  onOpen,
  agy,
}: {
  project: ProjectView;
  accounts: AccountView[];
  onOpen: (kind: 'claude' | 'agy' | 'shell', resume?: string, account?: string, model?: string | null, effort?: string | null) => void;
  agy?: boolean;
}) {
  const label = (dir: string) => (accounts.length > 1 ? accounts.find((a) => a.dir.toLowerCase() === dir.toLowerCase())?.label : null);
  const [convs, setConvs] = useState<Conversation[] | null>(null);
  const [changed, setChanged] = useState(0);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  useEffect(() => {
    let live = true;
    api.conversations(project.id).then((c) => live && setConvs(c)).catch(() => live && setConvs([]));
    return () => {
      live = false;
    };
  }, [project.id, project.account, changed]);
  // A new project: no old list for a moment (archiving reloads in place, without a flicker).
  useEffect(() => setConvs(null), [project.id]);
  const menuFor = (c: Conversation, x: number, y: number) => setMenu({ x, y, items: chatMenuItems(c, false, () => setChanged((n) => n + 1)) });

  return (
    <div className="start">
      <div className="start-hero">
        <ProjectAvatar project={project} size={64} />
        <h2>{project.displayName}</h2>
        <div className="start-path">{project.path}</div>
        <div className="start-actions">
          <NewChatButton big agy={!!agy} accounts={accounts} disabled={!project.exists} onStart={(c) => onOpen(c.provider, undefined, c.account ?? undefined, c.model, c.effort)} />
          <button className="btn big" onClick={() => onOpen('shell')} disabled={!project.exists}>
            <SquareTerminal size={18} /> Shell
          </button>
        </div>
        <div className="start-hint">
          <Kbd>Strg</Kbd> <Kbd>Umschalt</Kbd> <Kbd>Enter</Kbd> startet Claude von überall
        </div>
      </div>

      {convs && convs.length > 0 && (
        <section className="start-recent">
          <h3>Weitermachen</h3>
          <div className="conv-grid">
            {convs.map((c) => (
              <div className="card-wrap" key={c.sessionId}>
                <button
                  className="conv"
                  onClick={() => (c.provider === 'agy' ? onOpen('agy', c.sessionId) : onOpen('claude', c.sessionId, c.account))}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    menuFor(c, e.clientX, e.clientY);
                  }}
                >
                  <span className="conv-title">{c.title}</span>
                  <span className="conv-meta">
                    {c.provider === 'agy' ? (
                      <span className="pill quiet tiny agy-pill">
                        <Orbit size={10} /> Antigravity
                      </span>
                    ) : (
                      label(c.account) && <span className="pill quiet tiny">{label(c.account)}</span>
                    )}
                    <span className="conv-time">{timeAgo(c.updatedAt)}</span>
                  </span>
                </button>
                <CardMore onMenu={(x, y) => menuFor(c, x, y)} />
              </div>
            ))}
          </div>
        </section>
      )}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  );
}
