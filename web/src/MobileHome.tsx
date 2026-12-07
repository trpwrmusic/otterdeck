import { ArrowUpCircle, ArrowUpRight, BellRing, ChevronDown, Laptop, MessageCircle, Plus, RefreshCw, Search, Server } from 'lucide-react';
import type { AppState, ProjectView, TabView } from '../../shared/types';
import { api, attentionOf, timeAgo, usePersisted } from './api';
import { ProjectAvatar, StatusMark } from './bits';
import { MachineCard } from './ServerParts';
import { groupProjects, statusLine, type Entry } from './Sidebar';

interface Props {
  state: AppState;
  onOpenTab: (tabId: string) => void;
  onOpenProject: (projectId: string) => void;
  /** A tab brought back from the server (or none yet). */
  onOpenHandoff: (projectId: string, tabId: string | null) => void;
  onAdd: () => void;
  onSearch: () => void;
  onSettings: () => void;
  notifyPermission: NotificationPermission | 'unsupported';
  onEnableNotifications: () => void;
}

const isAgent = (t: TabView) => t.kind === 'claude' || t.kind === 'agy';

/** "1 Sitzung wartet auf dich, 2 arbeiten." — the numbers as a sentence, not as tiles. */
function summary(waiting: number, working: number, done: number, any: boolean) {
  const parts: string[] = [];
  if (waiting) parts.push(waiting === 1 ? '1 Sitzung wartet auf dich' : `${waiting} Sitzungen warten auf dich`);
  if (done) parts.push(parts.length ? `${done} ${done === 1 ? 'ist' : 'sind'} fertig` : done === 1 ? '1 Sitzung ist fertig' : `${done} Sitzungen sind fertig`);
  if (working) parts.push(parts.length ? `${working} ${working === 1 ? 'arbeitet' : 'arbeiten'}` : working === 1 ? '1 Sitzung arbeitet' : `${working} Sitzungen arbeiten`);
  if (!parts.length) return any ? 'Keine Sitzung braucht dich.' : 'Keine Sitzung offen.';
  const last = parts.pop()!;
  return (parts.length ? `${parts.join(', ')} und ${last}` : last) + '.';
}

/**
 * Phone start screen, task first: what needs you on top as cards (waiting, finished, working),
 * then the projects. Replaces the sidebar on the phone.
 */
