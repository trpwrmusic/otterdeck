import { useState, useSyncExternalStore } from 'react';
import { Check, FolderPlus, Folder, LoaderCircle, Sparkles } from 'lucide-react';
import type { ChatSortPlan, ChatSortProject } from '../../shared/types';
import { api } from './api';

// The run lives outside the component: it takes a minute, and you may switch steps or pages meanwhile.
type Job =
  | { k: 'idle' }
  | { k: 'running' }
  | { k: 'plan'; plan: ChatSortPlan }
  | { k: 'applying'; plan: ChatSortPlan }
  | { k: 'done'; projects: number; copied: number; errors: string[] }
  | { k: 'error'; error: string };

let job: Job = { k: 'idle' };
const listeners = new Set<() => void>();
const setJob = (j: Job) => {
  job = j;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));

async function start() {
  setJob({ k: 'running' });
  try {
    setJob({ k: 'plan', plan: await api.sortChats() });
  } catch (e) {
    setJob({ k: 'error', error: (e as Error).message });
  }
}

const shortHome = (p: string, home: string) => (p.toLowerCase().startsWith(home.toLowerCase()) ? '~' + p.slice(home.length) : p);
/** The end of a long path is what tells folders apart: ~\…\Projects\Website */
function shortPath(p: string, home: string, sep: string) {
  const s = shortHome(p, home);
  if (s.length <= 34) return s;
  const parts = s.split(/[\\/]/);
  return [parts[0], '…', ...parts.slice(-2)].join(sep);
}

/** "Chats ordnen": Claude suggests projects for your recent chats, you pick which ones to take. */
export function ChatSorter({ home, sep }: { home: string; sep: string }) {
  const j = useSyncExternalStore(subscribe, () => job);
  // Left out by you (index in the plan) and renamed new projects.
  const [off, setOff] = useState<Set<number>>(new Set());
  const [names, setNames] = useState<Record<number, string>>({});
  const [parent, setParent] = useState<string | null>(null);

  if (j.k === 'idle' || j.k === 'error')
    return (
      <div className="sort-start">
        <button className="btn primary" onClick={start}>
          <Sparkles size={15} /> Chats mit Claude ordnen
        </button>
        <span className="sort-note">Claude liest nur Titel und Ordner deiner letzten Chats. Angelegt wird erst, wenn du zustimmst.</span>
        {j.k === 'error' && <div className="set-error">{j.error}</div>}
      </div>
    );

  if (j.k === 'running')
    return (
      <div className="sort-wait">
        <LoaderCircle size={20} className="spinning" />
        <div>
          <b>Claude ordnet deine Chats …</b>
          <span>Das dauert etwa eine Minute. Du kannst währenddessen weitermachen.</span>
        </div>
      </div>
    );

  if (j.k === 'done')
    return (
      <div className="sort-done">
        <div className="setup-ok">
          <Check size={18} />
          {j.projects === 1 ? 'Ein Projekt' : `${j.projects} Projekte`} angelegt, {j.copied === 1 ? 'ein Chat' : `${j.copied} Chats`} zugeordnet.
        </div>
        {j.errors.length > 0 && <div className="set-error">{j.errors.join('\n')}</div>}
        <button className="btn quiet small" onClick={() => setJob({ k: 'idle' })}>
          Noch einmal ordnen
        </button>
      </div>
    );

  const plan = j.plan;
  const dir = parent ?? plan.parent;
  if (!plan.projects.length)
    return (
      <div className="sort-done">
        <div className="setup-ok">
          <Check size={18} /> {plan.looked ? 'Deine Chats sind schon sortiert.' : 'Noch keine Chats gefunden.'}
        </div>
      </div>
    );

  const picked = plan.projects.map((p, i) => ({ ...p, name: names[i]?.trim() || p.name })).filter((_, i) => !off.has(i));
  const apply = async () => {
    setJob({ k: 'applying', plan });
    try {
      const r = await api.applyChatSort(dir, picked);
      setJob({ k: 'done', ...r });
    } catch (e) {
      setJob({ k: 'error', error: (e as Error).message });
    }
  };
  const anyNew = picked.some((p) => !p.folder);

  return (
    <div className="sort-plan">
      <div className="sort-list">
        {plan.projects.map((p: ChatSortProject, i) => {
          const on = !off.has(i);
          return (
            <div key={i} className={`sort-card${on ? '' : ' off'}`}>
              <button
                role="checkbox"
                aria-checked={on}
                aria-label={`${p.name} übernehmen`}
                className={`sort-check${on ? ' on' : ''}`}
                onClick={() =>
                  setOff((s) => {
                    const n = new Set(s);
                    if (n.has(i)) n.delete(i);
                    else n.add(i);
                    return n;
                  })
                }
              >
                {on && <Check size={12} strokeWidth={3} />}
              </button>
              <div className="sort-body">
                <div className="sort-head">
                  {p.folder ? (
                    <span className="sort-name">{p.name}</span>
                  ) : (
                    <input className="sort-name edit" value={names[i] ?? p.name} spellCheck={false} onChange={(e) => setNames({ ...names, [i]: e.target.value })} />
                  )}
                  {p.group && <span className="pill tiny">{p.group}</span>}
                  {p.projectId && <span className="sort-tag">schon da</span>}
                </div>
                <div className="sort-folder" title={p.folder ?? `${dir}${sep}${names[i]?.trim() || p.name}`}>
                  {p.folder ? <Folder size={12} /> : <FolderPlus size={12} />}
                  <span>{p.folder ? shortPath(p.folder, home, sep) : `Neu: ${shortPath(`${dir}${sep}${names[i]?.trim() || p.name}`, home, sep)}`}</span>
                </div>
                {p.chats.length > 0 && (
                  <ul className="sort-chats">
                    {p.chats.slice(0, 3).map((c) => (
                      <li key={c.sessionId}>{c.title}</li>
                    ))}
                    {p.chats.length > 3 && <li className="more">und {p.chats.length - 3} weitere</li>}
                  </ul>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {anyNew && (
        <label className="sort-parent">
          <span>Neue Ordner in</span>
          <input className="set-input mono" value={dir} spellCheck={false} onChange={(e) => setParent(e.target.value)} />
        </label>
      )}
      <div className="sort-foot">
        <span className="sort-note">Chats werden kopiert, die Originale bleiben, wo sie sind.</span>
        <button className="btn quiet small" disabled={j.k === 'applying'} onClick={start}>
          Neu vorschlagen
        </button>
        <button className="btn primary" disabled={!picked.length || j.k === 'applying'} onClick={apply}>
          {j.k === 'applying' ? 'Legt an …' : picked.length === 1 ? 'Ein Projekt übernehmen' : `${picked.length} Projekte übernehmen`}
        </button>
      </div>
    </div>
  );
}
