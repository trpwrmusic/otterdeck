// Geplante Läufe: each run opens a new Claude tab in the project with the schedule's prompt as first message.
import type { Rhythm, ScheduleView } from '../shared/types.ts';
import { data, newId, save, type ScheduleRecord } from './store.ts';
import { createTab, events, tabs } from './tabs.ts';

const MINUTE = 60_000;
/** Missed runs older than this are skipped instead of made up after a start. */
const CATCH_UP = 12 * 60 * MINUTE;
const DAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];

// ---------- cron ----------

interface Cron {
  minute: Set<number>;
  hour: Set<number>;
  dom: Set<number>;
  month: Set<number>;
  dow: Set<number>;
  domAny: boolean;
  dowAny: boolean;
}

function field(text: string, min: number, max: number, name: string): Set<number> {
  const out = new Set<number>();
  for (const part of text.split(',')) {
    const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(part);
    if (!m) throw new Error(`${name}: „${part}“ ist kein gültiger Wert`);
    let lo = min;
    let hi = max;
    if (m[2] !== undefined) {
      lo = Number(m[2]);
      hi = m[3] !== undefined ? Number(m[3]) : m[4] ? max : lo;
    }
    const step = m[4] ? Number(m[4]) : 1;
    if (lo < min || hi > max || lo > hi || step < 1) throw new Error(`${name}: „${part}“ liegt außerhalb von ${min} bis ${max}`);
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return out;
}

export function parseCron(expr: string): Cron {
  const f = expr.trim().split(/\s+/);
  if (f.length !== 5) throw new Error('Ein Cron-Ausdruck hat 5 Felder: Minute Stunde Tag Monat Wochentag');
  const dow = field(f[4], 0, 7, 'Wochentag');
  if (dow.has(7)) dow.add(0);
  return {
    minute: field(f[0], 0, 59, 'Minute'),
    hour: field(f[1], 0, 23, 'Stunde'),
    dom: field(f[2], 1, 31, 'Tag'),
    month: field(f[3], 1, 12, 'Monat'),
    dow,
    domAny: f[2] === '*',
    dowAny: f[4] === '*',
  };
}

function dayMatches(c: Cron, d: Date) {
  if (!c.month.has(d.getMonth() + 1)) return false;
  const dom = c.dom.has(d.getDate());
  const dow = c.dow.has(d.getDay());
  // Like cron: with both day fields restricted, either one is enough.
  if (!c.domAny && !c.dowAny) return dom || dow;
  return dom && dow;
}

export function cronMatches(c: Cron, d: Date) {
  return c.minute.has(d.getMinutes()) && c.hour.has(d.getHours()) && dayMatches(c, d);
}

/** First matching minute after `from` (within a year). */
export function nextMatch(c: Cron, from: number): number | null {
  const d = new Date(Math.floor(from / MINUTE) * MINUTE + MINUTE);
  const end = from + 366 * 24 * 60 * MINUTE;
  while (d.getTime() < end) {
    if (!dayMatches(c, d)) {
      d.setHours(24, 0, 0, 0);
      continue;
    }
    if (!c.hour.has(d.getHours())) {
      d.setHours(d.getHours() + 1, 0, 0, 0);
      continue;
    }
    if (c.minute.has(d.getMinutes())) return d.getTime();
    d.setMinutes(d.getMinutes() + 1, 0, 0);
  }
  return null;
}

/** Latest matching minute in (after, upTo]. */
function lastMatch(c: Cron, after: number, upTo: number): number | null {
  for (let t = Math.floor(upTo / MINUTE) * MINUTE; t > after; t -= MINUTE) if (cronMatches(c, new Date(t))) return t;
  return null;
}

// ---------- rhythm ----------

function hhmm(time: string | undefined) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time ?? '');
  const h = m ? Number(m[1]) : NaN;
  const min = m ? Number(m[2]) : NaN;
  if (!(h >= 0 && h <= 23 && min >= 0 && min <= 59)) throw new Error('Uhrzeit fehlt oder ist ungültig (HH:MM)');
  return { h, min };
}

export function rhythmCron(r: Rhythm): string {
  if (r.kind === 'cron') return String(r.cron ?? '').trim();
  if (r.kind === 'hourly') return `${Math.min(59, Math.max(0, Math.floor(Number(r.minute) || 0)))} * * * *`;
  const { h, min } = hhmm(r.time);
  if (r.kind === 'daily') return `${min} ${h} * * *`;
  if (r.kind === 'weekdays') return `${min} ${h} * * 1-5`;
  const wd = Number(r.weekday);
  if (!(wd >= 0 && wd <= 6)) throw new Error('Wochentag fehlt');
  return `${min} ${h} * * ${wd}`;
}

export function rhythmLabel(r: Rhythm): string {
  if (r.kind === 'daily') return `Täglich um ${r.time}`;
  if (r.kind === 'weekdays') return `Werktags um ${r.time}`;
  if (r.kind === 'weekly') return `${DAYS[Number(r.weekday)] ?? '?'}s um ${r.time}`;
  if (r.kind === 'hourly') return `Stündlich zur Minute ${String(Number(r.minute) || 0).padStart(2, '0')}`;
  return `Cron: ${r.cron}`;
}

