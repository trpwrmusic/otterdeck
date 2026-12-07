// Types shared between the Otterdeck server and the web UI.

/** An AI provider Otterdeck can run: Claude Code or the Antigravity CLI. */
export type Provider = 'claude' | 'agy';

/** A model to pick for a new chat or to switch to in a running one. */
export interface ModelChoice {
  provider: Provider;
  /** What goes to --model / /model. */
  id: string;
  label: string;
  hint?: string;
}

/** claude = Claude Code, agy = Antigravity CLI (Google), shell = PowerShell/bash. */
export type TabKind = 'claude' | 'agy' | 'shell';

/**
 * dormant  – remembered from an earlier run, nothing is running yet (starts when opened)
 * starting – process launched, Claude has not reported its session yet
 * ready    – Claude is idle at its prompt / shell is running
 * working  – Claude is busy with a turn
 * waiting  – Claude needs you (permission prompt or question)
 * done     – Claude finished a turn
 * exited   – the process ended
 */
export type TabStatus = 'dormant' | 'starting' | 'ready' | 'working' | 'waiting' | 'done' | 'exited';

/** default = asks before acting · acceptEdits = edits allowed · plan = plans only · auto = decides itself · bypass = never asks */
export type PermissionMode = 'default' | 'acceptEdits' | 'plan' | 'auto' | 'bypass';

/** A dialog Claude shows in the terminal right now (read from the screen). */
export interface PromptView {
  kind: 'permission' | 'question';
  /** Permission: the tool line ("Bash command"); question: its short header ("Farbe"). */
  title: string | null;
  /** Permission: what it wants to run or change, as shown. */
  detail: string | null;
  question: string;
  /**
   * n = position in the list (the cursor moves through them in this order). checked: multiple choice
   * box state. action: the unnumbered "Submit" under a multiple-choice list (goes on).
   */
  options: { n: number; label: string; description: string; checked?: boolean; action?: boolean }[];
  /** The option the cursor is on. */
  selected: number;
  /** Number of the "Type something." option, if the question takes free text. */
  freeText: number | null;
  /** Several options can be ticked (Enter ticks, "Submit" goes on). */
  multi?: boolean;
  /** Several questions in a row: their short headers, answered ones done. */
  steps?: { label: string; done: boolean }[];
  /** The active tab of those: index into steps, steps.length = the review page (null = unknown). */
  stepAt?: number | null;
  /** The last page of several questions: what you answered, before it is sent. */
  review?: { question: string; answer: string }[];
}

export interface TabView {
  id: string;
  projectId: string;
  kind: TabKind;
  title: string;
  status: TabStatus;
  /** What Claude is doing right now, in plain words ("Liest server.ts"). */
  activity: string | null;
  /** What Claude is asking while status is "waiting". */
  question: string | null;
  /** The dialog on screen while waiting, with its options. */
  prompt: PromptView | null;
  /** Claude Code shows its sign-in link (login with a subscription): open it, paste the code back. */
  login: { url: string; code: boolean } | null;
  /** Claude Code's suggestion for your next message (Tab takes it), null when there is none. */
  suggestion: string | null;
  /** Claude Code's permission mode as its footer shows it (null = not seen yet). */
  mode: PermissionMode | null;
  /** Model the session runs with, as the CLI shows it (e.g. "Opus 5.5", "Gemini 4 Argon (Medium)"). */
  model: string | null;
  /** Model id it was started with or switched to (null = the CLI's default). */
  modelId: string | null;
  /** Claude's thinking effort set from Otterdeck (null = the account's setting). */
  effort: string | null;
  /** The account's saved effortLevel, shown as "Standard" when the chat has none of its own. */
  effortDefault: string | null;
  /** The prompt that started the current or last turn. */
  lastPrompt: string | null;
  /** Claude's last reply, shortened. */
  lastMessage: string | null;
  /** A finished turn you have not looked at yet. */
  unseen: boolean;
  claudeSessionId: string | null;
  /** Claude config dir this tab runs with (Claude tabs only). */
  account: string | null;
  exitCode: number | null;
  /** When the status last changed (ms). */
  changedAt: number;
  /** When the conversation last moved: its transcript's time, else the last status change (ms). */
  activeAt: number;
}

