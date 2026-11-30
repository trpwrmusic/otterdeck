import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, ChevronLeft, ChevronRight, Cpu, Orbit, Plus, Settings, Sparkles } from 'lucide-react';
import type { AccountView, ModelChoice, Provider, TabView } from '../../shared/types';
import { api, usePersisted } from './api';
import { MODES, modeOf } from './chat/Composer';
import { BottomSheet } from './mobile';

// ---------- the model list (loaded once) ----------

let cache: Record<Provider, ModelChoice[]> | null = null;
let loading: Promise<Record<Provider, ModelChoice[]>> | null = null;

export function useModels() {
  const [list, setList] = useState(cache);
  useEffect(() => {
    if (cache) return;
    loading ??= api.models().then((m) => (cache = m));
    loading.then(setList).catch(() => {});
  }, []);
  return list;
}

export const PROVIDER_LABEL: Record<Provider, string> = { claude: 'Claude', agy: 'Antigravity' };
export const ProviderIcon = ({ provider, size = 15 }: { provider: Provider; size?: number }) =>
  provider === 'agy' ? <Orbit size={size} /> : <Sparkles size={size} />;

// ---------- Denktiefe (effort) ----------

/** All levels from little to much thinking; Claude Code knows all five, Antigravity's models a part. */
const ORDER = ['low', 'medium', 'high', 'xhigh', 'max'];
const CLAUDE_EFFORTS = ORDER;
export const EFFORT_LABEL: Record<string, string> = { low: 'Niedrig', medium: 'Mittel', high: 'Hoch', xhigh: 'Sehr hoch', max: 'Maximum' };
/** One line under the slider: what the chosen level trades. */
const EFFORT_LINE: Record<string, string> = {
  low: 'Antwortet am schnellsten und spart Tokens. Für kleine, klare Aufgaben.',
  medium: 'Schnell mit etwas Überlegung. Reicht für die meisten Alltagsaufgaben.',
  high: 'Denkt gründlich nach. Gut für Code und Aufgaben mit mehreren Schritten.',
  xhigh: 'Sehr gründlich bei schweren Aufgaben, dafür merklich langsamer.',
  max: 'Denkt ohne Grenze. Am langsamsten und kann sehr viele Tokens kosten.',
};
const EFFORT_SUFFIX = /\s*\((Low|Medium|High|XHigh|Max)\)$/i;
const effortKey = (e: string) => e.toLowerCase();
const effortOf = (label: string) => label.match(EFFORT_SUFFIX)?.[1].toLowerCase() ?? null;

type Variant = { effort: string; m: ModelChoice };
type Row = { base: string; variants: Variant[] };

/** agy lists every model once per effort ("… (High)"): group them into one row per model. */
function grouped(list: ModelChoice[]): Row[] {
  const rows = new Map<string, Row>();
  for (const m of list) {
    const g = m.label.match(EFFORT_SUFFIX);
    const base = g ? m.label.slice(0, g.index).trim() : m.label;
    const row = rows.get(base) ?? { base, variants: [] };
    row.variants.push({ effort: g ? effortKey(g[1]) : '', m });
    rows.set(base, row);
  }
  for (const r of rows.values()) r.variants.sort((a, b) => ORDER.indexOf(a.effort) - ORDER.indexOf(b.effort));
  return [...rows.values()];
}
const levelsOf = (row: Row) => row.variants.map((v) => v.effort).filter(Boolean);
/** Every level some of these models offer, in order. */
const unionLevels = (rows: Row[]) => ORDER.filter((l) => rows.some((r) => levelsOf(r).includes(l)));

/** The variant of a model with this effort, or the nearest one it has. */
function variantFor(row: Row, effort: string) {
  const want = ORDER.indexOf(effort);
  return [...row.variants].sort((a, b) => Math.abs(ORDER.indexOf(a.effort) - want) - Math.abs(ORDER.indexOf(b.effort) - want))[0];
}

/** One honest line per model family; everything else keeps the hint it came with (or none). */
const FAMILY: [RegExp, string][] = [
  [/\b(fable|mythos)\b/i, 'Am stärksten, für schwere Aufgaben'],
  [/\bopus\b/i, 'Stark und vielseitig'],
  [/\bsonnet\b/i, 'Ausgewogen und zügig'],
  [/\bhaiku\b/i, 'Am schnellsten und günstigsten'],
  [/\bflash\b/i, 'Schnell'],
];
const strengthOf = (label: string, hint?: string) => FAMILY.find(([re]) => re.test(label))?.[1] ?? hint ?? null;
const shortName = (label: string) => label.replace(/^Claude\s+/, '');

