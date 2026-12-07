import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { AGY_AVAILABLE, AGY_BIN } from './agy.ts';
import { DATA_DIR } from './config.ts';
import { recordHistory } from './usageHistory.ts';
import type { UsageView, UsageWindow } from '../shared/types.ts';

// Quota of the Antigravity account, as `agy usage --json` reports it: per model group (Gemini,
// "Claude and GPT") a 5-hour and a weekly limit, given as the fraction that is left. Shown in the
// limits card when an Antigravity tab is in front. Asked after each answer of an agy tab and now
// and then while one is open, never more than once a minute; the last answer survives restarts.

/** The account key the card looks for. */
export const AGY_ACCOUNT = 'agy';

const FILE = path.join(DATA_DIR, 'usage-agy.json');
let view: UsageView | null = null;
try {
  view = JSON.parse(fs.readFileSync(FILE, 'utf8'));
} catch {}

let asked = 0;
let running = false;

/** "Claude and GPT models" → "Claude und GPT", "Gemini Models" → "Gemini". */
function groupName(name: string) {
  return (
    name
      .replace(/\s+models?$/i, '')
      .replace(/\band\b/g, 'und')
      .trim() || name
  );
}

export function parseAgyUsage(raw: any): UsageWindow[] {
  const groups = raw?.command?.data?.groups;
  if (!Array.isArray(groups)) return [];
  const windows: UsageWindow[] = [];
  for (const g of groups) {
    const name = typeof g?.name === 'string' ? groupName(g.name) : 'Modelle';
    // The 5-hour limit before the week, like Claude's card.
    const buckets = (Array.isArray(g?.buckets) ? [...g.buckets] : []).sort((a: any, b: any) => Number(a?.window === 'weekly') - Number(b?.window === 'weekly'));
    for (const b of buckets) {
      if (typeof b?.remaining_fraction !== 'number') continue;
      const reset = typeof b.reset_time === 'string' ? Date.parse(b.reset_time) : NaN;
      windows.push({
        key: `agy_${String(b.id ?? `${name}_${b.window}`)}`,
        label: `${name}, ${b.window === 'weekly' ? 'Woche' : 'Sitzung'}`,
        percent: Math.max(0, Math.min(100, (1 - b.remaining_fraction) * 100)),
        // An untouched limit says 1970: nothing to reset.
        resetsAt: Number.isFinite(reset) && reset > 0 ? reset : null,
      });
    }
  }
  return windows;
}

/** Asks agy for the quota, at most once a minute. */
export function refreshAgyUsage(onChange: () => void) {
  if (!AGY_AVAILABLE || running || Date.now() - asked < 60_000) return;
  asked = Date.now();
  running = true;
  execFile(AGY_BIN, ['usage', '--json'], { timeout: 60_000, windowsHide: true, encoding: 'utf8' }, (_err, stdout) => {
    running = false;
    let windows: UsageWindow[] = [];
    try {
      windows = parseAgyUsage(JSON.parse(stdout));
    } catch {}
    if (!windows.length) return;
    view = { account: AGY_ACCOUNT, at: Date.now(), windows };
    recordHistory(AGY_ACCOUNT, windows);
    try {
      fs.writeFileSync(FILE, JSON.stringify(view, null, 2));
    } catch {}
    // "Stand" moves on too, so tell the page even when the numbers stayed.
    onChange();
  });
}

export function agyUsageView(): UsageView | null {
  return view;
}