function cleanRhythm(raw: any): Rhythm {
  const kind = ['daily', 'weekdays', 'weekly', 'hourly', 'cron'].includes(raw?.kind) ? raw.kind : 'daily';
  const r: Rhythm = { kind };
  if (kind === 'cron') r.cron = String(raw.cron ?? '').trim();
  else if (kind === 'hourly') r.minute = Math.min(59, Math.max(0, Math.floor(Number(raw.minute) || 0)));
  else {
    const { h, min } = hhmm(raw.time);
    r.time = `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
    if (kind === 'weekly') r.weekday = Math.min(6, Math.max(0, Math.floor(Number(raw.weekday) || 0)));
  }
  parseCron(rhythmCron(r));
  return r;
}

// ---------- records ----------

const list = () => (data.schedules ??= []);

function cronOf(s: ScheduleRecord): Cron | null {
  try {
    return parseCron(rhythmCron(s.rhythm));
  } catch {
    return null;
  }
}

export function scheduleViews(): ScheduleView[] {
  const now = Date.now();
  return list().map((s) => {
    let cron = '';
    let invalid: string | null = null;
    let next: number | null = null;
    try {
      cron = rhythmCron(s.rhythm);
      const c = parseCron(cron);
      if (s.enabled) next = nextMatch(c, now);
    } catch (err) {
      invalid = (err as Error).message;
    }
    return {
      id: s.id,
      projectId: s.projectId,
      name: s.name,
      prompt: s.prompt,
      rhythm: s.rhythm,
      cron,
      label: rhythmLabel(s.rhythm),
      account: s.account ?? null,
      model: s.model ?? null,
      enabled: s.enabled,
      nextRunAt: next,
      lastRunAt: s.lastRunAt ?? null,
      lastTabId: s.lastTabId && tabs.has(s.lastTabId) ? s.lastTabId : null,
      lastStatus: s.lastStatus ?? null,
      invalid,
    };
  });
}

/** body: fields from the form; account is checked by the caller. */
export function upsertSchedule(body: any, id?: string) {
  const existing = id ? list().find((s) => s.id === id) : undefined;
  if (id && !existing) throw new Error('Diesen geplanten Lauf gibt es nicht.');
  const projectId = String(body.projectId ?? existing?.projectId ?? '');
  if (!data.projects.some((p) => p.id === projectId)) throw new Error('Projekt fehlt.');
  const name = String(body.name ?? existing?.name ?? '').trim().slice(0, 60);
  if (!name) throw new Error('Name fehlt.');
  const prompt = String(body.prompt ?? existing?.prompt ?? '').trim();
  if (!prompt) throw new Error('Auftrag fehlt.');
  const rhythm = body.rhythm ? cleanRhythm(body.rhythm) : existing!.rhythm;
  const s: ScheduleRecord = existing ?? { id: newId(), projectId, name, prompt, rhythm, enabled: true, createdAt: Date.now() };
  Object.assign(s, { projectId, name, prompt, rhythm });
  if ('enabled' in body) s.enabled = !!body.enabled;
  if ('account' in body) s.account = body.account || undefined;
  if ('model' in body) s.model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : undefined;
  if (!existing) list().push(s);
  save();
  events.emit('change');
  return s;
}

export function deleteSchedule(id: string) {
  data.schedules = list().filter((s) => s.id !== id);
  save();
  events.emit('change');
}

// ---------- running ----------

export function runSchedule(id: string, kind: 'started' | 'caughtUp' | 'manual', slot?: number) {
  const s = list().find((x) => x.id === id);
  if (!s) throw new Error('Diesen geplanten Lauf gibt es nicht.');
  if (slot !== undefined) s.lastSlot = slot;
  const prev = s.lastTabId ? tabs.get(s.lastTabId) : undefined;
  if (prev && (prev.status === 'working' || prev.status === 'waiting')) {
    s.lastStatus = { kind: 'skipped', note: 'übersprungen, letzter Lauf arbeitet noch' };
    save();
    events.emit('change');
    return null;
  }
  s.lastRunAt = Date.now();
  try {
    if (!data.projects.some((p) => p.id === s.projectId)) throw new Error('Das Projekt gibt es nicht mehr.');
    const tab = createTab(s.projectId, 'claude', undefined, s.prompt, s.account, { title: s.name, ...(s.model ? { model: s.model } : {}) });
    s.lastTabId = tab.rec.id;
    s.lastStatus = { kind };
  } catch (err) {
    s.lastStatus = { kind: 'error', note: (err as Error).message };
  }
  save();
  events.emit('change');
  return s.lastTabId ?? null;
}

function tick() {
  const now = Date.now();
  const slot = Math.floor(now / MINUTE) * MINUTE;
  for (const s of list()) {
    if (!s.enabled || s.lastSlot === slot) continue;
    const c = cronOf(s);
    if (c && cronMatches(c, new Date(slot))) runSchedule(s.id, 'started', slot);
  }
}

/** After a start: a run missed within the last 12 hours is made up once, older ones are skipped. */
function catchUp() {
  const now = Date.now();
  for (const s of list()) {
    if (!s.enabled) continue;
    const c = cronOf(s);
    if (!c) continue;
    const since = Math.max(s.lastSlot ?? 0, s.lastRunAt ?? 0, s.createdAt, now - CATCH_UP);
    // The current minute is tick()'s job.
    const missed = lastMatch(c, since, Math.floor(now / MINUTE) * MINUTE - MINUTE);
    if (missed) runSchedule(s.id, 'caughtUp', missed);
  }
}

export function startSchedules() {
  catchUp();
  tick();
  setInterval(tick, 30_000).unref();
}