export interface ProjectView {
  id: string;
  path: string;
  /** Custom name, if set. */
  name: string | null;
  displayName: string;
  pinned: boolean;
  lastUsed: number;
  /** Newest chat transcript in this project, any account (ms), or null without chats. */
  lastChat: number | null;
  branch: string | null;
  exists: boolean;
  /** Group it belongs to, e.g. "Bäckerei" for the app and the website (null = on its own). */
  group: string | null;
  /** Account new Claude chats in this project start with (null = default account). Existing chats keep their own. */
  account: string | null;
  /** "Freie Chats" (chats without a project, in the home folder). */
  free: boolean;
  /** Changes whenever the icon changes (part of the icon URL, so the picture refreshes); null = none. */
  icon: string | null;
}

/** A task this Otterdeck handed to another machine, as it sees it. */
export interface HandoffView {
  id: string;
  projectId: string;
  title: string;
  prompt: string;
  createdAt: number;
  /** Status of the Claude tab over there (null = unknown, machine not reachable). */
  status: TabStatus | string | null;
  question: string | null;
  serverTabId: string;
  serverProjectId: string;
  /** Where it runs. */
  machineId: string;
  machineName: string;
  url: string | null;
}

/** A Claude or Antigravity session on another machine. */
export interface RemoteSession {
  id: string;
  projectId: string;
  /** Project name over there. */
  project: string;
  title: string;
  kind: 'claude' | 'agy';
  status: string;
  /** The question while it waits, what it does while it works. */
  detail: string | null;
  unseen: boolean;
}

/**
 * An Otterdeck in the tailnet: this one (self) or another PC, laptop or server of the same Tailscale
 * user. Found by itself (machines.ts).
 */
export interface MachineView {
  /** Tailnet host name, e.g. laptop.tail1234.ts.net. */
  id: string;
  /** Device name in Tailscale, e.g. "laptop" or "homeserver". */
  name: string;
  /** Address of its Otterdeck in the tailnet (null: this one is not published there). */
  url: string | null;
  kind: 'pc' | 'server';
  self: boolean;
  online: boolean | null;
  /** Last time it answered. */
  seenAt: number;
  /** Takes handed-over tasks (newer Otterdeck). */
  takesTasks: boolean;
  /** Server: when the long-lived Claude key was sent there (null = not yet). */
  tokenAt: number | null;
  /** Its Claude and Antigravity sessions, from its last answer. */
  sessions: RemoteSession[];
}

/** Phone access over Tailscale. */
export interface RemoteView {
  installed: boolean;
  running: boolean;
  /** tailscale serve publishes Otterdeck in the tailnet. */
  enabled: boolean;
  url: string | null;
  owner: string | null;
  error: string | null;
  /** Devices that have Otterdeck open over the tailnet right now. */
  devices: { name: string; since: number }[];
}

export interface UsageWindow {
  key: string;
  /** e.g. "Aktuelle Sitzung", "Woche, alle Modelle" */
  label: string;
  percent: number;
  resetsAt: number | null;
}

/** Plan usage limits of one account, as last reported by a Claude session (status line). */
export interface UsageView {
  account: string;
  /** When it was reported (ms). */
  at: number;
  windows: UsageWindow[];
}

export interface AccountView {
  /** Absolute config dir. */
  dir: string;
  label: string;
  email: string | null;
  isDefault: boolean;
  /** effortLevel saved in the account's settings.json (what a chat without its own level uses). */
  effort: string | null;
}

