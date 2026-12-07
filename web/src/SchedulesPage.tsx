import { useEffect, useState } from 'react';
import { CalendarClock, MoreHorizontal, Play, Plus } from 'lucide-react';
import type { AppState, Rhythm, ScheduleView } from '../../shared/types';
import { api, timeAgo, type ScheduleInput } from './api';
import { ContextMenu, ProjectAvatar, type MenuItem } from './bits';
import { Toggle } from './SettingsPage';
import { fullName } from './Sidebar';

const DAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const KINDS: { id: Rhythm['kind']; label: string }[] = [
  { id: 'daily', label: 'Täglich' },
  { id: 'weekdays', label: 'Werktags (Mo bis Fr)' },
  { id: 'weekly', label: 'Wöchentlich' },
  { id: 'hourly', label: 'Stündlich' },
  { id: 'cron', label: 'Eigener Cron-Ausdruck' },
];

function timeUntil(ms: number, now = Date.now()) {
  const m = Math.round((ms - now) / 60_000);
  const clock = new Date(ms).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  if (m < 1) return 'gleich';
  if (m < 60) return `in ${m} Min. (${clock})`;
  const h = Math.round(m / 60);
  if (h < 24) return `in ${h} Std. (${clock})`;
  return new Date(ms).toLocaleDateString('de-DE', { weekday: 'short', day: 'numeric', month: 'short' }) + `, ${clock}`;
}

function statusText(s: ScheduleView) {
  const st = s.lastStatus;
  if (!st) return null;
  if (st.kind === 'skipped') return st.note ?? 'übersprungen';
  if (st.kind === 'error') return `Fehler: ${st.note ?? 'unbekannt'}`;
  const when = s.lastRunAt ? timeAgo(s.lastRunAt) : '';
  return st.kind === 'caughtUp' ? `${when}, nachgeholt` : st.kind === 'manual' ? `${when}, von Hand gestartet` : when;
}

const blank = (projectId: string): ScheduleInput => ({
  projectId,
  name: '',
  prompt: '',
  rhythm: { kind: 'weekdays', time: '08:00', weekday: 1, minute: 0, cron: '0 8 * * 1-5' },
  account: null,
  model: null,
  enabled: true,
});

