/**
 * Plugins: small web apps that live next to the projects in the sidebar.
 *
 * A plugin is a folder in <data>/plugins/<id>/ (a junction to a folder elsewhere works too) with
 *   plugin.json   { "name": "Notizen", "icon": "notebook-pen", "description": "…", "version": "1.0.0" }
 *                 optional "panel": { "title": "Aufgaben", "page": "panel.html" } adds a tab to each
 *                 project's side panel (the page gets ?project=<id>&focus=<…>), and "search": true lets
 *                 server.mjs add results to the search (GET search?q=…, a list of PluginSearchItem)
 *   index.html    the page; it loads /plugin-sdk.js and gets window.otter
 *   server.mjs    optional: export default { async handle(req, ctx) { … } } for /api/plugins/<id>/x/<path>;
 *                 ctx.projects() lists the projects, ctx.tab(id) tells how a tab is doing (status, title and
 *                 Claude's last reply), e.g. to report a result back to where the task came from
 *
 * Plugins run with the rights of Otterdeck itself (same origin, server code in this process):
 * install only what you trust, like any other program.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { PluginView } from '../shared/types.ts';
import { DATA_DIR } from './config.ts';
import { data } from './store.ts';
import { tabs } from './tabs.ts';

export const PLUGIN_DIR = path.join(DATA_DIR, 'plugins');
const PLUGIN_DATA = path.join(DATA_DIR, 'plugin-data');
fs.mkdirSync(PLUGIN_DIR, { recursive: true });

const ID = /^[a-z0-9][a-z0-9-]{0,40}$/;
const KEY = /^[a-zA-Z0-9_-]{1,64}$/;

interface Loaded extends PluginView {
  dir: string;
}

let cache: Loaded[] = [];

function readOne(id: string): Loaded | null {
  if (!ID.test(id)) return null;
  const dir = path.join(PLUGIN_DIR, id);
  let real: string;
  try {
    real = fs.realpathSync(dir);
    if (!fs.statSync(real).isDirectory()) return null;
  } catch {
    return null;
  }
  const base: Loaded = { id, name: id, icon: 'puzzle', description: '', version: '', error: null, hasServer: false, panel: null, search: false, dir: real };
  let manifest: any = null;
  try {
    const m = (manifest = JSON.parse(fs.readFileSync(path.join(real, 'plugin.json'), 'utf8')));
    base.name = typeof m.name === 'string' && m.name.trim() ? m.name.trim().slice(0, 40) : id;
    base.icon = typeof m.icon === 'string' && /^[a-z0-9-]{1,40}$/.test(m.icon) ? m.icon : 'puzzle';
    base.description = typeof m.description === 'string' ? m.description.slice(0, 200) : '';
    base.version = typeof m.version === 'string' ? m.version.slice(0, 20) : '';
  } catch (err) {
    base.error = fs.existsSync(path.join(real, 'plugin.json')) ? `plugin.json ist ungültig: ${(err as Error).message}` : 'plugin.json fehlt.';
  }
  if (!base.error && !fs.existsSync(path.join(real, 'index.html'))) base.error = 'index.html fehlt.';
  base.hasServer = fs.existsSync(path.join(real, 'server.mjs'));
  if (!base.error && manifest?.panel && typeof manifest.panel === 'object') {
    const page = typeof manifest.panel.page === 'string' && /^[\w.-]+\.html$/.test(manifest.panel.page) ? manifest.panel.page : 'panel.html';
    const title = typeof manifest.panel.title === 'string' && manifest.panel.title.trim() ? manifest.panel.title.trim().slice(0, 24) : base.name;
    if (fs.existsSync(path.join(real, page))) base.panel = { title, page };
    else base.error = `${page} fehlt (in plugin.json unter "panel" angegeben).`;
  }
  base.search = !base.error && manifest?.search === true && base.hasServer;
  return base;
}

/** Reads the plugin folder again. Returns true when the list changed. */
export function scanPlugins(): boolean {
  let ids: string[] = [];
  try {
    ids = fs.readdirSync(PLUGIN_DIR).sort();
  } catch {}
  const next = ids.map(readOne).filter((p): p is Loaded => !!p);
  const changed = JSON.stringify(next) !== JSON.stringify(cache);
  cache = next;
  return changed;
}
scanPlugins();