export interface AppState {
  projects: ProjectView[];
  tabs: TabView[];
  accounts: AccountView[];
  /** Group name → icon version for groups that have an own icon. */
  groupIcons: Record<string, string>;
  usage: UsageView[];
  remote: RemoteView;
  /** All Otterdecks in the tailnet, this one first; empty while no other one is known. */
  machines: MachineView[];
  /** Tasks this Otterdeck handed to another machine and has not taken back yet. */
  handoffs: HandoffView[];
  /** This Otterdeck is itself a server (Linux, OTTER_SERVER=1). */
  serverMode: boolean;
  /** The Antigravity CLI (agy) is installed: tabs with Google's agent next to Claude. */
  agy: boolean;
  /** Path separator and home folder of the machine Otterdeck runs on (folder fields). */
  sep: string;
  home: string;
  /** This window is the remote page (phone), not the PC. */
  isRemote?: boolean;
  /** Code version the server runs; the window reloads when it changes. */
  version: string;
  /** available: newer code on disk · pending: restart waits for Claude to finish */
  update: { available: boolean; pending: boolean };
  /** The first-start setup still has to be shown. */
  setup: boolean;
  /** File changes in a chat start unfolded (setting). */
  editsOpen: boolean;
  /** A newer release: found (latest) or downloaded and waiting for the restart (ready). */
  release: { latest: string | null; ready: string | null; busy: 'downloading' | 'installing' | null; progress: number | null; error: string | null } | null;
  /** Installed plugins (<data>/plugins), shown in the sidebar. */
  plugins: PluginView[];
  /** Scheduled runs (Geplante Läufe). */
  schedules: ScheduleView[];
}

/** When a schedule runs; every kind is turned into a 5-field cron expression. */
export interface Rhythm {
  kind: 'daily' | 'weekdays' | 'weekly' | 'hourly' | 'cron';
  /** HH:MM for daily, weekdays, weekly. */
  time?: string;
  /** 0 = Sonntag … 6 = Samstag (weekly). */
  weekday?: number;
  /** Minute of the hour (hourly). */
  minute?: number;
  /** Own cron expression (kind cron). */
  cron?: string;
}

/** started: run opened a tab · caughtUp: missed run made up after the start · skipped: last run still working · error */
export interface ScheduleStatus {
  kind: 'started' | 'caughtUp' | 'manual' | 'skipped' | 'error';
  note?: string;
}

export interface ScheduleView {
  id: string;
  projectId: string;
  name: string;
  prompt: string;
  rhythm: Rhythm;
  cron: string;
  /** The rhythm in words ("Werktags um 08:00"). */
  label: string;
  account: string | null;
  model: string | null;
  enabled: boolean;
  nextRunAt: number | null;
  lastRunAt: number | null;
  lastTabId: string | null;
  lastStatus: ScheduleStatus | null;
  /** The cron expression can't be read. */
  invalid: string | null;
}

export interface PluginView {
  id: string;
  name: string;
  /** A lucide icon name in kebab case, e.g. graduation-cap. */
  icon: string;
  description: string;
  version: string;
  /** Why the plugin cannot be opened (missing or broken plugin.json, no index.html). */
  error: string | null;
  hasServer: boolean;
  /** A tab in each project's side panel: its title and page (gets ?project=<id>&focus=<…>). */
  panel: { title: string; page: string } | null;
  /** Adds results to the search: server.mjs answers GET search (see PluginSearchItem). */
  search: boolean;
}

/** One search result of a plugin (its server.mjs, GET search?q=…). */
export interface PluginSearchItem {
  id: string;
  title: string;
  hint?: string;
  /** Opens this project with the plugin's panel; focus goes to the panel page as ?focus=. */
  projectId?: string | null;
  focus?: string;
  /** Without a project: opened in the browser. */
  url?: string | null;
}

export interface Suggestion {
  path: string;
  name: string;
  lastUsed: number;
  /** Current git branch, when the folder is a git repository. */
  branch?: string | null;
  /** The folder has an icon file (served by /api/fs/icon). */
  icon?: boolean;
}

/** One subfolder in the folder browser of "Projekt hinzufügen". */
export interface FolderEntry {
  name: string;
  path: string;
  git: boolean;
  branch: string | null;
  /** Id of the Otterdeck project in this folder, if there is one. */
  project: string | null;
}

