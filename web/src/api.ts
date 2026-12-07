import { useEffect, useState } from 'react';
import type {
  SlashCommand,
  AppPref,
  AppsView,
  AppState,
  Changes,
  Chat,
  ChatSortPlan,
  ChatSortProject,
  CompareMode,
  Conversation,
  DirEntry,
  EventMsg,
  FileContent,
  FileDiff,
  PermissionMode,
  Suggestion,
  FolderListing,
  FolderRoot,
  TabView,
  ModelChoice,
  Provider,
  Settings,
  SettingsView,
  VoiceView,
  Rhythm,
} from '../../shared/types';

/** Fires "changes" (detail = projectId) when files in a watched project changed. */
export const fileChanges = new EventTarget();

/** Re-runs `load` whenever the project's files change. */
export function useOnFileChange(projectId: string, load: () => void) {
  useEffect(() => {
    const on = (e: Event) => (e as CustomEvent).detail === projectId && load();
    fileChanges.addEventListener('changes', on);
    return () => fileChanges.removeEventListener('changes', on);
  }, [projectId, load]);
}

async function call<T = any>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || res.statusText);
  return json as T;
}

async function putImage(url: string, file: File) {
  const res = await fetch(url, { method: 'PUT', headers: { 'content-type': file.type || 'application/octet-stream' }, body: file });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || res.statusText);
}