export const pluginViews = (): PluginView[] => cache.map(({ dir, ...v }) => v);
const plugin = (id: string) => cache.find((p) => p.id === id && !p.error) ?? null;

/** Calls back when plugins are added, removed or their plugin.json changes. */
export function watchPlugins(onChange: () => void) {
  let timer: NodeJS.Timeout | null = null;
  const later = () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => scanPlugins() && onChange(), 300);
  };
  try {
    fs.watch(PLUGIN_DIR, later);
  } catch {}
  // Junctioned folders and edits to plugin.json inside them: a cheap look every few seconds.
  setInterval(later, 5000).unref();
}

/** A file of the plugin's page; null if it does not exist or leaves the folder. */
export function pluginFile(id: string, rel: string): string | null {
  const p = plugin(id);
  if (!p) return null;
  const file = path.normalize(path.join(p.dir, rel || 'index.html'));
  if (file !== p.dir && !file.startsWith(p.dir + path.sep)) return null;
  if (path.basename(file) === 'server.mjs') return null;
  try {
    return fs.statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

// ---------- storage: one JSON document per key ----------

function storeFile(id: string, key: string) {
  if (!plugin(id)) throw new Error('Plugin fehlt.');
  if (!KEY.test(key)) throw new Error('Ungültiger Schlüssel.');
  return path.join(PLUGIN_DATA, id, `${key}.json`);
}
export function storeGet(id: string, key: string): unknown {
  const f = storeFile(id, key);
  try {
    return JSON.parse(fs.readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
}
export function storeSet(id: string, key: string, value: unknown) {
  const f = storeFile(id, key);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, f);
}

// ---------- server part ----------

export interface PluginRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  body: any;
}
export interface PluginContext {
  /** The plugin's own folder and a folder for its data. */
  pluginDir: string;
  dataDir: string;
  store: { get: (key: string) => unknown; set: (key: string, value: unknown) => void };
  /** Otterdeck's projects (without "Freie Chats"). */
  projects: () => { id: string; name: string; group: string | null; folder: string; path: string }[];
  /** A tab: its status, title and Claude's last reply in full (null while there is none). Null when the tab is closed. */
  tab: (id: string) => { id: string; projectId: string; kind: string; status: string; title: string; lastAnswer: string | null } | null;
}

const modules = new Map<string, { mtime: number; mod: any }>();

export async function callPluginServer(id: string, req: PluginRequest): Promise<{ status: number; body: unknown }> {
  const p = plugin(id);
  if (!p) return { status: 404, body: { error: 'Plugin fehlt.' } };
  const file = path.join(p.dir, 'server.mjs');
  if (!fs.existsSync(file)) return { status: 404, body: { error: 'Dieses Plugin hat keinen Server-Teil.' } };
  const mtime = fs.statSync(file).mtimeMs;
  let entry = modules.get(id);
  if (!entry || entry.mtime !== mtime) {
    // A changed server.mjs is loaded fresh, without restarting Otterdeck.
    const mod = await import(pathToFileURL(file).href + `?v=${mtime}`);
    entry = { mtime, mod: mod.default ?? mod };
    modules.set(id, entry);
  }
  if (typeof entry.mod?.handle !== 'function') return { status: 500, body: { error: 'server.mjs exportiert kein handle().' } };
  const dataDir = path.join(PLUGIN_DATA, id);
  fs.mkdirSync(dataDir, { recursive: true });
  const ctx: PluginContext = {
    pluginDir: p.dir,
    dataDir,
    store: { get: (k) => storeGet(id, k), set: (k, v) => storeSet(id, k, v) },
    projects: () =>
      data.projects
        .filter((x) => !x.free)
        .map((x) => ({ id: x.id, name: x.name || path.basename(x.path), group: x.group ?? null, folder: path.basename(x.path), path: x.path })),
    tab: (tabId) => {
      const t = tabs.get(String(tabId));
      if (!t) return null;
      const v = t.view();
      return { id: v.id, projectId: v.projectId, kind: v.kind, status: v.status, title: v.title, lastAnswer: t.lastReply() };
    },
  };
  try {
    const out = await entry.mod.handle(req, ctx);
    return { status: 200, body: out ?? { ok: true } };
  } catch (err) {
    const e = err as Error & { status?: number };
    return { status: e.status && e.status >= 400 && e.status < 600 ? e.status : 500, body: { error: e.message || String(err) } };
  }
}
