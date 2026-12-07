import { useEffect, useState } from 'react';
import { Gauge } from 'lucide-react';
import type { AccountView, UsageView } from '../../shared/types';
import { usePersisted } from './api';

const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

function until(ms: number, now: number) {
  const min = Math.max(1, Math.round((ms - now) / 60_000));
  if (min < 60) return `in ${min} Min.`;
  const h = Math.floor(min / 60);
  if (h < 24) return `in ${h} Std.${min % 60 ? ` ${min % 60} Min.` : ''}`;
  return new Date(ms).toLocaleString('de-DE', { weekday: 'short', hour: '2-digit', minute: '2-digit' }).replace(',', '');
}

function ago(ms: number, now: number) {
  const min = Math.round((now - ms) / 60_000);
  if (min < 2) return 'gerade eben';
  if (min < 60) return `vor ${min} Min.`;
  const h = Math.round(min / 60);
  return h < 24 ? `vor ${h} Std.` : `vor ${Math.round(h / 24)} T.`;
}

type Sample = { at: number; key: string; percent: number };
const historyCache = new Map<string, { at: number; samples: Sample[] }>();

/** History of one account's limits (GET /api/usage/history), fetched while the card is open, every few minutes. */
function useHistory(account: string | null, open: boolean) {
  const [samples, setSamples] = useState<Sample[]>(() => (account ? (historyCache.get(account)?.samples ?? []) : []));
  useEffect(() => {
    if (!account || !open) return;
    let alive = true;
    const load = () => {
      const c = historyCache.get(account);
      if (c && Date.now() - c.at < 4 * 60_000) return setSamples(c.samples);
      fetch(`/api/usage/history?account=${encodeURIComponent(account)}&days=7`)
        .then((r) => (r.ok ? r.json() : []))
        .then((list: Sample[]) => {
          historyCache.set(account, { at: Date.now(), samples: list });
          if (alive) setSamples(list);
        })
        .catch(() => {});
    };
    load();
    const t = setInterval(load, 5 * 60_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [account, open]);
  return samples;
}

/** Thin line of a limit over the last 7 days (24 h for 5-hour windows); a reset simply draws as a drop. */
function Sparkline({ samples, span, now }: { samples: Sample[]; span: number; now: number }) {
  const from = now - span;
  const pts = samples.filter((s) => s.at >= from);
  if (pts.length < 2) return null;
  const W = 100;
  const H = 18;
  const x = (t: number) => ((t - from) / span) * W;
  const y = (p: number) => H - 1 - (Math.max(0, Math.min(100, p)) / 100) * (H - 2);
  const last = pts[pts.length - 1];
  const d = pts.map((s, i) => `${i ? 'L' : 'M'}${x(s.at).toFixed(2)},${y(s.percent).toFixed(2)}`).join('') + `L${W},${y(last.percent).toFixed(2)}`;
  const fmt = (t: number) => new Date(t).toLocaleString('de-DE', { weekday: 'short', hour: '2-digit', minute: '2-digit' }).replace(',', '');
  const peak = pts.reduce((a, b) => (b.percent > a.percent ? b : a));
  const title = `${span > 86_400_000 ? 'Letzte 7 Tage' : 'Letzte 24 Std.'}: höchstens ${Math.round(peak.percent)} % (${fmt(peak.at)}), zuletzt ${Math.round(last.percent)} % (${fmt(last.at)})`;
  return (
    <svg className="usage-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={title}>
      <title>{title}</title>
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * Plan limits of the account the current Claude tab runs with (bottom of the side panel);
 * with an Antigravity tab in front, the quota of the Antigravity account (account "agy").
 */
export function UsageCard({ account, accounts, usage, agy }: { account: string | null; accounts: AccountView[]; usage: UsageView[]; agy?: boolean }) {
  const [now, setNow] = useState(Date.now());
  const [folded, setFolded] = usePersisted('otter.card.usage.folded', false);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const acc = agy ? undefined : account ? accounts.find((a) => norm(a.dir) === norm(account)) : accounts.find((a) => a.isDefault);
  const dir = agy ? 'agy' : (account ?? acc?.dir ?? null);
  const u = dir ? usage.find((x) => norm(x.account) === norm(dir)) : undefined;
  const label = agy ? 'Antigravity' : (acc?.label ?? 'Standard');
  const history = useHistory(u ? u.account : null, !folded);

  const pctOf = (w: { percent: number; resetsAt: number | null }) => (w.resetsAt != null && w.resetsAt <= now ? 0 : Math.round(w.percent));
  // Folded: one number. The 5-hour window when the plan has one, else the week.
  // Antigravity: the fullest of its limits.
  const main = agy
    ? u?.windows.reduce<UsageView['windows'][number] | undefined>((m, w) => (!m || pctOf(w) > pctOf(m) ? w : m), undefined)
    : (u?.windows.find((w) => w.key === 'five_hour') ?? u?.windows.find((w) => w.key === 'seven_day') ?? u?.windows[0]);
  const mainPct = main ? pctOf(main) : 0;

  return (
    <section className={`usage-card fold${folded ? ' folded' : ''}`} aria-label="Nutzungslimits">
      <div className="usage-head" role="button" tabIndex={0} onClick={() => setFolded(!folded)} title={folded ? 'Aufklappen' : 'Einklappen'}>
        <span className="usage-title">
          <Gauge size={14} /> Limits
        </span>
        {folded && main ? (
          <span className={`usage-mini ${mainPct >= 90 ? 'hot' : mainPct >= 70 ? 'warm' : ''}`} title={`${label}: ${main.label}`}>
            <span className="usage-mini-label">{agy ? 'Antigravity' : main.key === 'five_hour' ? 'Sitzung' : 'Woche'}</span>
            <span className="usage-mini-bar">
              <span style={{ width: `${mainPct}%` }} />
            </span>
            <span className="usage-pct">{mainPct} %</span>
          </span>
        ) : (
          <span className="usage-account" title={agy ? 'Kontingent des Antigravity-Kontos (agy usage)' : (acc?.email ?? dir ?? '')}>
            {label}
          </span>
        )}
      </div>
      {folded ? null : !u ? (
        <div className="usage-empty">{agy ? 'Erscheint, sobald Antigravity sein Kontingent gemeldet hat.' : 'Erscheint, sobald Claude in diesem Konto geantwortet hat.'}</div>
      ) : (
        <>
          {u.windows.map((w) => {
            const over = w.resetsAt != null && w.resetsAt <= now;
            const pct = pctOf(w);
            const tone = pct >= 90 ? 'hot' : pct >= 70 ? 'warm' : '';
            return (
              <div key={w.key} className={`usage-row ${tone}`}>
                <div className="usage-line">
                  <span>{w.label}</span>
                  <span className="usage-pct">{pct} %</span>
                </div>
                <div className="usage-bar">
                  <span style={{ width: `${pct}%` }} />
                </div>
                <Sparkline samples={history.filter((s) => s.key === w.key)} span={w.key === 'five_hour' || /sitzung$/i.test(w.label) ? 86_400_000 : 7 * 86_400_000} now={now} />
                {w.resetsAt != null && <div className="usage-reset">{over ? 'Inzwischen zurückgesetzt' : `Zurückgesetzt ${until(w.resetsAt, now)}`}</div>}
              </div>
            );
          })}
          <div className="usage-at">Stand {ago(u.at, now)}</div>
        </>
      )}
    </section>
  );
}