/** Opens the file picker for one picture. */
export function pickImage(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/svg+xml,image/png,image/jpeg,image/webp,image/gif,image/x-icon,.ico';
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

export const api = {
  apps: (fresh = false) => call<AppsView>('GET', `/api/apps${fresh ? '?fresh=1' : ''}`),
  appPref: (id: string, pref: AppPref) => call('POST', '/api/apps/pref', { id, ...pref }),
  appAdd: (url: string) => call<{ id: string }>('POST', '/api/apps/manual', { url }),
  appRemove: (id: string) => call('POST', '/api/apps/manual/remove', { id }),
  appShare: (device: string, port: number) => call('POST', '/api/apps/share', { device, port }),
  appUnshare: (device: string, id: string) => call('POST', '/api/apps/unshare', { device, id }),
  /** Adds an Otterdeck in the tailnet by its address (one that was not found by itself). */
  setServer: (url: string) => call('POST', '/api/server', { url }),
  /** Sets up the Claude key on a server machine (a setup-token tab in this project). */
  connectServer: (projectId: string, machine: string) => call<{ tabId: string }>('POST', '/api/server/connect', { projectId, machine }),
  handOff: (tabId: string, prompt: string, machine: string) => call('POST', `/api/tabs/${tabId}/handoff`, { prompt, machine }),
  bringBack: (id: string) => call<{ tabId: string | null; conflict: boolean; branch: string }>('POST', '/api/handoffs/return', { id }),
  setRemote: (enabled: boolean) => call('POST', '/api/remote', { enabled }),
  settings: () => call<SettingsView>('GET', '/api/settings'),
  saveSettings: (patch: Partial<Settings> & { recheck?: boolean }) => call<SettingsView>('POST', '/api/settings', patch),
  checkUpdate: () => call<SettingsView>('POST', '/api/updates/check'),
  installUpdate: () => call<SettingsView>('POST', '/api/updates/install'),
  setProjectIcon: (id: string, file: File) => putImage(`/api/projects/${id}/icon`, file),
  clearProjectIcon: (id: string) => call('DELETE', `/api/projects/${id}/icon`),
  setGroupIcon: (name: string, file: File) => putImage(`/api/groups/icon?name=${encodeURIComponent(name)}`, file),
  clearGroupIcon: (name: string) => call('DELETE', `/api/groups/icon?name=${encodeURIComponent(name)}`),
  addProject: (path: string) => call<{ id: string }>('POST', '/api/projects', { path }),
  createProject: (parent: string, name: string, git: boolean) => call<{ id: string }>('POST', '/api/projects', { create: true, parent, name, git }),
  cloneProject: (url: string, parent: string) => call<{ id: string }>('POST', '/api/projects', { clone: true, url, parent }),
  freeChats: () => call<{ id: string }>('POST', '/api/projects/free'),
  renameGroup: (from: string, to: string) => call('POST', '/api/groups', { from, to }),
  updateProject: (id: string, patch: { name?: string | null; pinned?: boolean; account?: string | null; group?: string | null }) =>
    call('PATCH', `/api/projects/${id}`, patch),
  removeProject: (id: string) => call('DELETE', `/api/projects/${id}`),
  reveal: (id: string) => call('POST', `/api/projects/${id}/reveal`, {}),
  conversations: (id: string) => call<Conversation[]>('GET', `/api/projects/${id}/conversations`),
  suggestions: () => call<Suggestion[]>('GET', '/api/suggestions'),
  /** Recent chats; archived = only the archived ones (otherwise they are left out). */
  chats: (archived = false) => call<Chat[]>('GET', archived ? '/api/chats?archived=1' : '/api/chats'),
  archiveChat: (sessionId: string, archived: boolean) => call('POST', '/api/chats/archive', { sessionId, archived }),
  /** Removes the chat from this computer for good. */
  deleteChat: (sessionId: string) => call('POST', '/api/chats/delete', { sessionId }),
  /** Claude suggests projects for the recent chats (takes up to a few minutes). */
  sortChats: () => call<ChatSortPlan>('POST', '/api/chats/sort'),
  applyChatSort: (parent: string, projects: ChatSortProject[]) =>
    call<{ projects: number; copied: number; errors: string[] }>('POST', '/api/chats/sort/apply', { parent, projects }),
  attachChat: (chat: Chat, projectId: string, open = false) =>
    call<{ copied: boolean; tabId: string | null }>('POST', '/api/chats/attach', {
      account: chat.account,
      dir: chat.dir,
      sessionId: chat.sessionId,
      projectId,
      open,
    }),
  folder: (path: string) => call<FolderListing>('GET', `/api/fs/folder?path=${encodeURIComponent(path)}`),
  folderRoots: () => call<FolderRoot[]>('GET', '/api/fs/roots'),
  schedule: {
    create: (s: ScheduleInput) => call<{ id: string }>('POST', '/api/schedules', s),
    update: (id: string, s: Partial<ScheduleInput>) => call<{ id: string }>('PUT', `/api/schedules/${id}`, s),
    remove: (id: string) => call('DELETE', `/api/schedules/${id}`),
    run: (id: string) => call<{ tabId: string | null }>('POST', `/api/schedules/${id}/run`),
  },
  newTab: (
    projectId: string,
    kind: 'claude' | 'agy' | 'shell',
    resume?: string,
    prompt?: string,
    account?: string,
    model?: string | null,
    effort?: string | null,
  ) => call<{ id: string }>('POST', '/api/tabs', { projectId, kind, resume, prompt, account, model: model ?? undefined, effort: effort ?? undefined }),
  continueWith: (id: string, c: { provider: string; model: string | null; account?: string | null; effort?: string | null }) =>
    call<{ id: string; file: string }>('POST', `/api/tabs/${id}/continue`, c),
  setEffort: (id: string, effort: string) => call('POST', `/api/tabs/${id}/effort`, { effort }),
  models: () => call<Record<Provider, ModelChoice[]>>('GET', '/api/models'),
  setModel: (id: string, model: string) => call('POST', `/api/tabs/${id}/model`, { model }),
  sendToTab: (id: string, text: string, lead?: string) => call('POST', `/api/tabs/${id}/send`, { text, lead }),
  commands: (projectId: string, tabId: string) => call<SlashCommand[]>('GET', `/api/projects/${projectId}/commands?tab=${tabId}`),
  btw: (tabId: string, question: string) => call<{ answer: string }>('POST', `/api/tabs/${tabId}/btw`, { question }),
  voice: () => call<VoiceView>('GET', '/api/voice'),
  setVoiceLanguage: (language: string) => call<VoiceView>('POST', '/api/voice/language', { language }),
  setVoiceDevice: (id: string) => call<VoiceView>('POST', '/api/voice/device', { id }),
  typeToTab: (id: string, text: string) => call('POST', `/api/tabs/${id}/type`, { text }),
  uploadUrl: (path: string) => '/api/uploads/file?path=' + encodeURIComponent(path),
  /** A local picture Claude shows (server allows only images in projects, uploads and temp). */
  imageUrl: (path: string) => '/api/files/image?path=' + encodeURIComponent(path),
  /** The n-th image in a tool result of this tab's conversation. */
  toolImageUrl: (tabId: string, ref: string, n: number) => `/api/tabs/${tabId}/tool-image?use=${encodeURIComponent(ref)}&n=${n}`,
  setMode: (id: string, mode: PermissionMode) => call('POST', '/api/tabs/' + id + '/mode', { mode }),
  /** Uploads a file or picture from the chat box; the server keeps it where Claude may read it. */
  upload: async (file: File) => {
    const res = await fetch('/api/uploads?name=' + encodeURIComponent(file.name || 'Bild.png'), { method: 'POST', body: file });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(json.error || res.statusText);
    return json as { path: string; name: string; size: number };
  },
  /** Something dropped on the desktop window, by path: folders are reported, files copied when asked. */
  uploadPath: (path: string, copy: boolean) =>
    call<{ dir: boolean; path: string; name: string; size?: number }>('POST', '/api/uploads/path', { path, copy }),
  choose: (id: string, n: number, text?: string) => call('POST', '/api/tabs/' + id + '/choose', { n, text }),
  keyToTab: (id: string, key: 'allow' | 'deny' | 'stop') => call('POST', `/api/tabs/${id}/key`, { key }),
  loginCode: (id: string, code: string) => call('POST', `/api/tabs/${id}/login`, { code }),
  goStep: (id: string, to: number) => call('POST', `/api/tabs/${id}/step`, { to }),
  changes: (id: string, mode: CompareMode) => call<Changes>('GET', `/api/projects/${id}/changes?mode=${mode}`),
  diff: (id: string, path: string, mode: CompareMode) => call<FileDiff>('GET', `/api/projects/${id}/diff?mode=${mode}&path=${encodeURIComponent(path)}`),
  files: (id: string, path: string) => call<DirEntry[]>('GET', `/api/projects/${id}/files?path=${encodeURIComponent(path)}`),
  file: (id: string, path: string) => call<FileContent>('GET', `/api/projects/${id}/file?path=${encodeURIComponent(path)}`),
  rawUrl: (id: string, path: string) => `/api/projects/${id}/raw?path=${encodeURIComponent(path)}`,
  restart: (cont?: { tab: string; prompt: string }, now = false) => call('POST', '/api/restart', { ...(cont ?? {}), now }),
  closeTab: (id: string) => call('DELETE', `/api/tabs/${id}`),
  restartTab: (id: string, fresh = false) => call('POST', `/api/tabs/${id}/restart`, { fresh }),
  seen: (id: string) => call('POST', `/api/tabs/${id}/seen`, {}),
};

const wsUrl = (path: string) => `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`;
export const termUrl = (tab: string) => wsUrl(`/ws/term?tab=${encodeURIComponent(tab)}`);
export const chatUrl = (tab: string) => wsUrl(`/ws/chat?tab=${encodeURIComponent(tab)}`);

let firstVersion: string | null = null;

/** Live app state, pushed by the server. Reconnects on its own. */
export function useAppState() {
  const [state, setState] = useState<AppState | null>(null);
  const [connected, setConnected] = useState(true);
  useEffect(() => {
    let ws: WebSocket | null = null;
    let stop = false;
    let retry: number | undefined;
    const open = () => {
      ws = new WebSocket(wsUrl('/ws/events'));
      ws.onopen = () => setConnected(true);
      ws.onmessage = (e) => {
        const msg = JSON.parse(e.data) as EventMsg;
        if (msg.t === 'state') {
          // A restarted server with new code: load the matching UI.
          if (firstVersion && msg.state.version !== firstVersion) return location.reload();
          firstVersion ??= msg.state.version;
          setState(msg.state);
        } else if (msg.t === 'changes') fileChanges.dispatchEvent(new CustomEvent('changes', { detail: msg.projectId }));
        else if (msg.t === 'toast') window.dispatchEvent(new CustomEvent('otter:toast', { detail: msg.text }));
      };
      ws.onclose = () => {
        if (stop) return;
        setConnected(false);
        retry = window.setTimeout(open, 1000);
      };
    };
    open();
    return () => {
      stop = true;
      clearTimeout(retry);
      ws?.close();
    };
  }, []);
  return { state, connected };
}

// ---------- helpers ----------

export type Attention = 'waiting' | 'working' | 'done' | null;

/** The most urgent thing about a set of tabs. */
export function attentionOf(tabs: TabView[]): Attention {
  if (tabs.some((t) => t.status === 'waiting')) return 'waiting';
  if (tabs.some((t) => t.status === 'working')) return 'working';
  if (tabs.some((t) => t.status === 'done' && t.unseen)) return 'done';
  return null;
}

export function timeAgo(ms: number, now = Date.now()) {
  const s = Math.max(0, (now - ms) / 1000);
  if (s < 60) return 'gerade eben';
  const m = Math.round(s / 60);
  if (m < 60) return `vor ${m} Min.`;
  const h = Math.round(m / 60);
  if (h < 24) return `vor ${h} Std.`;
  const d = Math.round(h / 24);
  if (d === 1) return 'gestern';
  if (d < 7) return `vor ${d} Tagen`;
  return new Date(ms).toLocaleDateString('de-DE', { day: 'numeric', month: 'short' });
}

/**
 * The page runs inside the Otterdeck desktop app (it opens the page with ?shell=desktop). Kept for
 * the session, so it stays true after reloads; the parameter itself is taken out of the address.
 */
export const IN_DESKTOP = (() => {
  try {
    const q = new URLSearchParams(location.search);
    if (q.get('shell') === 'desktop') {
      sessionStorage.setItem('otter.shell', 'desktop');
      q.delete('shell');
      history.replaceState(null, '', location.pathname + (q.size ? '?' + q : '') + location.hash);
    }
    return sessionStorage.getItem('otter.shell') === 'desktop';
  } catch {
    return false;
  }
})();

export function usePersisted<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as T) : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {}
  }, [key, value]);
  return [value, setValue] as const;
}

export interface ScheduleInput {
  projectId: string;
  name: string;
  prompt: string;
  rhythm: Rhythm;
  account: string | null;
  model: string | null;
  enabled: boolean;
}