/** GET /api/fs/folder: a folder and its subfolders. */
export interface FolderListing {
  path: string;
  name: string;
  parent: string | null;
  git: boolean;
  branch: string | null;
  project: string | null;
  icon: boolean;
  entries: FolderEntry[];
  /** More subfolders than listed. */
  truncated: boolean;
}

/** Quick places in the folder browser. */
export interface FolderRoot {
  kind: 'home' | 'desktop' | 'docs' | 'dev' | 'drive';
  label: string;
  path: string;
}

export interface Conversation {
  sessionId: string;
  title: string;
  updatedAt: number;
  /** Claude config dir the chat belongs to ("agy" for Antigravity). */
  account: string;
  /** Which CLI it came from (missing = Claude). */
  provider?: 'claude' | 'agy';
}

/** A past conversation anywhere on this computer. */
export interface Chat {
  sessionId: string;
  title: string;
  updatedAt: number;
  /** Claude config dir the transcript lives in. */
  account: string;
  /** Claude Code's folder name for it (inside <account>/projects). */
  dir: string;
  /** Folder Claude ran in. */
  cwd: string | null;
  /** Otterdeck project with that folder, if any. */
  projectId: string | null;
}

/** One project Claude suggests when it sorts your recent chats (setup, settings). */
export interface ChatSortProject {
  name: string;
  /** Group for related projects, e.g. app and website of one customer. */
  group: string | null;
  /** Existing folder; null = a new folder named like the project inside the plan's parent. */
  folder: string | null;
  /** Already an Otterdeck project. */
  projectId: string | null;
  /** All its chats; those from another folder are copied into the project. */
  chats: Chat[];
}

export interface ChatSortPlan {
  projects: ChatSortProject[];
  /** Where new folders go. */
  parent: string;
  /** How many chats Claude looked at. */
  looked: number;
}

// ---------- changes panel ----------

/** head = since the last commit · base = everything this branch changed compared to main */
export type CompareMode = 'head' | 'base';

export interface ChangedFile {
  path: string;
  oldPath?: string;
  status: 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'conflict';
  added: number;
  removed: number;
  binary: boolean;
}

export interface Changes {
  isRepo: boolean;
  branch: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  /** Branch used for mode "base" (e.g. origin/main). */
  base: string | null;
  mode: CompareMode;
  files: ChangedFile[];
  added: number;
  removed: number;
}

export interface DiffLine {
  t: '+' | '-' | ' ';
  text: string;
  old?: number;
  new?: number;
}

export interface DiffHunk {
  oldStart: number;
  newStart: number;
  /** Function or section name git shows after @@. */
  header: string;
  lines: DiffLine[];
}

export interface FileDiff {
  path: string;
  binary: boolean;
  tooLarge: boolean;
  hunks: DiffHunk[];
}

export interface DirEntry {
  name: string;
  dir: boolean;
  /** Usually generated or installed (node_modules, dist …). */
  quiet: boolean;
}

export interface FileContent {
  path: string;
  text: string | null;
  binary: boolean;
  tooLarge: boolean;
  size: number;
}

// ---------- chat view ----------

export interface ToolResult {
  text: string;
  error: boolean;
  images: number;
  /** The tool call's id when the result holds images (they load from /api/tabs/:id/tool-image). */
  ref?: string;
}

/** A subagent Claude started (Agent/Task tool): what it does right now, read from its own transcript. */
export interface AgentRun {
  type: string;
  description: string;
  /** Claude Code marked it finished (a background agent finishes long after its tool call). */
  done: boolean;
  /** The newest steps (tool calls) of the subagent. */
  steps: { name: string; summary: string; error: boolean }[];
  /** All steps so far, also the ones no longer in `steps`. */
  total: number;
  /** Its latest words (short), e.g. what it says it is doing. */
  said: string | null;
  /** When its transcript last changed (ms), so a finished one can tell how long it ran. */
  lastAt?: number;
}

