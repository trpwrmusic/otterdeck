import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, Brain, CheckCheck, ChevronRight, Clock, Sparkles, FileText, ImageIcon, MessageCircleQuestion, Plus, Square, SquareTerminal, X } from 'lucide-react';
import type { ChatClientMsg, ChatItem, ChatServerMsg, SlashCommand, TabView } from '../../../shared/types';
import { api, chatUrl, usePersisted } from '../api';
import { handleCopyClick, renderMarkdown } from './markdown';
import { ChatTab, useImageViewer } from './ImageViewer';
import { ShellCard } from './ShellCard';
import { AgentCard, EditCard, isEdit, StepRow, TodoCard } from './ToolCard';
import { AgentTray } from './AgentTray';
import { LoginCard, PromptCard } from './PromptCard';
import { formatSize, ModeMenu, type Attachment } from './Composer';
import { ComposerSheet, ModelMenu } from '../ModelPicker';
import { useVoice, VoiceBar, VoiceButton, VoiceLive } from './Voice';

type Tool = Extract<ChatItem, { k: 'tool' }>;
/** Phone-sized window (same breakpoint as responsive.css). */
function useNarrow() {
  const q = '(max-width: 760px)';
  const [narrow, setNarrow] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setNarrow(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return narrow;
}

type Block =
  | { k: 'item'; item: ChatItem }
  | { k: 'steps'; tools: Tool[] }
  | { k: 'edit'; tool: Tool }
  | { k: 'todo'; tool: Tool }
  | { k: 'agent'; tool: Tool };

/** Groups runs of small steps; edits and the newest task list stand on their own. */
/** A message's words for comparing: line-break backslashes and spacing don't count. */
const loose = (s: string) => s.replace(/\\\r?\n/g, '\n').replace(/\s+/g, ' ').trim();

/** Your messages (queued ones too; a queue entry Claude took is replaced by the message) and "!" commands. */
const countMine = (items: ChatItem[]) => items.filter((i) => (i.k === 'user' && !i.gone) || i.k === 'shell').length;

function toBlocks(items: ChatItem[]): Block[] {
  const lastTodo = [...items].reverse().find((i) => i.k === 'tool' && i.name === 'TodoWrite')?.id;
  const out: Block[] = [];
  for (const item of items) {
    if (item.k === 'user' && item.gone) continue; // shown as the normal message it became
    if (item.k === 'tool') {
      if (isEdit(item)) out.push({ k: 'edit', tool: item });
      else if (item.name === 'Agent' || item.name === 'Task') out.push({ k: 'agent', tool: item });
      else if (item.name === 'TodoWrite') {
        if (item.id === lastTodo) out.push({ k: 'todo', tool: item });
      } else {
        const last = out.at(-1);
        if (last?.k === 'steps') last.tools.push(item);
        else out.push({ k: 'steps', tools: [item] });
      }
    } else out.push({ k: 'item', item });
  }
  return out;
}

function Steps({ tools, running }: { tools: Tool[]; running: boolean }) {
  const [all, setAll] = useState(false);
  const hidden = all ? 0 : Math.max(0, tools.length - 3);
  return (
    <div className="steps">
      {hidden > 0 && (
        <button className="steps-more" onClick={() => setAll(true)}>
          {hidden === 1 ? '1 weiterer Schritt' : `${hidden} weitere Schritte`}
        </button>
      )}
      {tools.slice(hidden).map((t) => (
        <StepRow key={t.id} tool={t} running={running} />
      ))}
    </div>
  );
}

function Thinking({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={`thinking${open ? ' open' : ''}`}>
      <button onClick={() => setOpen(!open)}>
        <Brain size={14} /> Gedanken <ChevronRight size={13} className={`chev${open ? ' rot' : ''}`} />
      </button>
      {open && <div className="md quiet" dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} />}
    </div>
  );
}