/**
 * The Denktiefe slider: a track with one stop per level, a thumb to drag (or tap a stop, or use the
 * arrow keys). `value` null means "Standard" (the account's setting): no thumb until you pick a level.
 * With `onReset` a "Standard" switch brings that state back. Levels outside `supported` can't be picked.
 * onChange may return a promise; if it fails the slider falls back to `value`.
 */
function EffortSlider({
  value,
  levels,
  supported,
  onChange,
  onReset,
  disabled,
  note,
  fallback,
}: {
  value: string | null;
  /** The level "Standard" stands for (the account's saved effortLevel), shown on the track when value is null. */
  fallback?: string | null;
  levels: string[];
  supported?: string[];
  onChange: (level: string) => void | Promise<unknown>;
  onReset?: () => void;
  disabled?: boolean;
  note?: ReactNode;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const keyTimer = useRef<number | undefined>(undefined);
  const lastStop = useRef<number>(-1);
  useEffect(() => setPending(null), [value]);
  useEffect(() => () => window.clearTimeout(keyTimer.current), []);

  const n = levels.length;
  const ok = (i: number) => !supported || supported.includes(levels[i]);
  const at = (i: number) => (n > 1 ? i / (n - 1) : 0.5);
  const nearest = (f: number) => {
    let best = -1;
    for (let i = 0; i < n; i++) if (ok(i) && (best < 0 || Math.abs(at(i) - f) < Math.abs(at(best) - f))) best = i;
    return best;
  };
  const shown = pending ?? value;
  const std = shown === null && fallback && levels.includes(fallback) ? fallback : null;
  const shownIdx = shown ? levels.indexOf(shown) : std ? levels.indexOf(std) : -1;
  const liveIdx = drag !== null ? nearest(drag) : shownIdx;
  const live = liveIdx >= 0 ? levels[liveIdx] : null;
  const pos = drag ?? (shownIdx >= 0 ? at(shownIdx) : null);

  const commit = (level: string) => {
    setPending(level);
    if (level === value) return;
    const r = onChange(level);
    if (r && typeof (r as Promise<unknown>).catch === 'function') (r as Promise<unknown>).catch(() => setPending(null));
  };
  const frac = (x: number) => {
    const r = track.current!.getBoundingClientRect();
    return Math.min(1, Math.max(0, (x - r.left) / r.width));
  };
  const tick = (i: number) => {
    if (i !== lastStop.current && lastStop.current >= 0) navigator.vibrate?.(6);
    lastStop.current = i;
  };
  const step = (dir: number, from: number) => {
    for (let i = from + dir; i >= 0 && i < n; i += dir) if (ok(i)) return i;
    return from;
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (disabled) return;
    const start = shownIdx >= 0 ? shownIdx : -1;
    let next = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') next = start < 0 ? nearest(0.5) : step(1, start);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') next = start < 0 ? nearest(0.5) : step(-1, start);
    else if (e.key === 'Home') next = step(1, -1);
    else if (e.key === 'End') next = step(-1, n);
    else return;
    e.preventDefault();
    if (next < 0 || next === start) return;
    // Arrows set the level at once on screen; it is sent once you stop pressing.
    setPending(levels[next]);
    window.clearTimeout(keyTimer.current);
    keyTimer.current = window.setTimeout(() => commit(levels[next]), 450);
  };

  return (
    <div className={`effort-picker${disabled ? ' off' : ''}${std && drag === null ? ' std' : ''}`}>
      <div className="effort-head">
        <span className="effort-title">Denktiefe</span>
        {onReset ? (
          <button className={`effort-std${shown === null ? ' on' : ''}`} disabled={disabled} onClick={() => (setPending(null), onReset())} aria-pressed={shown === null}>
            {std ? `Standard · ${EFFORT_LABEL[std]}` : 'Standard'}
          </button>
        ) : (
          shown === null && <span className="effort-now">{std ? `Standard · ${EFFORT_LABEL[std]}` : 'Standard'}</span>
        )}
      </div>
      <div
        className={`effort-slider${drag !== null ? ' dragging' : ''}`}
        onPointerDown={(e) => {
          if (disabled || e.button > 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          track.current?.focus({ preventScroll: true });
          const f = frac(e.clientX);
          lastStop.current = nearest(f);
          setDrag(f);
        }}
        onPointerMove={(e) => {
          if (drag === null) return;
          const f = frac(e.clientX);
          tick(nearest(f));
          setDrag(f);
        }}
        onPointerUp={() => {
          if (drag === null) return;
          const i = nearest(drag);
          setDrag(null);
          if (i >= 0) commit(levels[i]);
        }}
        onPointerCancel={() => setDrag(null)}
      >
        <div
          ref={track}
          className="effort-track"
          role="slider"
          tabIndex={disabled ? -1 : 0}
          aria-label="Denktiefe"
          aria-valuemin={0}
          aria-valuemax={n - 1}
          aria-valuenow={liveIdx >= 0 ? liveIdx : undefined}
          aria-valuetext={std && drag === null ? `Standard, ${EFFORT_LABEL[std]}` : live ? EFFORT_LABEL[live] : 'Standard, Einstellung des Kontos'}
          aria-disabled={disabled || undefined}
          onKeyDown={onKey}
        >
          {pos !== null && <span className="effort-fill" style={{ width: `${pos * 100}%` }} />}
          {levels.map((l, i) => (
            <span key={l} className={`effort-stop${pos !== null && at(i) <= pos + 0.001 ? ' in' : ''}${ok(i) ? '' : ' na'}`} style={{ left: `${at(i) * 100}%` }} />
          ))}
          {pos !== null && <span className="effort-thumb" style={{ left: `${pos * 100}%` }} />}
        </div>
        <div className="effort-labels" aria-hidden="true">
          {levels.map((l, i) => (
            <span
              key={l}
              className={`effort-label${i === liveIdx ? ' on' : ''}${ok(i) ? '' : ' na'}`}
              style={{ left: `${at(i) * 100}%` }}
              title={ok(i) ? undefined : 'Gibt es für dieses Modell nicht'}
            >
              {EFFORT_LABEL[l] ?? l}
            </span>
          ))}
        </div>
      </div>
      <div className="effort-line">
        {note ??
          (std && drag === null
            ? `${EFFORT_LINE[std]} Im Konto eingestellt; eine andere Stufe gilt nur für diesen Chat.`
            : live
              ? EFFORT_LINE[live]
              : 'Gilt wie im Konto eingestellt. Wähl eine Stufe, um sie festzulegen.')}
      </div>
    </div>
  );
}

// ---------- model cards ----------

function ModelCard({ name, sub, sel, disabled, onClick, title }: { name: string; sub?: string | null; sel: boolean; disabled?: boolean; onClick: () => void; title?: string }) {
  return (
    <button className={`model-card${sel ? ' sel' : ''}`} disabled={disabled} onClick={onClick} aria-pressed={sel} title={title}>
      <span className="model-card-text">
        <span className="model-card-name">{name}</span>
        {sub && <span className="model-card-sub">{sub}</span>}
      </span>
      <span className="model-card-check">{sel && <Check size={16} strokeWidth={2.4} />}</span>
    </button>
  );
}

const SectionHead = ({ children, aside }: { children: ReactNode; aside?: ReactNode }) => (
  <div className="picker-head">
    <span>{children}</span>
    {aside}
  </div>
);

export interface NewChatChoice {
  provider: Provider;
  /** null = the CLI's own default model */
  model: string | null;
  /** Claude account dir (null = default account). */
  account?: string | null;
  /** Claude's thinking effort (null = the account's setting). */
  effort?: string | null;
}

export function choiceLabel(c: NewChatChoice, models: Record<Provider, ModelChoice[]> | null) {
  const m = models?.[c.provider].find((x) => x.id === c.model);
  return m ? m.label.replace(EFFORT_SUFFIX, (_, e) => ` · ${EFFORT_LABEL[effortKey(e)] ?? e}`) : 'Standardmodell';
}

/**
 * New chat: Denktiefe first (picking a model starts the chat), then the models as cards.
 * Claude's level may stay "Standard"; Antigravity's applies to whichever model you pick.
 */
function ModelList({
  provider,
  models,
  current,
  onPick,
  claudeEffort,
  onClaudeEffort,
  effortDefault,
}: {
  effortDefault?: string | null;
  provider: Provider;
  models: Record<Provider, ModelChoice[]> | null;
  current: NewChatChoice | null;
  onPick: (c: NewChatChoice) => void;
  claudeEffort: string | null;
  onClaudeEffort: (e: string | null) => void;
}) {
  const currentEffort = current?.provider === 'agy' ? effortOf(models?.agy.find((m) => m.id === current.model)?.label ?? '') : null;
  const [agyEffort, setAgyEffort] = usePersisted<string>('otter.agyEffort', currentEffort ?? 'medium');
  if (!models) return <div className="model-empty">Lädt …</div>;
  const rows = provider === 'agy' ? grouped(models.agy) : models.claude.map((m) => ({ base: m.label, variants: [{ effort: '', m }] }));
  const agyLevels = unionLevels(rows);
  return (
    <div className="picker">
      {provider === 'claude' ? (
        <EffortSlider value={claudeEffort} fallback={effortDefault} levels={CLAUDE_EFFORTS} onChange={(e) => onClaudeEffort(e)} onReset={() => onClaudeEffort(null)} />
      ) : (
        agyLevels.length > 1 && <EffortSlider value={agyLevels.includes(agyEffort) ? agyEffort : null} levels={agyLevels} onChange={(e) => setAgyEffort(e)} />
      )}
      <SectionHead>Modell</SectionHead>
      <div className="model-cards">
        <ModelCard
          name="Standard"
          sub={provider === 'claude' ? 'Voreinstellung von Claude Code' : 'Voreinstellung von Antigravity'}
          sel={current?.provider === provider && !current.model}
          onClick={() => onPick({ provider, model: null, effort: provider === 'claude' ? claudeEffort : undefined })}
        />
        {rows.map((row) => {
          if (provider === 'claude') {
            const m = row.variants[0].m;
            return <ModelCard key={m.id} name={shortName(m.label)} sub={strengthOf(m.label, m.hint)} sel={current?.model === m.id} onClick={() => onPick({ provider, model: m.id, effort: claudeEffort })} />;
          }
          const v = variantFor(row, agyEffort);
          const only = v.effort && v.effort !== agyEffort ? `nur ${EFFORT_LABEL[v.effort] ?? v.effort}` : null;
          return (
            <ModelCard
              key={row.base}
              name={row.base}
              sub={[strengthOf(row.base), only].filter(Boolean).join(' · ') || null}
              sel={row.variants.some((x) => x.m.id === current?.model)}
              onClick={() => onPick({ provider: 'agy', model: v.m.id })}
              title={v.m.label}
            />
          );
        })}
      </div>
    </div>
  );
}

function usePopover() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', close);
    window.addEventListener('keydown', esc);
    return () => {
      window.removeEventListener('mousedown', close);
      window.removeEventListener('keydown', esc);
    };
  }, [open]);
  return { open, setOpen, ref };
}