export function MobileHome(props: Props) {
  const { state, onOpenTab, onOpenProject, onAdd, onSearch } = props;
  const [showOlder, setShowOlder] = usePersisted('otter.showOlder', false);
  const agents = state.tabs.filter(isAgent);
  const byNew = (a: TabView, b: TabView) => b.changedAt - a.changedAt;
  const waiting = agents.filter((t) => t.status === 'waiting').sort((a, b) => a.changedAt - b.changedAt);
  const done = agents.filter((t) => t.status === 'done' && t.unseen).sort(byNew);
  const working = agents.filter((t) => t.status === 'working').sort(byNew);
  const tasks = [...waiting, ...done, ...working];
  const projectOf = (id: string) => state.projects.find((p) => p.id === id);
  const freeProject = state.projects.find((p) => p.free) ?? null;
  const sections = groupProjects(state, 'recent');
  const flat = (list: Entry[]) => list.flatMap((e) => (e.kind === 'project' ? [e.p] : e.projects));
  const main = [...flat(sections.pinned), ...flat(sections.active), ...flat(sections.recent), ...flat(sections.week)];
  const older = flat(sections.older);
  const others = (state.machines ?? []).filter((m) => !m.self && !!m.url);

  const taskCard = (t: TabView) => {
    const p = projectOf(t.projectId);
    if (!p) return null;
    const attention = attentionOf([t]);
    const permission = t.status === 'waiting' && t.prompt?.kind === 'permission' ? t.prompt : null;
    // By label, not position: in the folder-trust question option 1 is "No, exit".
    const yes = permission?.options.find((o) => /^yes\b/i.test(o.label))?.n;
    const no = permission?.options.find((o) => /^no\b/i.test(o.label))?.n;
    const text =
      t.status === 'waiting' ? t.question || 'Claude braucht eine Antwort' : t.status === 'working' ? t.activity || t.lastPrompt || 'Arbeitet …' : t.lastMessage || 'Fertig';
    return (
      <div key={t.id} className={`m-task ${attention ?? ''}`} role="button" tabIndex={0} onClick={() => onOpenTab(t.id)}>
        <div className="m-task-head">
          <ProjectAvatar project={p} size={40} />
          <div className="m-task-who">
            <span className="m-task-project">{p.group ? `${p.group} · ${p.displayName}` : p.displayName}</span>
            <span className="m-task-session">{t.title}</span>
          </div>
          <span className="m-task-state">
            <StatusMark attention={attention} size={14} />
            <span>{t.status === 'waiting' ? 'wartet' : t.status === 'working' ? 'arbeitet' : 'fertig'}</span>
          </span>
        </div>
        <p className="m-task-text">{text}</p>
        {t.status === 'waiting' && (
          <div className="m-task-actions" onClick={(e) => e.stopPropagation()}>
            {yes !== undefined ? (
              <>
                <button className="m-pill primary" onClick={() => api.choose(t.id, yes)}>
                  Erlauben
                </button>
                {no !== undefined && (
                  <button className="m-pill" onClick={() => api.choose(t.id, no)}>
                    Ablehnen
                  </button>
                )}
              </>
            ) : (
              <button className="m-pill primary" onClick={() => onOpenTab(t.id)}>
                Antworten
              </button>
            )}
            <span className="m-task-time">{timeAgo(t.changedAt)}</span>
          </div>
        )}
      </div>
    );
  };

  const inCards = new Set(tasks.map((t) => t.projectId));
  const projectRow = (p: ProjectView) => {
    const tabs = state.tabs.filter((t) => t.projectId === p.id);
    const attention = attentionOf(tabs);
    // What a card above already says is not repeated here: the row shows the branch then.
    const line = statusLine(p, inCards.has(p.id) ? [] : tabs);
    return (
      <button key={p.id} className={`m-row${p.exists ? '' : ' missing'}`} onClick={() => onOpenProject(p.id)}>
        <ProjectAvatar project={p} size={40} />
        <span className="m-row-text">
          <span className="m-row-name">
            {p.group && <span className="m-row-group">{p.group}</span>}
            {p.displayName}
          </span>
          {line && <span className={`m-row-line ${line.tone}`}>{line.text}</span>}
        </span>
        <span className="m-row-mark">
          {attention ? <StatusMark attention={attention} /> : tabs.length > 0 && <span className="m-row-open">{tabs.length} offen</span>}
        </span>
      </button>
    );
  };

  return (
    <main className="m-home">
      <div className="m-home-scroll">
        <header className="m-home-head">
          <div className="m-home-title">
            <h1>Otterdeck</h1>
            <p>{summary(waiting.length, working.length, done.length, agents.length > 0)}</p>
          </div>
          <button className="m-icon" onClick={onSearch} aria-label="Suchen">
            <Search size={20} />
          </button>
          <button className="m-icon" onClick={onAdd} aria-label="Projekt hinzufügen">
            <Plus size={22} />
          </button>
        </header>

        {state.update.available && (
          <button className="m-note" onClick={() => api.restart(undefined, !!state.update.pending)}>
            <RefreshCw size={18} className={state.update.pending ? 'spinning' : ''} />
            <span>
              <b>{state.update.pending ? 'Neustart vorgemerkt' : 'Neue Version'}</b>
              <span>{state.update.pending ? 'Tippen startet jetzt neu, laufende Chats machen danach weiter' : 'Neu starten, Gespräche bleiben'}</span>
            </span>
          </button>
        )}
        {state.release && !state.update.available && (
          <button className="m-note" onClick={props.onSettings}>
            <ArrowUpCircle size={18} />
            <span>
              <b>{state.release.ready ? `Version ${state.release.ready} bereit` : `Version ${state.release.latest} ist da`}</b>
              <span>{state.release.ready ? 'Startet, sobald kein Claude arbeitet' : 'In den Einstellungen aktualisieren'}</span>
            </span>
          </button>
        )}

        {tasks.length > 0 && <section className="m-tasks">{tasks.map(taskCard)}</section>}

        <MachineCard state={state} onOpened={props.onOpenHandoff} all />

        <section className="m-projects">
          <h2>Projekte</h2>
          {state.projects.filter((p) => !p.free).length === 0 && (
            <button className="m-row m-empty" onClick={onAdd}>
              <span className="m-tile">
                <Plus size={20} />
              </span>
              <span className="m-row-text">
                <span className="m-row-name">Erstes Projekt hinzufügen</span>
                <span className="m-row-line quiet">Ein Ordner auf diesem Computer oder ein Repository</span>
              </span>
            </button>
          )}
          {main.map(projectRow)}
          <button
            className="m-row"
            onClick={() => (freeProject ? onOpenProject(freeProject.id) : api.freeChats().then(({ id }) => onOpenProject(id)))}
          >
            <span className="m-tile">
              <MessageCircle size={19} />
            </span>
            <span className="m-row-text">
              <span className="m-row-name">Freie Chats</span>
              <span className="m-row-line quiet">Ohne Projekt, im Benutzerordner</span>
            </span>
            <span className="m-row-mark">{freeProject && <StatusMark attention={attentionOf(state.tabs.filter((t) => t.projectId === freeProject.id))} />}</span>
          </button>
          {older.length > 0 && (
            <>
              <button className="m-more-toggle" onClick={() => setShowOlder(!showOlder)} aria-expanded={showOlder}>
                {showOlder ? 'Ältere ausblenden' : older.length === 1 ? '1 älteres Projekt' : `${older.length} ältere Projekte`}
                <ChevronDown size={16} className={showOlder ? 'rot' : ''} />
              </button>
              {showOlder && older.map(projectRow)}
            </>
          )}
          {others.map((m) => (
            <a key={m.id} className="m-row" href={m.online === false ? undefined : m.url!}>
              <span className="m-tile">{m.kind === 'server' ? <Server size={19} /> : <Laptop size={19} />}</span>
              <span className="m-row-text">
                <span className="m-row-name">Zu {m.name}</span>
                <span className="m-row-line quiet">{m.online === false ? 'gerade nicht erreichbar' : m.url!.replace(/^https?:\/\//, '')}</span>
              </span>
              <span className="m-row-mark">
                <ArrowUpRight size={16} />
              </span>
            </a>
          ))}
        </section>

        {props.notifyPermission === 'default' && state.projects.length > 0 && (
          <button className="m-note" onClick={props.onEnableNotifications}>
            <BellRing size={18} />
            <span>
              <b>Benachrichtigungen einschalten</b>
              <span>Meldet sich, wenn Claude auf dich wartet oder fertig ist</span>
            </span>
          </button>
        )}
      </div>
    </main>
  );
}