/** Your message; attachments Otterdeck listed under "Anhänge:" show as small cards. */
function UserText({ text }: { text: string }) {
  const at = text.lastIndexOf('\n\nAnhänge:\n');
  if (at < 0) return <>{text}</>;
  const words = text.slice(0, at);
  const paths = text
    .slice(at + 11)
    .split('\n')
    .map((l) => l.replace(/^- /, '').trim())
    .filter(Boolean);
  return (
    <>
      {words}
      <span className="bubble-files">
        {paths.map((p) => {
          const name = p.split(/[\\/]/).pop()!.replace(/^[0-9a-f]{12}-/, '');
          const image = /\.(png|jpe?g|gif|webp)$/i.test(p);
          return (
            <span key={p} className="bubble-file" title={p}>
              {image ? <img src={api.uploadUrl(p)} alt="" /> : <FileText size={14} />}
              <span>{name}</span>
            </span>
          );
        })}
      </span>
    </>
  );
}

interface Props {
  tab: TabView;
  /** This window is not on the computer Otterdeck runs on (phone over Tailscale). */
  remote?: boolean;
  onShowTerminal: () => void;
}

export function ChatView({ tab, remote = false, onShowTerminal }: Props) {
  const [items, setItems] = useState<ChatItem[]>([]);
  /** A long chat: cursor for the part before what is shown (loaded when you scroll to the top). */
  const [older, setOlder] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const askedOlder = useRef<string | null>(null);
  const chatWs = useRef<WebSocket | null>(null);
  /** Scroll height and position before older items went in front, to keep your place. */
  const keepScroll = useRef<{ height: number; top: number } | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [draft, setDraft] = usePersisted(`otter.draft.${tab.id}`, '');
  // Bash mode like in Claude Code: a "!" typed first turns the box purple and disappears into the
  // prompt sign; Backspace on an empty box or Esc leaves it.
  const [shellMode, setShellMode] = useState(false);
  /** Sent but not yet in the transcript; shown right away. */
  const [pending, setPending] = useState<string[]>([]);
  /** How many of your messages the transcript had when each pending one was sent. */
  const pendingBase = useRef(new Map<string, number>());
  const scroller = useRef<HTMLDivElement>(null);
  const imageViewer = useImageViewer(scroller);
  const stick = useRef(true);
  const input = useRef<HTMLTextAreaElement>(null);
  const narrow = useNarrow();
  const [commands, setCommands] = useState<SlashCommand[]>([]);
  /** "/btw": the side question of each tab and its answer (not part of the conversation). */
  const [btw, setBtw] = useState<Record<string, { q: string; a: string | null; err: string | null; at: number }>>({});
  const slashBox = useRef<HTMLDivElement>(null);
  const [slashSel, setSlashSel] = useState(0);
  const [slashClosed, setSlashClosed] = useState(false);
  const voiceMsg = useRef<(msg: Extract<ChatServerMsg, { t: 'voice' }>) => void>(() => {});

  useEffect(() => {
    // Slash commands are Claude Code's; agy has its own set.
    if (tab.kind === 'claude') api.commands(tab.projectId, tab.id).then(setCommands).catch(() => {});
  }, [tab.projectId, tab.id]);

  // "/" at the start, no space yet: suggest commands and skills.
  const slashQuery = !shellMode && /^\/[^\s]*$/.test(draft) && !slashClosed ? draft.slice(1).toLowerCase() : null;
  const slashList = useMemo(() => {
    if (slashQuery === null) return [];
    const starts = commands.filter((c) => c.name.toLowerCase().startsWith(slashQuery));
    const contains = commands.filter((c) => !c.name.toLowerCase().startsWith(slashQuery) && c.name.toLowerCase().includes(slashQuery));
    return [...starts, ...contains].slice(0, 40);
  }, [commands, slashQuery]);
  useEffect(() => setSlashSel(0), [slashQuery]);
  // The menu scrolls: keep the chosen one in view (arrow keys).
  useEffect(() => {
    slashBox.current?.querySelector('.slash-item.sel')?.scrollIntoView({ block: 'nearest' });
  }, [slashSel, slashList]);
  useEffect(() => {
    if (!draft.startsWith('/')) setSlashClosed(false);
  }, [draft]);
  const pickSlash = (name: string) => {
    setDraft(`/${name} `);
    input.current?.focus();
  };

  useEffect(() => {
    let ws: WebSocket | null = null;
    let closed = false;
    let retry: number | undefined;
    const map = new Map<string, ChatItem>();
    let order: string[] = [];
    const connect = () => {
      ws = new WebSocket(chatUrl(tab.id));
      chatWs.current = ws;
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data) as ChatServerMsg;
        if (msg.t === 'voice') return voiceMsg.current(msg);
        if (msg.t === 'older') {
          if (msg.asked !== askedOlder.current) return; // from before a reset
          askedOlder.current = null;
          const front = msg.items.filter((it) => !map.has(it.id));
          for (const it of front) map.set(it.id, it);
          order = [...front.map((it) => it.id), ...order];
          // Your messages waiting to show up are counted against all of yours: the older ones don't count.
          const added = countMine(front);
          if (added) for (const [k, v] of pendingBase.current) pendingBase.current.set(k, v + added);
          const el = scroller.current;
          if (el && front.length) keepScroll.current = { height: el.scrollHeight, top: el.scrollTop };
          setOlder(msg.cursor);
          setLoadingOlder(false);
          setItems(order.map((id) => map.get(id)!));
          return;
        }
        if (msg.t === 'reset') {
          map.clear();
          order = [];
          askedOlder.current = null;
          setOlder(msg.older);
          setLoadingOlder(false);
        }
        for (const it of msg.items) {
          if (!map.has(it.id)) order.push(it.id);
          map.set(it.id, it);
        }
        setItems(order.map((id) => map.get(id)!));
        setLoaded(true);
      };
      ws.onclose = (e) => {
        if (closed || e.code === 4404) return;
        retry = window.setTimeout(connect, 1000);
      };
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(retry);
      chatWs.current = null;
      ws?.close();
    };
  }, [tab.id]);

  // Drop optimistic messages once Claude's transcript has them. Claude Code may store a long
  // message a little differently (spacing, parts marked as pasted, cut off here), so the words are
  // compared loosely, and a pending message also goes once a newer message of yours shows up.
  useEffect(() => {
    if (!pending.length) return;
    const sent = items.flatMap((i) =>
      // Slash commands (/login, /model …) come back as a note, not as your message.
      i.k === 'user' ? [loose(i.text)] : i.k === 'shell' ? [loose('!' + i.cmd)] : i.k === 'note' ? [loose(i.text)] : [],
    );
    const has = (p: string) => {
      const w = loose(p);
      return sent.some((s) => s === w || (s.endsWith('…') && w.startsWith(s.slice(0, -1).trim())));
    };
    const mine = countMine(items);
    let taken = 0;
    const left = pending.filter((p) => {
      const base = pendingBase.current.get(p) ?? mine;
      if (has(p) || mine - base - taken > 0) {
        taken++;
        pendingBase.current.delete(p);
        return false;
      }
      return true;
    });
    if (left.length !== pending.length) setPending(left);
  }, [items, pending]);

  // Stay at the bottom while new things arrive, unless you scrolled up. Older items put in front
  // keep what you were reading in place.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const keep = keepScroll.current;
    keepScroll.current = null;
    if (keep) el.scrollTop = keep.top + (el.scrollHeight - keep.height);
    else if (stick.current) el.scrollTop = el.scrollHeight;
  }, [items, pending, tab.status, tab.question]);

  /** Near the top of a long chat: ask for the part before it. */
  const loadOlder = () => {
    const ws = chatWs.current;
    if (!older || askedOlder.current || ws?.readyState !== WebSocket.OPEN) return;
    askedOlder.current = older;
    setLoadingOlder(true);
    ws.send(JSON.stringify({ t: 'older', cursor: older } satisfies ChatClientMsg));
  };
  // Also when what is there doesn't fill the view yet, or you are already at the top.
  useEffect(() => {
    const el = scroller.current;
    if (el && older && !loadingOlder && el.scrollTop < 600) loadOlder();
  }, [older, loadingOlder, items]);

  // Desktop: the chat opens ready to type. Phone/tablet: no focus, or the keyboard pops up every
  // time a chat is opened (touch screens without a mouse).
  useEffect(() => {
    if (window.matchMedia('(hover: none) and (pointer: coarse)').matches) return;
    input.current?.focus();
  }, [tab.id]);

  // The box grows with what you type (wrapped lines too) and only scrolls past its max-height
  // (CSS: 240px on the desktop, less on a phone so the chat stays visible above the keyboard).
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    // Empty: one line. (Measuring then would count a wrapped placeholder as content.)
    if (!draft) {
      el.style.height = '';
      el.classList.remove('scroll');
      return;
    }
    const max = parseFloat(getComputedStyle(el).maxHeight) || 240;
    el.style.height = 'auto';
    const h = Math.min(el.scrollHeight, max);
    el.style.height = `${h}px`;
    el.classList.toggle('scroll', el.scrollHeight > max);
  }, [draft, narrow]);

  const blocks = useMemo(() => toBlocks(items), [items]);
  const lastText = useMemo(() => blocks.reduce((at, b, i) => (b.k === 'item' && b.item.k === 'text' ? i : at), -1), [blocks]);
  // The newest block is a tool: if it has no result yet it spins in the step list already.
  const lastBlock = blocks.at(-1);
  const lastTool = lastBlock?.k === 'steps' ? lastBlock.tools.at(-1) : lastBlock?.k === 'edit' || lastBlock?.k === 'todo' || lastBlock?.k === 'agent' ? lastBlock.tool : null;
  const lastIsTool = !!lastTool;
  const openTool = !!lastTool && !lastTool.result;
  const running = tab.status === 'working';
  const alive = !['exited', 'dormant'].includes(tab.status);

  // ---------- attachments ----------
  const [files, setFiles] = useState<Attachment[]>([]);
  const [dropping, setDropping] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const uploading = files.some((f) => f.uploading);

  const addFiles = (list: FileList | File[]) => {
    for (const file of Array.from(list)) {
      const key = `${file.name}-${file.size}-${Math.random()}`;
      const preview = file.type.startsWith('image/') ? URL.createObjectURL(file) : null;
      setFiles((fs) => [...fs, { key, name: file.name || 'Bild.png', size: file.size, preview, path: null, uploading: true, error: null }]);
      api
        .upload(file)
        .then((r) => setFiles((fs) => fs.map((f) => (f.key === key ? { ...f, path: r.path, uploading: false } : f))))
        .catch((e) => setFiles((fs) => fs.map((f) => (f.key === key ? { ...f, uploading: false, error: (e as Error).message } : f))));
    }
    input.current?.focus();
  };

  // Desktop app: files dropped from the explorer arrive by path (see desktop/src/main.rs).
  const chatRoot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onDrop = (e: Event) => {
      const { paths, x, y } = (e as CustomEvent<{ paths: string[]; x: number; y: number }>).detail;
      const at = document.elementFromPoint(x, y);
      if (!alive || !at || !chatRoot.current?.contains(at)) return;
      for (const p of paths) {
        const key = `${p}-${Math.random()}`;
        const name = p.split(/[\\/]/).pop() || 'datei';
        api
          .uploadPath(p, true)
          .then((r) => {
            if (r.dir) return;
            const preview = /\.(png|jpe?g|gif|webp)$/i.test(r.path) ? api.uploadUrl(r.path) : null;
            setFiles((fs) => [...fs, { key, name, size: r.size ?? 0, preview, path: r.path, uploading: false, error: null }]);
          })
          .catch((err) => setFiles((fs) => [...fs, { key, name, size: 0, preview: null, path: null, uploading: false, error: (err as Error).message }]));
      }
      input.current?.focus();
    };
    window.addEventListener('otter:drop-paths', onDrop);
    return () => window.removeEventListener('otter:drop-paths', onDrop);
  }, [alive]);

  /** Claude Code's suggestion for your next message, while the box is empty (Tab takes it, Enter sends it). */
  const suggestion = !shellMode && !draft && !files.length && tab.kind === 'claude' ? tab.suggestion : null;

  const send = async (override?: string) => {
    const ready = files.filter((f) => f.path);
    const words = (override ?? draft).trim();
    // A "!" command runs in Claude Code's bash mode; attachments don't belong to it.
    if (shellMode) {
      if (!words) return;
      const cmd = '!' + words;
      pendingBase.current.set(cmd, countMine(items));
      setPending((p) => [...p, cmd]);
      setDraft('');
      setShellMode(false);
      stick.current = true;
      try {
        await api.typeToTab(tab.id, cmd);
      } catch {
        setPending((p) => p.filter((x) => x !== cmd));
        setDraft(words);
        setShellMode(true);
      }
      return;
    }
    const side = tab.kind === 'claude' ? /^\/btw(?:\s+([\s\S]*))?$/.exec(words) : null;
    if (side) {
      const q = (side[1] ?? '').trim();
      if (!q) return;
      const at = Date.now();
      setBtw((m) => ({ ...m, [tab.id]: { q, a: null, err: null, at } }));
      setDraft('');
      const id = tab.id;
      // Only the newest question of a tab gets its answer shown.
      const done = (patch: { a?: string; err?: string }) =>
        setBtw((m) => (m[id]?.at === at ? { ...m, [id]: { ...m[id], a: patch.a ?? null, err: patch.err ?? null } } : m));
      api.btw(id, q).then((r) => done({ a: r.answer }), (e) => done({ err: (e as Error).message }));
      return;
    }
    if ((!words && !ready.length) || uploading) return;
    // Claude reads the attached files itself; the paths go into the message as plain text.
    const text = ready.length
      ? `${words || 'Sieh dir bitte die Anhänge an.'}\n\nAnhänge:\n${ready.map((f) => `- ${f.path}`).join('\n')}`
      : words;
    pendingBase.current.set(text, countMine(items));
    setPending((p) => [...p, text]);
    setDraft('');
    setFiles([]);
    stick.current = true;
    try {
      await api.typeToTab(tab.id, text);
      // Commands Claude Code answers with a dialog: that dialog is in the terminal.
      const cmd = /^\/([^\s]+)/.exec(text)?.[1];
      if (cmd && commands.some((c) => c.name === cmd && c.terminal)) onShowTerminal();
    } catch {
      setPending((p) => p.filter((x) => x !== text));
      setDraft(words);
      setFiles(ready);
    }
  };
  const side = btw[tab.id];
  const voice = useVoice({
    tab,
    remote,
    socket: chatWs,
    onText: (words, now) => {
      const next = draft.trim() ? draft.replace(/\s*$/, ' ') + words : words;
      if (now) void send(next);
      else {
        setDraft(next);
        requestAnimationFrame(() => input.current?.focus());
      }
    },
  });
  voiceMsg.current = voice.onServer;
  const listening = voice.state !== 'idle';
  // While it listens: Enter takes the words and sends, Esc throws them away.
  useEffect(() => {
    if (!listening) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        voice.cancel();
      } else if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        voice.stop(true);
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });

  return (
    <div
      ref={chatRoot}
      className={`chat${dropping ? ' dropping' : ''}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files') || !alive) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
        if (!dropping) setDropping(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDropping(false);
        addFiles(e.dataTransfer.files);
      }}
    >
      {dropping && <div className="drop-zone">Zum Anhängen loslassen</div>}
      <div
        className="chat-scroll"
        ref={scroller}
        onClick={(e) => {
          handleCopyClick(e);
          // Touch screens have no hover: tapping an answer shows its copy button.
          const wrap = (e.target as HTMLElement).closest('.msg-claude-wrap');
          if (wrap && !(e.target as HTMLElement).closest('[data-copy], a, button')) {
            for (const w of e.currentTarget.querySelectorAll('.msg-claude-wrap.tapped')) if (w !== wrap) w.classList.remove('tapped');
            wrap.classList.toggle('tapped');
          }
        }}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
          if (el.scrollTop < 600) loadOlder();
        }}
      >
        <div className="chat-inner">
          <ChatTab.Provider value={tab.id}>
          {older && (
            <div className="chat-older" role="status">
              <span className="mark working" style={{ width: 12, height: 12 }} /> Ältere Nachrichten werden geladen
            </div>
          )}
          {loaded && !items.length && !pending.length && (
            <div className={`chat-starting${tab.status === 'starting' ? '' : ' ready'}`} role="status">
              <span className="chat-starting-mark"><Sparkles size={22} /></span>
              <strong key={tab.status === 'starting' ? 's' : 'r'} className="chat-starting-swap">
                {tab.status === 'starting' ? 'Claude startet' : 'Claude ist bereit'}
              </strong>
              <span key={tab.status === 'starting' ? 's2' : 'r2'} className="chat-starting-sub chat-starting-swap">
                {tab.status === 'starting' ? 'Gleich kannst du loslegen' : 'Schreib Claude, was zu tun ist.'}
              </span>
              <span className="chat-starting-dots" aria-hidden><i /><i /><i /></span>
            </div>
          )}
          {blocks.map((b, i) => (
            <Fragment key={b.k === 'item' ? b.item.id : b.k === 'steps' ? b.tools[0].id : b.tool.id}>
              {b.k === 'steps' && <Steps tools={b.tools} running={running && i === blocks.length - 1} />}
              {b.k === 'edit' && <EditCard tool={b.tool} />}
              {b.k === 'todo' && <TodoCard tool={b.tool} />}
              {b.k === 'agent' && <AgentCard tool={b.tool} running={running} />}
              {b.k === 'item' && b.item.k === 'user' && (
                <div className={`msg-user${b.item.queued ? ' queued ' + b.item.queued : ''}`}>
                  <div className="bubble">
                    <UserText text={b.item.text} />
                    {b.item.images > 0 && (
                      <span className="bubble-img">
                        <ImageIcon size={13} /> {b.item.images === 1 ? 'Bild' : `${b.item.images} Bilder`}
                      </span>
                    )}
                  </div>
                  {b.item.queued && (
                    <div className="queued-note">
                      {b.item.queued === 'waiting' ? (
                        <>
                          <Clock size={12} /> Wartet, Claude liest sie beim nächsten Schritt
                        </>
                      ) : (
                        <>
                          <CheckCheck size={12} /> Während der Arbeit gelesen
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
              {b.k === 'item' && b.item.k === 'text' && (
                <div className={`msg-claude-wrap${i === lastText ? ' last' : ''}${(blocks[i + 1] ? blocks[i + 1].k === 'item' && (blocks[i + 1] as { item: ChatItem }).item.k === 'user' : pending.length > 0) ? ' before-user' : ''}`}>
                  <div className="md msg-claude" dangerouslySetInnerHTML={{ __html: renderMarkdown(b.item.text) }} />
                  <button className="copy-btn msg-copy" data-copy={encodeURIComponent(b.item.text)} title="Antwort kopieren">
                    Kopieren
                  </button>
                </div>
              )}
              {b.k === 'item' && b.item.k === 'thinking' && <Thinking text={b.item.text} />}
              {b.k === 'item' && b.item.k === 'note' && <div className="chat-note">{b.item.text}</div>}
              {b.k === 'item' && b.item.k === 'shell' && <ShellCard cmd={b.item.cmd} out={b.item.out} err={b.item.err} />}
            </Fragment>
          ))}
          {pending.map((p, i) =>
            p.startsWith('!') ? (
              <ShellCard key={`p${i}`} cmd={p.slice(1).trim()} out={null} err="" />
            ) : (
              <div className="msg-user pending" key={`p${i}`}>
                <div className="bubble">
                  <UserText text={p} />
                </div>
              </div>
            ),
          )}
          {running && !openTool && (
            <div className="chat-status">
              <span className="mark working" style={{ width: 14, height: 14 }} />
              {/* The step list already names the tool; don't repeat a finished one here. */}
              {lastIsTool || !tab.activity ? 'Denkt nach …' : tab.activity}
            </div>
          )}
          {tab.status === 'waiting' &&
            (tab.login ? (
              <LoginCard tab={tab} login={tab.login} onShowTerminal={onShowTerminal} />
            ) : tab.prompt ? (
              <PromptCard key={tab.prompt.question + tab.prompt.title} tab={tab} prompt={tab.prompt} onShowTerminal={onShowTerminal} />
            ) : (
              <div className="ask-card">
                <div className="ask-q">{tab.question ?? 'Claude braucht deine Antwort.'}</div>
                <div className="ask-actions">
                  <button className="btn quiet" onClick={onShowTerminal}>
                    <SquareTerminal size={15} /> Im Terminal antworten
                  </button>
                </div>
              </div>
            ))}
          </ChatTab.Provider>
        </div>
        {imageViewer}
      </div>

      <div className="composer-wrap">
        {slashList.length > 0 && (
          <div className="slash" role="listbox" ref={slashBox}>
            {slashList.map((c, i) => (
              <button
                key={c.name}
                className={`slash-item${i === slashSel ? ' sel' : ''}${c.when ? ' two' : ''}`}
                onMouseMove={() => setSlashSel(i)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pickSlash(c.name);
                }}
              >
                <span className="slash-line">
                  <span className="slash-name">
                    /{c.name}
                    {c.args && <span className="slash-args"> {c.args}</span>}
                  </span>
                  <span className="slash-desc">{c.description}</span>
                  <span className={`slash-src${c.terminal ? ' term' : ''}`}>
                    {c.terminal ? (
                      <>
                        <SquareTerminal size={12} /> Terminal
                      </>
                    ) : c.source === 'eingebaut' ? null : (
                      c.source
                    )}
                  </span>
                </span>
                {c.when && <span className="slash-when">{c.when}</span>}
              </button>
            ))}
          </div>
        )}
        {side && (
          <div className="btw-card" role="status">
            <div className="btw-head">
              <MessageCircleQuestion size={15} />
              <span className="btw-q">{side.q}</span>
              <button className="btw-close" title="Schließen" onClick={() => setBtw(({ [tab.id]: _, ...rest }) => rest)}>
                <X size={14} />
              </button>
            </div>
            {side.a !== null ? (
              <div className="md btw-a" dangerouslySetInnerHTML={{ __html: renderMarkdown(side.a) }} />
            ) : side.err ? (
              <div className="btw-err">{side.err}</div>
            ) : (
              <div className="btw-wait">
                <span className="mark working" style={{ width: 12, height: 12 }} /> Claude antwortet nebenbei, die Arbeit läuft weiter
              </div>
            )}
          </div>
        )}
        <AgentTray key={tab.id} items={items} running={running} busy={running || tab.status === 'waiting'} />
        {/* The text gets the full width; attach, model, mode and send sit in one slim row below it. */}
        <div
          className={`composer${shellMode ? ' shell-mode' : ''}${listening ? ' listening' : ''}`}
          onMouseDown={(e) => {
            // A click on the empty parts of the box (around the text, the gap in the row) types.
            const t = e.target as HTMLElement;
            if (t === e.currentTarget || t.classList.contains('composer-text') || t.classList.contains('composer-gap')) {
              e.preventDefault();
              input.current?.focus();
            }
          }}
        >
          {files.length > 0 && (
            <div className="attachments">
              {files.map((f) => (
                <div key={f.key} className={`attachment${f.error ? ' error' : ''}${f.uploading ? ' uploading' : ''}`} title={f.error ?? f.path ?? f.name}>
                  {f.preview ? <img src={f.preview} alt="" /> : <FileText size={18} />}
                  <span className="att-text">
                    <span className="att-name">{f.name}</span>
                    <span className="att-meta">{f.error ? 'Fehler' : f.uploading ? 'Lädt …' : formatSize(f.size)}</span>
                  </span>
                  <button className="att-remove" onClick={() => setFiles((fs) => fs.filter((x) => x.key !== f.key))} aria-label="Entfernen">
                    <X size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
          {voice.error && (
            <div className="voice-error" role="alert">
              <span>{voice.error}</span>
              <button onClick={voice.clearError} aria-label="Schließen">
                <X size={13} />
              </button>
            </div>
          )}
          {listening && <VoiceLive voice={voice} draft={draft} />}
          {suggestion && narrow && (
            <button className="suggest-chip" onClick={() => setDraft(suggestion)} title="Vorschlag von Claude übernehmen">
              <Sparkles size={13} />
              <span>{suggestion}</span>
            </button>
          )}
          <div className="composer-text" style={listening ? { display: 'none' } : undefined}>
          {shellMode && (
            <span className="shell-bang" title="Shell-Befehl: läuft direkt, Claude liest die Ausgabe mit">
              !
            </span>
          )}
          <textarea
            ref={input}
            value={draft}
            rows={1}
            placeholder={
              !alive
                ? 'Claude läuft gerade nicht'
                : suggestion && !narrow
                  ? suggestion + '   ⇥ Tab übernimmt, Enter sendet'
                : shellMode
                  ? narrow ? 'Shell-Befehl' : 'Shell-Befehl · Claude liest die Ausgabe mit'
                  : narrow ? (tab.kind === 'agy' ? 'Nachricht' : 'Nachricht an Claude') : tab.kind === 'agy' ? 'Nachricht an Antigravity' : 'Nachricht an Claude · ! für einen Shell-Befehl'
            }
            disabled={!alive}
            onChange={(e) => {
              const v = e.target.value;
              // Bash mode ("!") is a Claude Code feature; agy sends "!" as text.
              if (!shellMode && !draft && v.startsWith('!') && tab.kind === 'claude') {
                setShellMode(true);
                setDraft(v.slice(1).replace(/^\s+/, ''));
              } else setDraft(v);
            }}
            onPaste={(e) => {
              // A screenshot or copied file in the clipboard becomes an attachment.
              const pasted = Array.from(e.clipboardData.files);
              if (pasted.length) {
                e.preventDefault();
                addFiles(pasted);
              }
            }}
            onKeyDown={(e) => {
              if (shellMode && ((e.key === 'Backspace' && !draft) || e.key === 'Escape')) {
                e.preventDefault();
                setShellMode(false);
                return;
              }
              if (slashList.length) {
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSlashSel((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + slashList.length) % slashList.length);
                  return;
                }
                if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && slashList[slashSel]?.name.toLowerCase() !== slashQuery)) {
                  e.preventDefault();
                  pickSlash(slashList[slashSel].name);
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setSlashClosed(true);
                  return;
                }
              }
              // Claude Code's suggestion: Tab puts it into the box, Enter on the empty box sends it.
              if (suggestion && e.key === 'Tab' && !e.shiftKey) {
                e.preventDefault();
                setDraft(suggestion);
                return;
              }
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send(suggestion && !draft.trim() ? suggestion : undefined);
              }
            }}
          />
          </div>
          {listening ? (
            <VoiceBar voice={voice} />
          ) : (
          <div className="composer-bar">
          {!shellMode && (
            <button className="round-btn plain" onClick={() => picker.current?.click()} disabled={!alive} title="Dateien oder Bilder hinzufügen" aria-label="Dateien oder Bilder hinzufügen">
              <Plus size={18} />
            </button>
          )}
          <input
            ref={picker}
            type="file"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files?.length) addFiles(e.target.files);
              e.target.value = '';
            }}
          />
          {narrow ? (
            <ComposerSheet tab={tab} />
          ) : (
            <>
              <ModelMenu tab={tab} />
              <ModeMenu tab={tab} />
            </>
          )}
          <span className="composer-gap" />
          {!shellMode && <VoiceButton voice={voice} disabled={!alive} narrow={narrow} />}
          {running ? (
            <button className="round-btn" onClick={() => api.keyToTab(tab.id, 'stop')} title="Anhalten (Esc)" aria-label="Anhalten">
              <Square size={14} fill="currentColor" />
            </button>
          ) : (
            <button
              className="round-btn primary"
              onClick={() => send()}
              disabled={(!draft.trim() && !files.some((f) => f.path)) || uploading || !alive}
              title="Senden (Enter)"
              aria-label="Senden"
            >
              <ArrowUp size={17} strokeWidth={2.6} />
            </button>
          )}
          </div>
          )}
        </div>
      </div>
    </div>
  );
}