/** One choice in the new-chat popup: Claude per account, Antigravity. */
export interface ProviderOption {
  provider: Provider;
  account: string | null;
  label: string;
  sub: string;
}

export function providerOptions(accounts: AccountView[], agy: boolean): ProviderOption[] {
  return [
    ...(accounts.length ? accounts : [{ dir: '', label: 'Standard', email: null, isDefault: true, effort: null }]).map((a) => ({
      provider: 'claude' as const,
      // The account is always named, so "Claude · Standard" doesn't fall back to the project's account.
      account: a.dir || null,
      label: accounts.length > 1 ? `Claude · ${a.label}` : 'Claude',
      sub: a.email ?? 'Claude Code',
    })),
    ...(agy ? [{ provider: 'agy' as const, account: null, label: 'Antigravity', sub: 'Google · Gemini, Claude, GPT-OSS' }] : []),
  ];
}

/**
 * The popup: first the provider (Claude per account, Antigravity), then the model (and how long it
 * thinks). Used for a new chat and for continuing a chat with another provider.
 */
export function ProviderDialog({
  agy,
  accounts,
  title,
  note,
  current,
  onPick,
  onClose,
}: {
  agy: boolean;
  accounts: AccountView[];
  title: string;
  note?: string;
  current: NewChatChoice | null;
  onPick: (c: NewChatChoice) => void;
  onClose: () => void;
}) {
  const models = useModels();
  const [step, setStep] = useState<ProviderOption | null>(null);
  const [claudeEffort, setClaudeEffort] = usePersisted<string | null>('otter.claudeEffort', null);
  const options = providerOptions(accounts, agy);
  const sel = current ? options.find((o) => o.provider === current.provider && (o.account ?? null) === (current.account ?? null)) : null;

  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  return (
    <div className="dialog-scrim" onClick={onClose}>
      <div className="dialog newchat-dialog" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        {!step ? (
          <>
            <div className="dialog-title">{title}</div>
            {note && <div className="usage-empty">{note}</div>}
            <div className="provider-list">
              {options.map((o) => (
                <button key={o.provider + (o.account ?? '')} className={`provider-card${o === sel ? ' sel' : ''}`} onClick={() => setStep(o)}>
                  <span className="provider-icon">
                    <ProviderIcon provider={o.provider} size={18} />
                  </span>
                  <span className="provider-text">
                    <span className="provider-name">{o.label}</span>
                    <span className="provider-sub">{o.sub}</span>
                  </span>
                  <ChevronRight size={16} className="provider-go" />
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <div className="dialog-title">
              <button className="icon-btn dialog-back" onClick={() => setStep(null)} aria-label="Zurück">
                <ChevronLeft size={18} />
              </button>
              {step.label}
            </div>
            <div className="newchat-models">
              <ModelList
                provider={step.provider}
                models={models}
                current={current && current.provider === step.provider && (current.account ?? null) === step.account ? current : null}
                onPick={(next) => onPick({ ...next, account: step.account })}
                claudeEffort={claudeEffort}
                onClaudeEffort={setClaudeEffort}
                effortDefault={(accounts.find((a) => a.dir === step.account) ?? accounts.find((a) => a.isDefault))?.effort ?? null}
              />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * New chat: on the left your last choice as text (one click starts it), on the right a "+" that opens
 * the provider/model popup. Picking a model starts the chat and becomes the new last choice.
 */
export function NewChatButton({
  agy,
  accounts,
  big,
  disabled,
  onStart,
}: {
  agy: boolean;
  accounts: AccountView[];
  big?: boolean;
  disabled?: boolean;
  onStart: (c: NewChatChoice) => void;
}) {
  const models = useModels();
  const [choice, setChoice] = usePersisted<NewChatChoice>('otter.newChat', { provider: 'claude', model: null, account: null });
  const c: NewChatChoice = choice.provider === 'agy' && !agy ? { provider: 'claude', model: null, account: null } : choice;
  const [open, setOpen] = useState(false);
  const options = providerOptions(accounts, agy);
  const current = options.find((o) => o.provider === c.provider && (o.account ?? null) === (c.account ?? null)) ?? options[0];
  const text = [current.label, c.model ? choiceLabel(c, models) : null, c.provider === 'claude' && c.effort ? EFFORT_LABEL[c.effort] : null].filter(Boolean).join(' · ');

  return (
    <div className={`newchat${big ? ' big' : ''}`}>
      <button className={`btn ${big ? 'big' : 'small'} primary newchat-main`} disabled={disabled} onClick={() => onStart(c)} title={`Neuer Chat: ${text}`}>
        <ProviderIcon provider={c.provider} size={big ? 18 : 15} />
        <span className="newchat-label">{text}</span>
      </button>
      <button className={`btn ${big ? 'big' : 'small'} primary newchat-more`} disabled={disabled} onClick={() => setOpen(true)} aria-label="Neuer Chat mit …" title="Neuer Chat mit anderem Anbieter oder Modell">
        <Plus size={big ? 18 : 15} />
      </button>
      {open && (
        <ProviderDialog
          agy={agy}
          accounts={accounts}
          title="Neuer Chat mit …"
          current={c}
          onClose={() => setOpen(false)}
          onPick={(next) => {
            setChoice(next);
            setOpen(false);
            onStart(next);
          }}
        />
      )}
    </div>
  );
}

/**
 * The models of this tab's provider and its Denktiefe; picking switches the running session.
 * Claude: a model with /model, the slider with /effort (both at once). Antigravity: model and level are
 * one id, so a change restarts it on the same conversation.
 */
export function ModelSwitchList({ tab, onDone }: { tab: TabView; onDone?: () => void }) {
  const models = useModels();
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const provider: Provider = tab.kind === 'agy' ? 'agy' : 'claude';
  const busy = tab.status === 'working' || tab.status === 'waiting';
  const [agyPref, setAgyPref] = usePersisted<string>('otter.agyEffort', 'medium');
  const curAgyEffort = provider === 'agy' ? effortOf(models?.agy.find((m) => m.id === tab.modelId)?.label ?? tab.model ?? '') : null;
  const [agyLevel, setAgyLevel] = useState<string>(curAgyEffort ?? agyPref);
  useEffect(() => setPicked(null), [tab.modelId]);
  useEffect(() => {
    if (curAgyEffort) setAgyLevel(curAgyEffort);
  }, [curAgyEffort]);

  if (!models) return <div className="model-empty">Lädt …</div>;
  const rows: Row[] = provider === 'agy' ? grouped(models.agy) : models.claude.map((m) => ({ base: m.label, variants: [{ effort: '', m }] }));
  const selId = picked ?? tab.modelId;
  const curRow = rows.find((r) => r.variants.some((v) => v.m.id === tab.modelId)) ?? null;

  const switchTo = (id: string) => {
    if (busy || id === tab.modelId) return onDone?.();
    setError(null);
    setPicked(id);
    api
      .setModel(tab.id, id)
      .then(() => onDone?.())
      .catch((err) => {
        setPicked(null);
        setError(err.message);
      });
  };

  // Antigravity: the slider picks the level; the current model takes it only with a restart.
  const agyLevels = provider === 'agy' ? unionLevels(rows) : [];
  const agyTarget = provider === 'agy' && curRow && levelsOf(curRow).includes(agyLevel) ? variantFor(curRow, agyLevel).m.id : null;

  return (
    <div className="picker">
      {busy && <div className="picker-note">Arbeitet gerade. Wechseln geht danach.</div>}
      <SectionHead>Modell</SectionHead>
      <div className="model-cards">
        {!tab.modelId && <ModelCard name="Standard" sub={provider === 'claude' ? 'Voreinstellung von Claude Code' : 'Voreinstellung von Antigravity'} sel={!picked} onClick={() => onDone?.()} />}
        {rows.map((row) => {
          if (provider === 'claude') {
            const m = row.variants[0].m;
            return <ModelCard key={m.id} name={shortName(m.label)} sub={strengthOf(m.label, m.hint)} sel={selId === m.id} disabled={busy} onClick={() => switchTo(m.id)} />;
          }
          const v = variantFor(row, agyLevel);
          const only = v.effort && v.effort !== agyLevel ? `nur ${EFFORT_LABEL[v.effort] ?? v.effort}` : null;
          return (
            <ModelCard
              key={row.base}
              name={row.base}
              sub={[strengthOf(row.base), only].filter(Boolean).join(' · ') || null}
              sel={row.variants.some((x) => x.m.id === selId)}
              disabled={busy}
              onClick={() => switchTo(row.variants.some((x) => x.m.id === tab.modelId) && !levelsOf(row).includes(agyLevel) ? tab.modelId! : v.m.id)}
              title={v.m.label}
            />
          );
        })}
      </div>
      {provider === 'claude' ? (
        <EffortSlider
          value={tab.effort}
          fallback={tab.effortDefault}
          levels={CLAUDE_EFFORTS}
          disabled={busy}
          onChange={(e) => {
            setError(null);
            return api.setEffort(tab.id, e).catch((err) => {
              setError(err.message);
              throw err;
            });
          }}
        />
      ) : (
        agyLevels.length > 1 && (
          <>
            <EffortSlider
              value={agyLevel}
              levels={agyLevels}
              supported={curRow ? levelsOf(curRow) : undefined}
              disabled={busy}
              onChange={(e) => {
                setAgyLevel(e);
                setAgyPref(e);
              }}
            />
            {agyTarget && agyTarget !== tab.modelId && (
              <button className="copy-btn primary picker-apply" disabled={busy} onClick={() => switchTo(agyTarget)}>
                Übernehmen, Antigravity startet kurz neu
              </button>
            )}
          </>
        )
      )}
      {error && <div className="mode-error">{error}</div>}
    </div>
  );
}

export function modelLabel(tab: TabView, models: Record<Provider, ModelChoice[]> | null) {
  const provider: Provider = tab.kind === 'agy' ? 'agy' : 'claude';
  return shortName(tab.model ?? (tab.modelId ? models?.[provider].find((m) => m.id === tab.modelId)?.label : null) ?? 'Standard');
}

/** "Opus 5.5" and "Hoch" for the composer's button (Antigravity's level comes from its model's name). */
function tabLabels(tab: TabView, models: Record<Provider, ModelChoice[]> | null) {
  const label = modelLabel(tab, models);
  if (tab.kind === 'agy') {
    const e = effortOf(label);
    return { model: label.replace(EFFORT_SUFFIX, ''), effort: e ? EFFORT_LABEL[e] ?? e : null };
  }
  const effort = tab.effort ?? tab.effortDefault;
  return { model: label, effort: effort ? EFFORT_LABEL[effort] ?? effort : null };
}

/** In the chat box next to the mode: model and Denktiefe of this session, and switching them. */
export function ModelMenu({ tab }: { tab: TabView }) {
  const models = useModels();
  const { open, setOpen, ref } = usePopover();
  const busy = tab.status === 'working' || tab.status === 'waiting';
  const l = tabLabels(tab, models);
  return (
    <div className="model-switch" ref={ref}>
      <button
        className={`mode-btn${open ? ' on' : ''}`}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        title={busy ? 'Modell und Denktiefe ändern geht, wenn die Sitzung nicht arbeitet' : 'Modell und Denktiefe'}
      >
        <Cpu size={14} />
        <span className="mode-btn-label">
          {l.model}
          {l.effort && <span className="mode-btn-sub"> · {l.effort}</span>}
        </span>
        <ChevronDown size={13} />
      </button>
      {open && (
        <div className="model-pop" role="dialog" aria-label="Modell und Denktiefe">
          <ModelSwitchList tab={tab} onDone={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}

/** Short words for the mode switch in the phone sheet. */
const MODE_SHORT: Record<string, string> = { default: 'Fragt', acceptEdits: 'Bearbeiten', plan: 'Plan', auto: 'Auto' };
/** The same, as it reads after model and level on the phone's button ("Opus 5.5 · Hoch · Auto"). */
const MODE_PILL: Record<string, string> = { default: 'Fragt nach', acceptEdits: 'Bearbeiten', plan: 'Plan', auto: 'Auto', bypass: 'Ohne Rückfragen' };

/**
 * Phone: one button naming model, Denktiefe and mode instead of two menus. It opens a bottom sheet:
 * the models as cards, the Denktiefe slider, the mode as one 4-way switch. Everything applies at once
 * (Antigravity asks before its restart).
 */
export function ComposerSheet({ tab }: { tab: TabView }) {
  const models = useModels();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [modeBusy, setModeBusy] = useState(false);

  const setMode = async (id: string) => {
    setModeBusy(true);
    setError(null);
    try {
      await api.setMode(tab.id, id as any);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setModeBusy(false);
    }
  };
  const mode = modeOf(tab);
  const ModeIcon = mode?.icon ?? Settings;
  const l = tabLabels(tab, models);
  const modeText = MODE_PILL[tab.mode ?? 'default'] ?? mode?.label ?? 'Modus';

  return (
    <>
      <button className={`sheet-btn${open ? ' on' : ''}`} onClick={() => setOpen(!open)} aria-label="Modell, Denktiefe und Modus" title={[l.model, l.effort, modeText].filter(Boolean).join(' · ')}>
        <ModeIcon size={15} />
        <span className="sheet-btn-label">
          {l.model}
          {l.effort && ` · ${l.effort}`}
          <span className="sheet-btn-mode"> · {modeText}</span>
        </span>
        <ChevronDown size={14} />
      </button>
      {open &&
        createPortal(
          <BottomSheet onClose={() => setOpen(false)}>
            <div className="picker sheet-picker">
              <ModelSwitchList tab={tab} />
              <SectionHead>Modus</SectionHead>
              <div className="seg modes">
                {MODES.map((m) => (
                  <button key={m.id} className={m.id === tab.mode ? 'on' : ''} disabled={modeBusy} onClick={() => setMode(m.id)}>
                    <m.icon size={16} />
                    <span>{MODE_SHORT[m.id] ?? m.label}</span>
                  </button>
                ))}
              </div>
              {mode?.hint && <div className="sheet-hint">{mode.hint}</div>}
              {error && <div className="mode-error">{error}</div>}
            </div>
          </BottomSheet>,
          document.body,
        )}
    </>
  );
}