/** One thing in the chat, built from Claude's transcript. Same id = same thing (updates replace it). */
export type ChatItem =
  /**
   * Your message. queued: sent while Claude was working – 'waiting' in Claude Code's queue, or 'read'
   * (Claude took it in during its turn). gone: it became a normal message (shown as that instead).
   */
  | { id: string; k: 'user'; text: string; images: number; at: number; queued?: 'waiting' | 'read'; gone?: boolean }
  | { id: string; k: 'text'; text: string; at: number }
  | { id: string; k: 'thinking'; text: string; at: number }
  | { id: string; k: 'tool'; name: string; summary: string; input: Record<string, unknown>; result: ToolResult | null; at: number; agent?: AgentRun }
  | { id: string; k: 'note'; text: string; at: number }
  /** A command run with "!" (Claude Code's bash mode): Claude sees it and its output. out = null while it runs. */
  | { id: string; k: 'shell'; cmd: string; out: string | null; err: string; at: number };

export type ChatServerMsg =
  /** older: cursor for the items before these (a long chat), null when they are all there. */
  | { t: 'reset'; items: ChatItem[]; older: string | null }
  | { t: 'upsert'; items: ChatItem[] }
  /** Answer to ChatClientMsg "older": items to put in front, and the next cursor. */
  | { t: 'older'; items: ChatItem[]; cursor: string | null; asked: string }
  | VoiceServerMsg;

/** Something to type after "/" in the chat box. */
export interface SlashCommand {
  name: string;
  description: string;
  source: 'eingebaut' | 'Skill' | 'Projekt' | 'Eigener Befehl';
  /** What goes after it, e.g. "<Frage>". */
  args?: string;
  /** When it is used (skills, own commands); only where their description says so clearly. */
  when?: string;
  /** Claude Code shows its result as a dialog in the terminal, not in the chat. */
  terminal?: boolean;
}

/** Messages from the chat view on /ws/chat */
export type ChatClientMsg = { t: 'older'; cursor: string } | { t: 'voice'; action: 'start' | 'stop' | 'cancel' };

/** Claude Code's dictation in a tab (on this computer), as the chat window sees it. */
export type VoiceServerMsg =
  | { t: 'voice'; state: 'starting' | 'idle' }
  /** text: what Claude Code has understood so far; level: its meter, 0 to 7 (-1: none shown). */
  | { t: 'voice'; state: 'listening'; text: string; level: number }
  | { t: 'voice'; state: 'transcribing'; text: string }
  | { t: 'voice'; state: 'done'; text: string }
  | { t: 'voice'; state: 'error'; error: string };

export interface VoiceDevice {
  id: string;
  name: string;
  isDefault: boolean;
}

export interface VoiceView {
  /** Dictation language (Claude Code's codes: de, en, …). */
  language: string;
  languages: { code: string; label: string }[];
  /** Microphones of the computer Otterdeck runs on (only for a window on that computer; null otherwise or unknown). */
  devices: VoiceDevice[] | null;
}

/** Messages on /ws/events */
export type EventMsg = { t: 'state'; state: AppState } | { t: 'changes'; projectId: string } | { t: 'toast'; text: string };

/** Messages on /ws/term */
export type TermClientMsg =
  | { t: 'in'; d: string }
  | { t: 'resize'; cols: number; rows: number };

export type TermServerMsg =
  | { t: 'snapshot'; d: string }
  | { t: 'out'; d: string }
  | { t: 'exit'; code: number | null };

// ---------- settings ----------

