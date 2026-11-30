import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, CircleAlert, CircleCheck } from 'lucide-react';
import type { ChatItem } from '../../../shared/types';
import { usePersisted } from '../api';
import { iconFor } from './ToolCard';

type Tool = Extract<ChatItem, { k: 'tool' }>;

interface Entry {
  tool: Tool;
  live: boolean;
  error: boolean;
  description: string;
  type: string;
  /** What it is doing right now (or did last). */
  step: { name: string; summary: string } | null;
  total: number;
  lastAt: number;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

function entryOf(tool: Tool, running: boolean): Entry {
  const a = tool.agent;
  // A background agent's call answers at once; until its own transcript shows up it counts as running.
  const launched = !!tool.result && /^Async agent launched/i.test(tool.result.text);
  const live = a ? !a.done : running && (!tool.result || launched);
  const last = a?.steps.at(-1);
  return {
    tool,
    live,
    error: !!tool.result?.error,
    description: a?.description || str(tool.input.description) || 'Agent',
    type: a?.type || str(tool.input.subagent_type),
    step: last ? { name: last.name, summary: last.summary } : a?.said ? { name: '', summary: a.said } : null,
    total: a?.total ?? 0,
    lastAt: a?.lastAt ?? tool.at,
  };
}

function duration(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}:${String(s % 60).padStart(2, '0')} min`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The subagents of this chat, gathered right above the input: one compact line while they run,
 * opened a list with what each one is doing. A tap on an entry jumps to its card in the chat.
 */
export function AgentTray({ items, running, busy }: { items: ChatItem[]; running: boolean; busy: boolean }) {
  const [open, setOpen] = usePersisted('otter.agentTray.open', false);
  const seen = useRef(new Set<string>());
  const [linger, setLinger] = useState(false);
  const [now, setNow] = useState(Date.now());

  const { live, done } = useMemo(() => {
    // The current turn starts with your newest message.
    let start = 0;
    items.forEach((it, i) => {
      if (it.k === 'user' && !it.queued && !it.gone) start = i;
    });
    const live: Entry[] = [];
    const done: Entry[] = [];
    items.forEach((it, i) => {
      if (it.k !== 'tool' || (it.name !== 'Agent' && it.name !== 'Task')) return;
      const e = entryOf(it, running);
      if (e.live) live.push(e);
      // Finished: the ones of this turn, and background ones that were running while the tray showed.
      else if (i > start || seen.current.has(it.id)) done.push(e);
    });
    return { live, done };
  }, [items, running]);

  // When the last one finishes after Claude's turn (a background agent), the tray stays a moment.
  const prevLive = useRef(live.length);
  useEffect(() => {
    const was = prevLive.current;
    prevLive.current = live.length;
    if (was > 0 && live.length === 0) {
      setLinger(true);
      const t = window.setTimeout(() => setLinger(false), 6000);
      return () => window.clearTimeout(t);
    }
    if (live.length > 0) setLinger(false);
  }, [live.length]);

  const visible = live.length > 0 || (done.length > 0 && (busy || linger));
  useEffect(() => {
    if (!visible) seen.current.clear();
    else for (const e of live) seen.current.add(e.tool.id);
  }, [visible, live]);

  // Running times tick while the list is open.
  useEffect(() => {
    if (!open || !live.length) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [open, live.length]);

  // Growing tray: keep the chat at its end if it was there (the list shrinks the chat area).
  const box = useRef<HTMLDivElement>(null);
  const lastH = useRef(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) {
      lastH.current = 0;
      return;
    }
    const scroller = el.closest('.chat')?.querySelector<HTMLElement>('.chat-scroll');
    const keep = () => {
      const h = el.offsetHeight;
      const dh = h - lastH.current;
      lastH.current = h;
      if (!scroller || dh <= 0) return;
      const gap = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
      if (gap - dh < 60) scroller.scrollTop = scroller.scrollHeight;
    };
    keep();
    const ro = new ResizeObserver(keep);
    ro.observe(el);
    return () => ro.disconnect();
  }, [visible]);

  if (!visible) return null;

  const entries = [...live, ...done].sort((x, y) => x.tool.at - y.tool.at);
  // Collapsed, the line names what the most recently active one is doing.
  const newest = live.length ? live.reduce((x, y) => (y.lastAt > x.lastAt ? y : x)) : null;
  const errors = done.filter((e) => e.error).length;

  const jump = (id: string) => {
    const card = document.querySelector<HTMLElement>(`[data-agent="${CSS.escape(id)}"]`);
    if (!card) return;
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    card.classList.remove('flash');
    void card.offsetWidth;
    card.classList.add('flash');
    window.setTimeout(() => card.classList.remove('flash'), 1400);
    // Phone: the open list covers much of the chat.
    if (window.matchMedia('(max-width: 760px)').matches) setOpen(false);
  };

  return (
    <div ref={box} className={`agent-tray${open ? ' open' : ''}${live.length ? ' live' : ''}`}>
      <button className="tray-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        {live.length ? (
          <span className="mark working" style={{ width: 14, height: 14 }} />
        ) : errors ? (
          <CircleAlert size={15} className="tray-err" />
        ) : (
          <CircleCheck size={15} className="tray-ok" />
        )}
        <span className="tray-title">
          {live.length ? count(live.length, 'Subagent läuft', 'Subagents laufen') : count(done.length, 'Subagent fertig', 'Subagents fertig')}
        </span>
        {live.length > 0 && done.length > 0 && <span className="tray-sub">{done.length} fertig</span>}
        {!open && newest?.step && (
          <span className="tray-now">
            {live.length > 1 && <b>{newest.description}: </b>}
            {newest.step.summary}
          </span>
        )}
        <span className="tray-dots" aria-hidden>
          {entries.slice(0, 8).map((e) => (
            <i key={e.tool.id} className={e.live ? 'live' : e.error ? 'error' : 'done'} />
          ))}
        </span>
        <ChevronRight size={14} className={`chev${open ? ' rot' : ''}`} />
      </button>
      {open && (
        <div className="tray-list">
          {entries.map((e) => {
            const Icon = e.step?.name ? iconFor(e.step.name) : null;
            return (
              <button key={e.tool.id} className={`tray-item${e.live ? ' live' : ''}${e.error ? ' error' : ''}`} onClick={() => jump(e.tool.id)} title="Im Chat zeigen">
                <span className="tray-icon">
                  {e.live ? (
                    <span className="mark working" style={{ width: 13, height: 13 }} />
                  ) : e.error ? (
                    <CircleAlert size={14} />
                  ) : (
                    <CircleCheck size={14} />
                  )}
                </span>
                <span className="tray-main">
                  <span className="tray-line">
                    <span className="tray-desc">{e.description}</span>
                    {e.type && e.type !== 'general-purpose' && <span className="agent-type">{e.type}</span>}
                  </span>
                  <span className="tray-step">
                    {e.live ? (
                      e.step ? (
                        <>
                          {Icon && <Icon size={12} />}
                          <span>{e.step.summary}</span>
                        </>
                      ) : (
                        <span>Startet …</span>
                      )
                    ) : (
                      <span>
                        {e.error ? 'Fehlgeschlagen' : 'Fertig'}
                        {e.total > 0 && ` nach ${count(e.total, 'Schritt', 'Schritten')}`}
                      </span>
                    )}
                  </span>
                </span>
                <span className="tray-time">{duration((e.live ? now : e.lastAt) - e.tool.at)}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
