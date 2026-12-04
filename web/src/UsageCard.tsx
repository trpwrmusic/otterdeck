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

/** Plan limits of the account the current Claude tab runs with (bottom of the side panel). */
export function UsageCard({ account, accounts, usage }: { account: string | null; accounts: AccountView[]; usage: UsageView[] }) {
  const [now, setNow] = useState(Date.now());
  const [folded, setFolded] = usePersisted('otter.card.usage.folded', false);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const acc = account ? accounts.find((a) => norm(a.dir) === norm(account)) : accounts.find((a) => a.isDefault);
  const dir = account ?? acc?.dir ?? null;
  const u = dir ? usage.find((x) => norm(x.account) === norm(dir)) : undefined;
  const label = acc?.label ?? 'Standard';

  const pctOf = (w: { percent: number; resetsAt: number | null }) => (w.resetsAt != null && w.resetsAt <= now ? 0 : Math.round(w.percent));
  // Folded: one number. The 5-hour window when the plan has one, else the week.
  const main = u?.windows.find((w) => w.key === 'five_hour') ?? u?.windows.find((w) => w.key === 'seven_day') ?? u?.windows[0];
  const mainPct = main ? pctOf(main) : 0;

  return (
    <section className={`usage-card fold${folded ? ' folded' : ''}`} aria-label="Nutzungslimits">
      <div className="usage-head" role="button" tabIndex={0} onClick={() => setFolded(!folded)} title={folded ? 'Aufklappen' : 'Einklappen'}>
        <span className="usage-title">
          <Gauge size={14} /> Limits
        </span>
        {folded && main ? (
          <span className={`usage-mini ${mainPct >= 90 ? 'hot' : mainPct >= 70 ? 'warm' : ''}`} title={`${label}: ${main.label}`}>
            <span className="usage-mini-label">{main.key === 'five_hour' ? 'Sitzung' : 'Woche'}</span>
            <span className="usage-mini-bar">
              <span style={{ width: `${mainPct}%` }} />
            </span>
            <span className="usage-pct">{mainPct} %</span>
          </span>
        ) : (
          <span className="usage-account" title={acc?.email ?? dir ?? ''}>
            {label}
          </span>
        )}
      </div>
      {folded ? null : !u ? (
        <div className="usage-empty">Erscheint, sobald Claude in diesem Konto geantwortet hat.</div>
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