export interface Settings {
  /** The first-start setup was finished (or skipped). */
  setupDone: boolean;
  /** desktop: with a window, on your own computer · server: no window, reached over Tailscale */
  role: 'desktop' | 'server';
  port: number;
  openWindow: boolean;
  /** Start with Windows (a shortcut in the Startup folder). */
  autostart: boolean;
  /** HTTPS port of the tailnet address; 0 = automatic (443, on a server 4747). */
  servePort: number;
  /** Empty = found automatically. */
  tailscaleCli: string;
  tailscaleSocket: string;
  tailnetProxy: string;
  claudeBin: string;
  claudeArgs: string;
  shellBin: string;
  agyBin: string;
  /** Every project's Claude memory is linked to the one of the home folder. */
  sharedMemory: boolean;
  taskDir: string;
  /** Look for a new release now and then. */
  updateCheck: boolean;
  /** File changes in a chat start unfolded. */
  editsOpen: boolean;
  /** Chats started here also show up in the Claude desktop app (Code). */
  desktopChats: boolean;
}
export type SettingsKey = keyof Settings;

export interface UpdateView {
  /** release: installed from a release, updates itself · git: a checkout (git pull) */
  install: 'release' | 'git' | 'other';
  version: string;
  latest: string | null;
  checkedAt: number | null;
  /** Release notes of the newer version. */
  notes: string | null;
  busy: 'checking' | 'downloading' | 'installing' | null;
  /** Share of the download done (0 to 1) while downloading, null when the size is unknown. */
  progress: number | null;
  /** A newer version is installed and starts with the next restart. */
  ready: string | null;
  error: string | null;
}

export interface SettingsView {
  values: Settings;
  /** Fixed by an environment variable (name), not editable here. */
  fixed: Partial<Record<SettingsKey, string>>;
  /** Saved, but only active after a restart. */
  restart: SettingsKey[];
  /** What "automatic" found, to show next to empty fields. */
  found: { claude: string | null; claudeVersion: string | null; shell: string; tailscale: string | null; agy: string | null; taskDir: string };
  platform: string;
  dataDir: string;
  update: UpdateView;
}

// ---------- apps in the tailnet (server/apps.ts) ----------

/** A web app running on one of your devices: a `tailscale serve` entry, an open port or one you added. */
export interface AppEntry {
  /** Stable id: derived from the URL. */
  id: string;
  /** Where it opens, e.g. https://homeserver.tail….ts.net:8790/ */
  url: string;
  /** The device it runs on (tailnet host name, e.g. homeserver). */
  device: string;
  port: number | null;
  /** serve: published with `tailscale serve`; port: listens on all interfaces; local: only on that device; manual: added by you. */
  source: 'serve' | 'port' | 'local' | 'manual';
  /** Where serve forwards to, e.g. http://127.0.0.1:8791. */
  target: string | null;
  /** The page's <title> (or the name you gave it, see AppPref). */
  title: string | null;
  /** Absolute URL of its icon, if the page names one. */
  icon: string | null;
  /** Reachable from the internet through Tailscale Funnel. */
  funnel: boolean;
  /** Answered the last check; null = not checked yet. */
  reachable: boolean | null;
  status: number | null;
  /** May be shown inside Otterdeck (no X-Frame-Options / frame-ancestors against it). */
  framable: boolean;
  /** The program behind it (node, python …) and the folder it runs from, when known. */
  process: string | null;
  folder: string | null;
  /** The Otterdeck project that folder belongs to (on this device). */
  projectId: string | null;
  firstSeen: number;
  lastSeen: number;
}

export interface AppPref {
  name?: string;
  hidden?: boolean;
  pinned?: boolean;
}

export interface AppsDevice {
  /** Tailnet host name. */
  name: string;
  /** e.g. homeserver.tail….ts.net */
  host: string;
  os: string;
  self: boolean;
  online: boolean;
  /** Its Otterdeck: answers with apps (yes), too old for apps (old), none found (no). */
  otterdeck: 'yes' | 'old' | 'no';
  url: string | null;
}

export interface AppsView {
  apps: AppEntry[];
  devices: AppsDevice[];
  prefs: Record<string, AppPref>;
  scannedAt: number;
}

/** What one Otterdeck reports about its own device (GET /api/apps/local). */
export interface AppsLocal {
  device: string;
  host: string | null;
  os: string;
  apps: AppEntry[];
}
