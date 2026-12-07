import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Rhythm, ScheduleStatus, TabKind } from '../shared/types.ts';
import { DATA_DIR } from './config.ts';

export interface ProjectRecord {
  id: string;
  path: string;
  name?: string;
  pinned?: boolean;
  /** Name of the group this project belongs to (Bäckerei → App, Website). */
  group?: string;
  account?: string;
  /** Own icon file in ICON_DIR (otherwise one found in the folder). */
  icon?: string;
  /** "Freie Chats": chats without a project, in the home folder (not listed among the projects). */
  free?: boolean;
  /** Set on the server: this project is a task handed over from the laptop. */
  handoff?: { id: string; base: string; from: string };
  addedAt: number;
  lastUsed: number;
}

export interface HandoffRecord {
  id: string;
  /** Laptop project it came from. */
  projectId: string;
  title: string;
  prompt: string;
  /** Commit with the state handed over (branch otter/<id>). */
  base: string;
  serverProjectId: string;
  serverTabId: string;
  createdAt: number;
  returnedAt?: number;
  /** The machine it went to (older records: the one server in data.server). */
  machineId?: string;
  machineName?: string;
  url?: string;
}

/** Another Otterdeck in the tailnet, found by machines.ts. */
export interface MachineRecord {
  /** Tailnet host name. */
  id: string;
  name: string;
  url: string;
  kind: 'pc' | 'server';
  takesTasks: boolean;
  tokenAt: number | null;
  seenAt: number;
}

export interface TabRecord {
  id: string;
  projectId: string;
  kind: TabKind;
  claudeSessionId?: string;
  /** Sent as soon as the conversation resumes after a restart ("carry on"). */
  pendingPrompt?: string;
  /** Claude config dir the session belongs to. */
  account?: string;
  /** Permission mode Claude starts in (server tasks take over the laptop's mode). */
  mode?: string;
  /** Model id (--model) the session runs with. */
  model?: string;
  /** Claude's thinking effort (--effort / /effort): low, medium, high, xhigh, max. */
  effort?: string;
  /** This tab runs `claude setup-token` (connecting a server), not a shell. */
  setupToken?: boolean;
  /** Fixed tab title (scheduled runs show the schedule's name). */
  title?: string;
  createdAt: number;
}

interface Data {
  version: 1;
  projects: ProjectRecord[];
  tabs: TabRecord[];
  /** Set once the old "last used" stamps were reset (see index.ts). */
  activityV2?: boolean;
  /** Icon file (in ICON_DIR) per group name. */
  groupIcons?: Record<string, string>;
  /** Older versions: the one server a laptop handed tasks to (now in machines). */
  server?: { url: string; tokenAt?: number };
  /** Tasks handed to another machine. */
  handoffs?: HandoffRecord[];
  /** Other Otterdecks in the tailnet (machines.ts). */
  machines?: MachineRecord[];
  /** Older versions: the laptop a server knew (now in machines). */
  laptopUrl?: string;
  /** Session ids of archived chats: Otterdeck doesn't list them (chatArchive.ts). */
  archived?: string[];
  /** Records Otterdeck wrote for the Claude desktop app, per session id (desktopSync.ts). */
  desktopRecords?: Record<string, { file: string; mtime: number }>;
  /** Scheduled runs (schedules.ts). */
  schedules?: ScheduleRecord[];
}

export interface ScheduleRecord {
  id: string;
  projectId: string;
  name: string;
  prompt: string;
  rhythm: Rhythm;
  account?: string;
  model?: string;
  enabled: boolean;
  createdAt: number;
  lastRunAt?: number;
  /** Start of the minute the last scheduled run belonged to (each minute runs once). */
  lastSlot?: number;
  lastTabId?: string;
  lastStatus?: ScheduleStatus;
}

const FILE = path.join(DATA_DIR, 'state.json');

function load(): Data {
  try {
    const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return { version: 1, projects: d.projects ?? [], tabs: d.tabs ?? [], activityV2: d.activityV2, groupIcons: d.groupIcons ?? {}, server: d.server, handoffs: d.handoffs ?? [], machines: d.machines ?? [], laptopUrl: d.laptopUrl, archived: d.archived ?? [], desktopRecords: d.desktopRecords ?? {}, schedules: d.schedules ?? [] };
  } catch {
    return { version: 1, projects: [], tabs: [] };
  }
}

export const data: Data = load();

let timer: NodeJS.Timeout | null = null;
export function save() {
  if (timer) return;
  timer = setTimeout(flush, 300);
}

export function flush() {
  if (timer) clearTimeout(timer);
  timer = null;
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, FILE);
}

export const newId = () => crypto.randomBytes(6).toString('hex');

export const samePath = (a: string, b: string) =>
  path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
