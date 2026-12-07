import fs from 'node:fs';
import path from 'node:path';
import { askControl, claudeEnv } from './claudeOnce.ts';
import { DATA_DIR } from './config.ts';
import { recordHistory } from './usageHistory.ts';
import type { UsageView, UsageWindow } from '../shared/types.ts';

// Plan usage limits per account, as Claude Code reports them to its status line (hook/otter-status.mjs).
// Only the newest report per account is kept; it survives restarts.

const FILE = path.join(DATA_DIR, 'usage.json');
export const accountKey = (dir: string) => path.resolve(dir).replace(/\\/g, '/').toLowerCase();

let store: Record<string, UsageView> = {};
try {
  store = JSON.parse(fs.readFileSync(FILE, 'utf8'));
} catch {}

const LABELS: Record<string, string> = {
  five_hour: 'Aktuelle Sitzung',
  seven_day: 'Woche, alle Modelle',
  seven_day_opus: 'Woche, Opus',
  seven_day_sonnet: 'Woche, Sonnet',
  seven_day_oauth_apps: 'Woche, Apps',
};

/** resets_at may come as epoch seconds, epoch ms or an ISO string. */
function toMs(v: unknown): number | null {
  if (typeof v === 'number') return v < 1e12 ? v * 1000 : v;
  if (typeof v === 'string') {
    const t = Date.parse(v);
    return Number.isNaN(t) ? null : t;
  }
  return null;
}

function windowOf(key: string, label: string, w: any): UsageWindow | null {
  // The main windows say used_percentage; the per-model ones (model_scoped, e.g. Fable) utilization.
  const pct = typeof w?.used_percentage === 'number' ? w.used_percentage : typeof w?.utilization === 'number' ? w.utilization : null;
  if (pct === null) return null;
  return { key, label, percent: Math.max(0, Math.min(100, pct)), resetsAt: toMs(w.resets_at) };
}

export function recordUsage(account: string, raw: any) {
  if (!raw || typeof raw !== 'object') return false;
  const windows: UsageWindow[] = [];
  for (const [key, label] of Object.entries(LABELS)) {
    const w = windowOf(key, label, raw[key]);
    if (w) windows.push(w);
  }
  if (Array.isArray(raw.model_scoped))
    raw.model_scoped.forEach((m: any, i: number) => {
      const name = typeof m?.display_name === 'string' && m.display_name.trim() ? m.display_name.trim() : null;
      const w = windowOf(name ? `model_${name.toLowerCase()}` : `model_${i}`, `Woche, ${name ?? 'Modell'}`, m);
      if (w) windows.push(w);
    });
  if (!windows.length) return false;
  const prev = store[accountKey(account)];
  const next: UsageView = { account, at: Date.now(), windows };
  store[accountKey(account)] = next;
  // Write at most every few seconds' worth of change: the status line runs often.
  if (!prev || JSON.stringify(prev.windows) !== JSON.stringify(windows)) {
    recordHistory(account, windows);
    try {
      fs.writeFileSync(FILE, JSON.stringify(store, null, 2));
    } catch {}
    return true;
  }
  return false;
}

// ---------- per-model weekly limits (e.g. Fable) ----------
// Claude Code doesn't hand them to the status line, only to the SDK's "get_usage" request. We ask
// for them at most every 10 minutes per account, when its status line reports (it is in use).

const SCOPED_FILE = path.join(DATA_DIR, 'usage-models.json');
let scoped: Record<string, { at: number; windows: UsageWindow[] }> = {};
try {
  scoped = JSON.parse(fs.readFileSync(SCOPED_FILE, 'utf8'));
} catch {}
const scopedAsked = new Map<string, number>();

export function refreshModelLimits(account: string, onChange: () => void) {
  const k = accountKey(account);
  if (Date.now() - (scopedAsked.get(k) ?? 0) < 10 * 60_000) return;
  scopedAsked.set(k, Date.now());
  askControl(['get_usage'], { env: claudeEnv(account), timeout: 60_000 })
    .then((r) => {
      const limits = r.get_usage?.rate_limits?.limits;
      if (!Array.isArray(limits)) return;
      const windows: UsageWindow[] = [];
      for (const l of limits) {
        const name = l?.kind === 'weekly_scoped' ? l.scope?.model?.display_name : null;
        if (typeof name !== 'string' || !name.trim() || typeof l.percent !== 'number') continue;
        windows.push({ key: `model_${name.trim().toLowerCase()}`, label: `Woche, ${name.trim()}`, percent: Math.max(0, Math.min(100, l.percent)), resetsAt: toMs(l.resets_at) });
      }
      const changed = JSON.stringify(scoped[k]?.windows ?? []) !== JSON.stringify(windows);
      scoped[k] = { at: Date.now(), windows };
      if (!changed) return;
      recordHistory(account, windows);
      try {
        fs.writeFileSync(SCOPED_FILE, JSON.stringify(scoped, null, 2));
      } catch {}
      onChange();
    })
    .catch(() => {});
}

export function usageViews(): UsageView[] {
  // The status line's windows plus the per-model ones (theirs win if it ever sends them itself).
  return Object.values(store).map((v) => {
    const extra = (scoped[accountKey(v.account)]?.windows ?? []).filter((w) => !v.windows.some((x) => x.key === w.key));
    return extra.length ? { ...v, windows: [...v.windows, ...extra] } : v;
  });
}
