import type { AppState, TabView } from '../../shared/types';
import { timeAgo } from './api';
import { ProjectAvatar, StatusMark } from './bits';
import { fullName } from './Sidebar';
import { RemoteSessionRow, otherMachines } from './ServerParts';
import './board.css';

type Column = { id: string; title: string; tabs: TabView[] };

/** Last movement of a conversation (older servers only know the status time). */
const activeAt = (t: TabView) => t.activeAt || t.changedAt;

/**
 * Board of all Claude and Antigravity sessions across projects. On top, as columns, only what
 * needs you or moves right now; below, the resting sessions as a compact grid.
 */
export function BoardPage({ state, onOpenTab }: { state: AppState; onOpenTab: (tabId: string) => void }) {
  const tabs = state.tabs.filter((t) => t.kind === 'claude' || t.kind === 'agy');
  const by = (pred: (t: TabView) => boolean) => tabs.filter(pred).sort((a, b) => activeAt(b) - activeAt(a));
  const waiting = by((t) => t.status === 'waiting').reverse();
  const columns: Column[] = [
    { id: 'waiting', title: 'Wartet auf dich', tabs: waiting },
    { id: 'working', title: 'Arbeitet', tabs: by((t) => t.status === 'working' || t.status === 'starting') },
    { id: 'done', title: 'Fertig', tabs: by((t) => t.status === 'done').sort((a, b) => Number(b.unseen) - Number(a.unseen)) },
  ].filter((c) => c.tabs.length > 0);
  const resting = by((t) => !['waiting', 'working', 'starting', 'done'].includes(t.status));
  const others = otherMachines(state).filter((m) => m.sessions.length > 0);

  return (
    <main className="pane board">
      <div className="board-scroll">
        <div className="board-inner">
          <header className="board-head">
            <h1>Tafel</h1>
            <p className="board-lead">
              {tabs.length === 1 ? '1 Sitzung' : `${tabs.length} Sitzungen`}
              {waiting.length > 0 && `, ${waiting.length} ${waiting.length === 1 ? 'wartet' : 'warten'} auf dich`}
            </p>
          </header>

          {columns.length > 0 ? (
            <div className="board-cols" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}>
              {columns.map((c) => (
                <section key={c.id} className={`board-col ${c.id}`}>
                  <h2>
                    {c.title} <span className="board-count">{c.tabs.length}</span>
                  </h2>
                  {c.tabs.map((t) => (
                    <Card key={t.id} tab={t} state={state} onOpen={() => onOpenTab(t.id)} />
                  ))}
                </section>
              ))}
            </div>
          ) : (
            tabs.length > 0 && <p className="board-calm">{others.length ? 'Auf diesem Rechner arbeitet oder wartet keine Sitzung.' : 'Keine Sitzung arbeitet oder wartet auf dich.'}</p>
          )}

          {resting.length > 0 && (
            <section className="board-rest">
              <h2>
                Bereit <span className="board-count">{resting.length}</span>
              </h2>
              <div className="board-grid">
                {resting.map((t) => (
                  <Resting key={t.id} tab={t} state={state} onOpen={() => onOpenTab(t.id)} />
                ))}
              </div>
            </section>
          )}

          {others.map((m) => (
            <section key={m.id} className="board-rest board-other">
              <h2>
                Auf {m.name} <span className="board-count">{m.sessions.length}</span>
                {m.online === false && <span className="board-off">nicht erreichbar</span>}
              </h2>
              <div className="board-grid">
                {m.sessions.map((s) => (
                  <RemoteSessionRow key={s.id} s={s} m={m} />
                ))}
              </div>
            </section>
          ))}

          {tabs.length === 0 && <p className="board-calm">Noch keine Sitzung offen. Starte Claude in einem Projekt, dann steht sie hier.</p>}
        </div>
      </div>
    </main>
  );
}

/** Something that needs you or moves: what it asks or does, with the project on top. */
function Card({ tab, state, onOpen }: { tab: TabView; state: AppState; onOpen: () => void }) {
  const project = state.projects.find((p) => p.id === tab.projectId);
  const text = tab.status === 'waiting' ? tab.question : tab.status === 'working' || tab.status === 'starting' ? tab.activity : (tab.lastMessage ?? tab.lastPrompt);
  const attention = tab.status === 'waiting' ? 'waiting' : tab.status === 'working' ? 'working' : tab.status === 'done' && tab.unseen ? 'done' : null;
  return (
    <button className={`board-card${tab.status === 'waiting' ? ' waiting' : ''}${tab.unseen ? ' unseen' : ''}`} onClick={onOpen}>
      <div className="board-card-top">
        {project && <ProjectAvatar project={project} size={20} />}
        <span className="board-project">{project ? fullName(project) : 'Projekt'}</span>
        {attention && <StatusMark attention={attention} size={12} />}
      </div>
      <div className="board-title">{tab.title}</div>
      {text && <div className="board-text">{text}</div>}
      <div className="board-meta">
        <span className="board-badge">{tab.kind === 'agy' ? 'Antigravity' : 'Claude'}</span>
        {tab.model && <span className="board-model">{tab.model}</span>}
        <span className="board-time">{timeAgo(activeAt(tab))}</span>
      </div>
    </button>
  );
}

/** A resting session: one compact line, project and last movement below. */
function Resting({ tab, state, onOpen }: { tab: TabView; state: AppState; onOpen: () => void }) {
  const project = state.projects.find((p) => p.id === tab.projectId);
  return (
    <button className="board-mini" onClick={onOpen} title={tab.lastPrompt ?? tab.title}>
      {project && <ProjectAvatar project={project} size={30} />}
      <span className="board-mini-text">
        <span className="board-mini-title">{tab.title}</span>
        <span className="board-mini-line">
          {project ? fullName(project) : 'Projekt'} · {timeAgo(activeAt(tab))}
        </span>
      </span>
      {tab.kind === 'agy' && <span className="board-badge">Antigravity</span>}
    </button>
  );
}