function ScheduleForm({ state, initial, id, onDone }: { state: AppState; initial: ScheduleInput; id: string | null; onDone: () => void }) {
  const [f, setF] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<ScheduleInput>) => setF((x) => ({ ...x, ...patch }));
  const setR = (patch: Partial<Rhythm>) => setF((x) => ({ ...x, rhythm: { ...x.rhythm, ...patch } }));
  const r = f.rhythm;
  const projects = state.projects.filter((p) => p.exists);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      if (id) await api.schedule.update(id, f);
      else await api.schedule.create(f);
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="set-group">
      <h2>{id ? 'Lauf bearbeiten' : 'Neuer geplanter Lauf'}</h2>
      <div className="set-card sched-form">
        <label className="sched-field">
          <span>Projekt</span>
          <select className="set-input" value={f.projectId} onChange={(e) => set({ projectId: e.target.value })}>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {fullName(p)}
              </option>
            ))}
          </select>
        </label>
        <label className="sched-field">
          <span>Name</span>
          <input className="set-input" value={f.name} maxLength={60} placeholder="z. B. Abhängigkeiten prüfen" onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className="sched-field">
          <span>Auftrag an Claude</span>
          <textarea
            className="set-input sched-prompt"
            value={f.prompt}
            rows={5}
            placeholder="Was Claude bei jedem Lauf tun soll. Wird als erste Nachricht in einen neuen Tab geschickt."
            onChange={(e) => set({ prompt: e.target.value })}
          />
        </label>
        <div className="sched-field">
          <span>Rhythmus</span>
          <div className="sched-rhythm">
            <select className="set-input" value={r.kind} onChange={(e) => setR({ kind: e.target.value as Rhythm['kind'] })}>
              {KINDS.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.label}
                </option>
              ))}
            </select>
            {r.kind === 'weekly' && (
              <select className="set-input" value={r.weekday ?? 1} onChange={(e) => setR({ weekday: Number(e.target.value) })}>
                {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                  <option key={d} value={d}>
                    {DAYS[d]}
                  </option>
                ))}
              </select>
            )}
            {(r.kind === 'daily' || r.kind === 'weekdays' || r.kind === 'weekly') && (
              <input className="set-input" type="time" value={r.time ?? '08:00'} onChange={(e) => setR({ time: e.target.value })} />
            )}
            {r.kind === 'hourly' && (
              <label className="sched-inline">
                zur Minute
                <input className="set-input short" type="number" min={0} max={59} value={r.minute ?? 0} onChange={(e) => setR({ minute: Number(e.target.value) })} />
              </label>
            )}
            {r.kind === 'cron' && (
              <input
                className="set-input mono"
                value={r.cron ?? ''}
                placeholder="Minute Stunde Tag Monat Wochentag, z. B. 30 7 * * 1-5"
                spellCheck={false}
                onChange={(e) => setR({ cron: e.target.value })}
              />
            )}
          </div>
        </div>
        {state.accounts.length > 1 && (
          <label className="sched-field">
            <span>Konto</span>
            <select className="set-input" value={f.account ?? ''} onChange={(e) => set({ account: e.target.value || null })}>
              <option value="">Standard des Projekts</option>
              {state.accounts.map((a) => (
                <option key={a.dir} value={a.dir}>
                  {a.label}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="sched-field">
          <span>Modell</span>
          <input
            className="set-input mono"
            value={f.model ?? ''}
            placeholder="leer: Standard des Kontos (z. B. opus, sonnet)"
            spellCheck={false}
            onChange={(e) => set({ model: e.target.value || null })}
          />
        </label>
        {error && <div className="set-error">{error}</div>}
        <div className="sched-actions">
          <button className="btn small quiet" onClick={onDone}>
            Abbrechen
          </button>
          <button className="btn small primary" disabled={busy || !f.projectId} onClick={submit}>
            {id ? 'Speichern' : 'Anlegen'}
          </button>
        </div>
      </div>
    </section>
  );
}

export function SchedulesPage({ state, onOpenTab }: { state: AppState; onOpenTab: (tabId: string) => void }) {
  const [editing, setEditing] = useState<{ id: string | null; initial: ScheduleInput } | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, tick] = useState(0);
  const schedules = state.schedules ?? [];

  // "in 3 Min." stays current.
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  const firstProject = state.projects.find((p) => p.exists && !p.free) ?? state.projects[0];
  const run = (p: Promise<unknown>) => p.then(() => setError(null)).catch((e: Error) => setError(e.message));

  const edit = (s: ScheduleView) =>
    setEditing({ id: s.id, initial: { projectId: s.projectId, name: s.name, prompt: s.prompt, rhythm: s.rhythm, account: s.account, model: s.model, enabled: s.enabled } });

  const menuFor = (s: ScheduleView, x: number, y: number) =>
    setMenu({
      x,
      y,
      items: [
        { label: 'Bearbeiten', onClick: () => edit(s) },
        { label: 'Jetzt ausführen', onClick: () => run(api.schedule.run(s.id)) },
        { label: 'Löschen', confirm: 'Wirklich löschen?', danger: true, separatorBefore: true, onClick: () => run(api.schedule.remove(s.id)) },
      ],
    });

  return (
    <main className="pane settings">
      <div className="settings-inner">
        <h1>Geplante Läufe</h1>
        <p className="settings-lead">Claude startet Aufgaben zu festen Zeiten. Jeder Lauf öffnet einen neuen Tab im Projekt, solange Otterdeck läuft.</p>
        {error && <div className="set-error">{error}</div>}

        {editing ? (
          <ScheduleForm key={editing.id ?? 'new'} state={state} id={editing.id} initial={editing.initial} onDone={() => setEditing(null)} />
        ) : (
          firstProject && (
            <button className="btn small primary" onClick={() => setEditing({ id: null, initial: blank(firstProject.id) })}>
              <Plus size={14} /> Neuer Lauf
            </button>
          )
        )}

        {schedules.length === 0 && !editing && (
          <div className="chats-empty sched-empty">
            <CalendarClock size={22} />
            Noch keine geplanten Läufe.
          </div>
        )}

        <div className="sched-list">
          {schedules.map((s) => {
            const project = state.projects.find((p) => p.id === s.projectId);
            const last = statusText(s);
            const tone = s.lastStatus?.kind === 'error' ? ' bad' : s.lastStatus?.kind === 'skipped' ? ' warn' : '';
            return (
              <div className={`set-card sched-card${s.enabled ? '' : ' off'}`} key={s.id}>
                <div className="sched-head">
                  {project && <ProjectAvatar project={project} size={22} />}
                  <div className="set-text">
                    <div className="set-title">{s.name}</div>
                    <div className="set-hint">
                      {project ? fullName(project) : 'Projekt fehlt'} · {s.label}
                      {s.rhythm.kind !== 'cron' && <code className="sched-cron">{s.cron}</code>}
                    </div>
                  </div>
                  <Toggle label="Aktiv" on={s.enabled} onChange={(on) => run(api.schedule.update(s.id, { enabled: on }))} />
                  <button className="icon-btn" aria-label="Mehr" onClick={(e) => menuFor(s, e.clientX, e.clientY)}>
                    <MoreHorizontal size={16} />
                  </button>
                </div>
                <div className="sched-prompt-preview">{s.prompt}</div>
                <div className="sched-foot">
                  <span>
                    Nächster Lauf:{' '}
                    <strong>{s.invalid ? `Cron-Ausdruck ungültig (${s.invalid})` : !s.enabled ? 'pausiert' : s.nextRunAt ? timeUntil(s.nextRunAt) : 'keiner im nächsten Jahr'}</strong>
                  </span>
                  {last && (
                    <span className={`sched-last${tone}`}>
                      Letzter Lauf: {last}
                      {s.lastTabId && (
                        <button className="sched-link" onClick={() => onOpenTab(s.lastTabId!)}>
                          Tab öffnen
                        </button>
                      )}
                    </span>
                  )}
                  <button className="btn small quiet sched-run" onClick={() => run(api.schedule.run(s.id))}>
                    <Play size={13} /> Jetzt ausführen
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </main>
  );
}
