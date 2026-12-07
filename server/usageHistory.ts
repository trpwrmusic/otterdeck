import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './config.ts';
import type { UsageWindow } from '../shared/types.ts';

// History of the limits for the sparklines in the limits card: one sample per account and limit
// whenever it changes, at most one per 5 minutes unless it moved by a point or more. 14 days kept.
// Not part of the app state (too big); the card asks GET /api/usage/history.

export interface UsageSample {
  at: number;
  account: string;
  key: string;
  percent: number;
}

const FILE = path.join(DATA_DIR, 'usage-history.json');
const KEEP_MS = 14 * 86_400_000;
const GAP_MS = 5 * 60_000;

let samples: UsageSample[] = [];
try {
  const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  if (Array.isArray(raw)) samples = raw;
} catch {}

const norm = (a: string) => a.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

/** Adds the samples worth keeping to `list` and drops old ones; true when something changed. */
export function addSamples(list: UsageSample[], account: string, windows: UsageWindow[], now: number): boolean {
  let changed = false;
  const acc = norm(account);
  for (const w of windows) {
    const percent = Math.round(w.percent * 10) / 10;
    let last: UsageSample | undefined;
    for (let i = list.length - 1; i >= 0; i--)
      if (list[i].key === w.key && list[i].account === acc) {
        last = list[i];
        break;
      }
    if (last && now - last.at < GAP_MS && Math.abs(last.percent - percent) < 1) continue;
    list.push({ at: now, account: acc, key: w.key, percent });
    changed = true;
  }
  const cut = now - KEEP_MS;
  if (list.length && list[0].at < cut) {
    const i = list.findIndex((s) => s.at >= cut);
    list.splice(0, i < 0 ? list.length : i);
    changed = true;
  }
  return changed;
}

export function recordHistory(account: string, windows: UsageWindow[]) {
  if (!addSamples(samples, account, windows, Date.now())) return;
  try {
    fs.writeFileSync(FILE, JSON.stringify(samples));
  } catch {}
}

/** Samples of one account from the last `days` days, oldest first. */
export function usageHistory(account: string, days: number): UsageSample[] {
  const acc = norm(account);
  const from = Date.now() - Math.max(1, Math.min(14, days)) * 86_400_000;
  return samples.filter((s) => s.account === acc && s.at >= from);
}
