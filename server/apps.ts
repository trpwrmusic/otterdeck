/**
 * Apps in the tailnet: one overview of the web apps running on your devices.
 *
 * Every Otterdeck looks at its own device (GET /api/apps/local):
 *   - `tailscale serve` entries (what you published in the tailnet, Funnel marked as public),
 *   - web servers listening on all interfaces (reachable as http://<device>:<port>),
 *   - dev servers listening only on this device (localhost), from programs like node or python.
 * The Otterdeck you look at asks the Otterdecks on your other devices for theirs (GET /api/apps),
 * adds the apps you entered by hand and keeps your names, pins and hidden apps (<data>/apps.json).
 *
 * Nothing here changes Tailscale except two buttons: "Im Tailnet freigeben" for a local dev server
 * (`serve --bg --https=<port>`) and "Freigabe beenden" for a serve entry on this device. Funnel
 * entries and Otterdeck itself are never touched.
 */
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import type { AppEntry, AppPref, AppsDevice, AppsLocal, AppsView } from '../shared/types.ts';
import { DATA_DIR, IS_WIN, PORT } from './config.ts';
import { hasTailscale, tailscaleRun } from './remote.ts';
import { data } from './store.ts';
import { tailnetFetch } from './tailnet.ts';

// ---------- small helpers ----------

function exec(file: string, args: string[], timeout = 8000): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile(file, args, { timeout, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(stdout))),
  );
}

const appId = (url: string) => crypto.createHash('sha1').update(normUrl(url)).digest('hex').slice(0, 12);

function normUrl(url: string) {
  try {
    const u = new URL(url);
    u.hash = '';
    return u.href.toLowerCase();
  } catch {
    return url.trim().toLowerCase();
  }
}

/** https://host:443/ → https://host/ */
function hostUrl(scheme: 'http' | 'https', host: string, port: number, mount = '/') {
  const def = (scheme === 'https' && port === 443) || (scheme === 'http' && port === 80);
  return `${scheme}://${host}${def ? '' : ':' + port}${mount.startsWith('/') ? mount : '/' + mount}`;
}

// ---------- saved: names, pins, hidden apps, apps added by hand, first/last seen ----------

interface Saved {
  prefs: Record<string, AppPref>;
  manual: { url: string; addedAt: number }[];
  seen: Record<string, { first: number; last: number }>;
}
const FILE = path.join(DATA_DIR, 'apps.json');
const saved: Saved = (() => {
  try {
    const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return { prefs: d.prefs ?? {}, manual: d.manual ?? [], seen: d.seen ?? {} };
  } catch {
    return { prefs: {}, manual: [], seen: {} };
  }
})();
let saveTimer: NodeJS.Timeout | null = null;
function persist() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(saved, null, 2));
    fs.renameSync(tmp, FILE);
  }, 500);
}

// ---------- tailscale ----------

interface Peer {
  name: string;
  host: string;
  os: string;
  online: boolean;
  ips: string[];
}
/** tun false: userspace networking, the tailnet reaches this machine only through serve, not through open ports. */
let tsCache: { at: number; self: Peer | null; peers: Peer[]; tun: boolean } = { at: 0, self: null, peers: [], tun: true };

async function tailnet() {
  if (!hasTailscale() && !tsCache.self) return tsCache;
  if (Date.now() - tsCache.at < 30_000) return tsCache;
  try {
    const st = JSON.parse(await tailscaleRun(['status', '--json']));
    const peer = (p: any): Peer => ({
      name: String(p.HostName ?? ''),
      host: String(p.DNSName ?? '').replace(/\.$/, ''),
      os: String(p.OS ?? ''),
      online: p.Online !== false,
      ips: p.TailscaleIPs ?? [],
    });
    tsCache = { at: Date.now(), self: st.Self ? { ...peer(st.Self), online: true } : null, peers: Object.values<any>(st.Peer ?? {}).map(peer), tun: st.TUN !== false };
  } catch {
    tsCache = { ...tsCache, at: Date.now() };
  }
  return tsCache;
}

interface ServeEntry {
  host: string;
  port: number;
  mount: string;
  /** Proxy target (http://127.0.0.1:8791), or null for files/text served by tailscale itself. */
  target: string | null;
  funnel: boolean;
}

/** All web entries of `tailscale serve status` (background and foreground sessions). */
async function serveEntries(): Promise<ServeEntry[]> {
  if (!hasTailscale()) return [];
  let st: any;
  try {
    st = JSON.parse((await tailscaleRun(['serve', 'status', '--json'])) || '{}');
  } catch {
    return [];
  }
  const configs = [st, ...Object.values<any>(st.Foreground ?? {})];
  const out: ServeEntry[] = [];
  for (const c of configs) {
    for (const [hp, web] of Object.entries<any>(c?.Web ?? {})) {
      const i = hp.lastIndexOf(':');
      const host = hp.slice(0, i);
      const port = Number(hp.slice(i + 1));
      const handlers = Object.entries<any>(web?.Handlers ?? {});
      if (!handlers.length) continue;
      const [mount, h] = handlers.find(([m]) => m === '/') ?? handlers.sort(([a], [b]) => a.length - b.length)[0];
      out.push({ host, port, mount, target: typeof h?.Proxy === 'string' ? h.Proxy : null, funnel: !!(c.AllowFunnel?.[hp] || st.AllowFunnel?.[hp]) });
    }
  }
  return out;
}

// ---------- listening ports and the programs behind them ----------

interface Listener {
  port: number;
  /** Listens on all interfaces (or the tailnet address), not only on localhost. */
  open: boolean;
  pid: number | null;
  proc: string | null;
}

const LOOPBACK = /^(127\.|\[?::1\]?$|localhost$)/;

async function listeners(): Promise<Listener[]> {
  const rows: Listener[] = [];
  try {
    if (IS_WIN) {
      const names = new Map<number, string>();
      try {
        for (const l of (await exec('tasklist', ['/fo', 'csv', '/nh'])).split(/\r?\n/)) {
          const m = l.match(/^"([^"]+)","(\d+)"/);
          if (m) names.set(Number(m[2]), m[1].replace(/\.exe$/i, ''));
        }
      } catch {}
      for (const proto of ['TCP', 'TCPv6']) {
        const out = await exec('netstat', ['-ano', '-p', proto]);
        for (const line of out.split(/\r?\n/)) {
          // "  TCP    0.0.0.0:3000   0.0.0.0:0   LISTENING   3696" (the state word is localized)
          const m = line.match(/^\s*TCP\s+(\S+)\s+(\S+)\s+\S+\s+(\d+)\s*$/);
          if (!m || !/^(0\.0\.0\.0|\[::\]):0$/.test(m[2])) continue;
          const i = m[1].lastIndexOf(':');
          const pid = Number(m[3]);
          rows.push({ port: Number(m[1].slice(i + 1)), open: !LOOPBACK.test(m[1].slice(0, i)), pid, proc: names.get(pid) ?? null });
        }
      }
    } else {
      const out = await exec('ss', ['-ltnpH']);
      for (const line of out.split('\n')) {
        // LISTEN 0 511 127.0.0.1:8791 0.0.0.0:* users:(("node",pid=1234,fd=20))
        const cols = line.trim().split(/\s+/);
        if (cols.length < 5) continue;
        const local = cols[3];
        const i = local.lastIndexOf(':');
        const p = line.match(/users:\(\("([^"]+)",pid=(\d+)/);
        rows.push({ port: Number(local.slice(i + 1)), open: !LOOPBACK.test(local.slice(0, i).replace(/%.*$/, '')), pid: p ? Number(p[2]) : null, proc: p ? p[1] : null });
      }
    }
  } catch {}
  // One row per port; "open" wins over a second localhost-only socket.
  const by = new Map<number, Listener>();
  for (const r of rows) {
    if (!r.port) continue;
    const had = by.get(r.port);
    if (!had || (r.open && !had.open)) by.set(r.port, { ...r, pid: r.pid ?? had?.pid ?? null, proc: r.proc ?? had?.proc ?? null });
  }
  return [...by.values()];
}

/** Programs that run web apps you write; anything else listening on localhost belongs to some installed program. */
const RUNTIME =
  /^(node|nodejs|bun|deno|python[\d.]*w?|py|php[\d.]*|php-cgi|php-fpm[\d.]*|ruby[\d.]*|java|dotnet|hugo|caddy|nginx|httpd|apache2|docker-proxy|wslrelay|uvicorn|gunicorn|puma|streamlit|beam\.smp|air|go|esbuild|code-server|jupyter.*|tsx)$/i;

const cmdCache = new Map<string, string | null>();

/** Command lines of some processes (Windows), cached per pid and name. */
async function commandLines(list: Listener[]) {
  const need = list.filter((l) => l.pid && !cmdCache.has(`${l.pid}:${l.proc}`));
  if (IS_WIN && need.length) {
    try {
      const filter = need.map((l) => `ProcessId=${l.pid}`).join(' or ');
      const out = await exec('powershell', ['-NoProfile', '-NonInteractive', '-Command', `Get-CimInstance Win32_Process -Filter '${filter}' | ForEach-Object { '{0}|{1}' -f $_.ProcessId, $_.CommandLine }`], 15_000);
      const got = new Map<number, string>();
      for (const line of out.split(/\r?\n/)) {
        const i = line.indexOf('|');
        if (i > 0) got.set(Number(line.slice(0, i)), line.slice(i + 1));
      }
      for (const l of need) cmdCache.set(`${l.pid}:${l.proc}`, got.get(l.pid!) ?? null);
    } catch {}
  }
}

const SKIP_DIR = /\\(program files( \(x86\))?|windows|appdata\\(roaming\\npm|local\\programs)|nodejs|windowsapps)\\/i;

/** The folder an app runs from: its working folder (Linux) or the first project path in its command line. */
function folderOf(l: Listener): string | null {
  if (!l.pid) return null;
  if (!IS_WIN) {
    try {
      return fs.readlinkSync(`/proc/${l.pid}/cwd`);
    } catch {
      return null;
    }
  }
  const cmd = cmdCache.get(`${l.pid}:${l.proc}`);
  if (!cmd) return null;
  const tokens = [...cmd.matchAll(/"([^"]+)"|(\S+)/g)].map((m) => m[1] ?? m[2]).slice(1);
  for (const t of tokens) {
    if (!/^[A-Za-z]:[\\/]/.test(t)) continue;
    const p = path.normalize(t);
    if (SKIP_DIR.test(p + '\\')) continue;
    const nm = p.toLowerCase().indexOf('\\node_modules');
    if (nm > 0) return p.slice(0, nm);
    try {
      return fs.statSync(p).isDirectory() ? p : path.dirname(p);
    } catch {
      continue;
    }
  }
  return null;
}

/** The Otterdeck project a folder belongs to (the deepest project folder containing it). */
function projectOf(folder: string | null): string | null {
  if (!folder) return null;
  const f = path.resolve(folder).toLowerCase();
  let best: { id: string; len: number } | null = null;
  for (const p of data.projects) {
    if ((p as any).free) continue;
    const root = path.resolve(p.path).toLowerCase();
    if ((f === root || f.startsWith(root + path.sep)) && (!best || root.length > best.len)) best = { id: p.id, len: root.length };
  }
  return best?.id ?? null;
}

// ---------- looking at a page ----------

interface Probe {
  reachable: boolean;
  status: number | null;
  html: boolean;
  title: string | null;
  icon: string | null;
  framable: boolean;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m)
    .replace(/\s+/g, ' ')
    .trim();

function attr(tag: string, name: string) {
  return tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'))?.slice(1).find((v) => v !== undefined) ?? null;
}

function readPage(html: string, base: string) {
  const head = html.slice(0, 200_000);
  let title = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? null;
  if (!title?.trim()) {
    for (const tag of head.match(/<meta\b[^>]*>/gi) ?? []) {
      const key = (attr(tag, 'property') ?? attr(tag, 'name') ?? '').toLowerCase();
      if (['og:site_name', 'og:title', 'application-name', 'apple-mobile-web-app-title'].includes(key)) {
        title = attr(tag, 'content');
        if (title) break;
      }
    }
  }
  // The biggest icon the page names (apple-touch-icon, then icons with sizes, then any icon).
  let icon: { href: string; score: number } | null = null;
  for (const tag of head.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = (attr(tag, 'rel') ?? '').toLowerCase();
    const href = attr(tag, 'href');
    if (!href || !/\bicon\b|apple-touch-icon/.test(rel)) continue;
    const size = Number((attr(tag, 'sizes') ?? '').match(/(\d+)x/)?.[1] ?? 0);
    const score = (rel.includes('apple-touch-icon') ? 200 : 0) + (href.endsWith('.svg') ? 150 : 0) + size;
    if (!icon || score > icon.score) icon = { href, score };
  }
  let iconUrl: string | null = null;
  try {
    iconUrl = icon && !icon.href.startsWith('data:') ? new URL(decode(icon.href), base).href : icon?.href ?? null;
  } catch {}
  return { title: title ? decode(title).slice(0, 120) || null : null, icon: iconUrl };
}

function framableBy(headers: Record<string, string>) {
  const xfo = (headers['x-frame-options'] ?? '').toLowerCase();
  if (/deny|sameorigin/.test(xfo)) return false;
  const fa = (headers['content-security-policy'] ?? '').match(/frame-ancestors([^;]*)/i);
  if (fa && !/(^|\s)\*(\s|$)/.test(fa[1])) return false;
  return true;
}

/** GET a page and read title, icon and whether it may be framed. `base` is the address icons are relative to. */
async function probe(url: string, base = url, timeout = 4000): Promise<Probe> {
  const fail: Probe = { reachable: false, status: null, html: false, title: null, icon: null, framable: true };
  const local = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/]/.test(url);
  try {
    let status: number;
    let headers: Record<string, string>;
    let body = '';
    if (url.startsWith('https+insecure://')) {
      ({ status, headers, body } = await insecureGet(url.replace('https+insecure://', 'https://'), timeout));
    } else if (local) {
      const r = await fetch(url, { headers: { accept: 'text/html,*/*', 'user-agent': 'Otterdeck' }, signal: AbortSignal.timeout(timeout) });
      status = r.status;
      headers = Object.fromEntries(r.headers);
      if ((headers['content-type'] ?? '').includes('html')) body = await readSome(r);
      else r.body?.cancel().catch(() => {});
    } else {
      const r = await tailnetFetch(url, { headers: { accept: 'text/html,*/*', 'user-agent': 'Otterdeck' }, timeout });
      status = r.status;
      headers = r.headers;
      if ((headers['content-type'] ?? '').includes('html')) body = (await r.text()).slice(0, 300_000);
    }
    const html = (headers['content-type'] ?? '').includes('html');
    const page = html ? readPage(body, base) : { title: null, icon: null };
    return { reachable: true, status, html, ...page, framable: framableBy(headers) };
  } catch {
    return fail;
  }
}

/** GET on this machine over https without checking the certificate, as tailscale serve does for https+insecure targets. */
function insecureGet(url: string, timeout: number, limit = 300_000, hops = 3): Promise<{ status: number; headers: Record<string, string>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { rejectUnauthorized: false, timeout, headers: { accept: 'text/html,*/*', 'user-agent': 'Otterdeck' } }, (res) => {
      const headers: Record<string, string> = {};
      for (const [k, v] of Object.entries(res.headers)) if (v !== undefined) headers[k] = Array.isArray(v) ? v.join(', ') : String(v);
      // Follow redirects on the same machine (a login page, for example), like fetch does.
      const next = headers.location ? new URL(headers.location, url) : null;
      if (next && hops > 0 && (res.statusCode ?? 0) >= 300 && (res.statusCode ?? 0) < 400 && next.host === new URL(url).host) {
        res.destroy();
        return insecureGet(next.href, timeout, limit, hops - 1).then(resolve, reject);
      }
      if (!(headers['content-type'] ?? '').includes('html')) {
        res.destroy();
        return resolve({ status: res.statusCode ?? 0, headers, body: '' });
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d: string) => {
        body += d;
        if (body.length >= limit) res.destroy();
      });
      res.on('close', () => resolve({ status: res.statusCode ?? 0, headers, body }));
      res.on('error', () => resolve({ status: res.statusCode ?? 0, headers, body }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

async function readSome(r: Response, limit = 300_000) {
  const reader = r.body?.getReader();
  if (!reader) return '';
  const dec = new TextDecoder();
  let s = '';
  while (s.length < limit) {
    const { value, done } = await reader.read();
    if (done) break;
    s += dec.decode(value, { stream: true });
  }
  reader.cancel().catch(() => {});
  return s;
}

async function isOtterdeck(base: string) {
  try {
    const r = await fetch(new URL('/api/ping', base), { signal: AbortSignal.timeout(2000) });
    return (await r.json())?.app === 'otterdeck';
  } catch {
    return false;
  }
}

// ---------- this device ----------

let localCache: { at: number; value: AppsLocal } | null = null;
let localRun: Promise<AppsLocal> | null = null;

/** The apps of this device; looked at again at most every 10 seconds. */
export function appsLocal(force = false): Promise<AppsLocal> {
  if (localCache && !force && Date.now() - localCache.at < 10_000) return Promise.resolve(localCache.value);
  localRun ??= scanLocal().finally(() => (localRun = null));
  return localRun;
}

async function scanLocal(): Promise<AppsLocal> {
  const ts = await tailnet();
  const self = ts.self;
  const device = self?.name || os.hostname();
  const [serve, ports] = await Promise.all([serveEntries(), listeners()]);
  const byPort = new Map(ports.map((l) => [l.port, l]));
  const now = Date.now();
  const apps: AppEntry[] = [];
  const used = new Set<number>([PORT]);

  const entry = (e: Omit<AppEntry, 'id' | 'device' | 'firstSeen' | 'lastSeen' | 'projectId'>): AppEntry => ({
    ...e,
    id: appId(e.url),
    device,
    projectId: projectOf(e.folder),
    firstSeen: now,
    lastSeen: now,
  });

  // 1. What you published with tailscale serve.
  const targetPort = (t: string | null) => {
    const m = t?.match(/^https?(\+insecure)?:\/\/(127\.0\.0\.1|localhost|\[::1\]):(\d+)/i);
    return m ? Number(m[3]) : null;
  };
  // The program behind a serve entry; tailscale's own socket on that port doesn't count.
  const behind = (port: number | null) => {
    const l = port ? byPort.get(port) : undefined;
    return l && !/^tailscale/i.test(l.proc ?? '') ? l : undefined;
  };
  const serveListeners = serve.map((s) => behind(targetPort(s.target))).filter((l): l is Listener => !!l);
  await commandLines(serveListeners);
  await Promise.all(
    serve.map(async (s) => {
      const tp = targetPort(s.target);
      if (tp) used.add(tp);
      if (tp === PORT) return; // Otterdeck itself
      const url = hostUrl('https', s.host, s.port, s.mount);
      // Ask the program directly (fast, no TLS); icons still point at the tailnet address.
      const p = s.target ? await probe(s.target.replace(/\/?$/, '/'), url) : await probe(url);
      if (p.title === 'Otterdeck' && s.target && (await isOtterdeck(s.target))) return;
      const l = behind(tp);
      apps.push(
        entry({
          url,
          port: s.port,
          source: 'serve',
          target: s.target,
          title: p.title,
          icon: p.icon,
          funnel: s.funnel,
          reachable: p.reachable && (p.status ?? 500) < 500,
          status: p.status,
          framable: p.framable,
          process: l?.proc ?? null,
          folder: l ? folderOf(l) : null,
        }),
      );
    }),
  );

  // 2. Other web servers: open ones in the tailnet, local ones from programs you develop with.
  const candidates = ports.filter((l) => !used.has(l.port) && l.pid !== 4 && l.pid !== process.pid && (l.proc === null ? IS_WIN : RUNTIME.test(l.proc)));
  const found: { l: Listener; p: Probe }[] = [];
  await Promise.all(
    candidates.map(async (l) => {
      const p = await probe(`http://127.0.0.1:${l.port}/`, `http://127.0.0.1:${l.port}/`, 2500);
      if (!p.reachable || !p.html || (p.status ?? 500) >= 500) return;
      if (p.title === 'Otterdeck' && (await isOtterdeck(`http://127.0.0.1:${l.port}/`))) return;
      found.push({ l, p });
    }),
  );
  await commandLines(found.map((f) => f.l));
  for (const { l, p } of found) {
    const open = l.open && !!self?.host && ts.tun;
    const url = open ? hostUrl('http', self!.host, l.port) : `http://localhost:${l.port}/`;
    const iconBase = (icon: string | null) => (icon && open ? icon.replace(/^http:\/\/127\.0\.0\.1:\d+/, hostUrl('http', self!.host, l.port).replace(/\/$/, '')) : icon?.replace('127.0.0.1', 'localhost') ?? null);
    apps.push(
      entry({
        url,
        port: l.port,
        source: open ? 'port' : 'local',
        target: null,
        title: p.title,
        icon: iconBase(p.icon),
        funnel: false,
        reachable: true,
        status: p.status,
        framable: p.framable,
        process: l.proc,
        folder: folderOf(l),
      }),
    );
  }

  const value: AppsLocal = { device, host: self?.host ?? null, os: self?.os || process.platform, apps };
  localCache = { at: Date.now(), value };
  return value;
}

// ---------- all devices ----------

interface Found {
  url: string | null;
  kind: AppsDevice['otterdeck'];
  at: number;
  apps: AppEntry[];
}
/** Per device: where its Otterdeck answered and the apps it reported last. */
const remote = new Map<string, Found>();

/** Asks the Otterdeck on another device for its apps; finds that Otterdeck first if needed. */
async function askDevice(peer: Peer): Promise<Found> {
  const had = remote.get(peer.host);
  const known = [...(data.machines ?? []).map((m) => m.url), data.server?.url, data.laptopUrl].filter((u): u is string => !!u && new URL(u).hostname === peer.host);
  // Look for an Otterdeck again every 10 minutes; one that answered is asked right away.
  const tryUrls =
    had?.url && had.kind !== 'no'
      ? [had.url]
      : had && had.kind === 'no' && Date.now() - had.at < 600_000
        ? []
        : [...new Set([...known, `https://${peer.host}`, `https://${peer.host}:4747`])];
  for (const base of tryUrls) {
    try {
      const r = await tailnetFetch(base + '/api/apps/local', { headers: { origin: base }, timeout: 6000 });
      if (r.ok) {
        const body = (await r.json()) as AppsLocal;
        const found: Found = { url: base, kind: 'yes', at: Date.now(), apps: Array.isArray(body.apps) ? body.apps : [] };
        remote.set(peer.host, found);
        return found;
      }
      if (r.status === 404) {
        const ping = await tailnetFetch(base + '/api/ping', { headers: { origin: base }, timeout: 4000 }).then((x) => x.json()).catch(() => null);
        if (ping?.app === 'otterdeck') {
          const found: Found = { url: base, kind: 'old', at: Date.now(), apps: [] };
          remote.set(peer.host, found);
          return found;
        }
      }
    } catch {}
  }
  // Not reachable now: keep what it reported before, marked as not checked.
  const found: Found = had?.kind === 'yes' ? { ...had, apps: had.apps.map((a) => ({ ...a, reachable: null })) } : { url: had?.url ?? null, kind: had?.kind === 'old' ? 'old' : 'no', at: had?.kind === 'no' ? had.at : Date.now(), apps: [] };
  if (found.kind !== 'yes' || !had) remote.set(peer.host, found);
  return found;
}

/** Phones and tablets don't run Otterdeck. */
const canRunOtterdeck = (p: Peer) => !/^(android|ios|ipados|tvos)$/i.test(p.os);

let viewCache: { at: number; value: AppsView } | null = null;
let viewRun: Promise<AppsView> | null = null;

export function appsView(force = false): Promise<AppsView> {
  if (viewCache && !force && Date.now() - viewCache.at < 8_000) return Promise.resolve(viewCache.value);
  viewRun ??= buildView(force).finally(() => (viewRun = null));
  return viewRun;
}

async function buildView(force: boolean): Promise<AppsView> {
  const ts = await tailnet();
  const peers = ts.peers.filter(canRunOtterdeck);
  // Devices that are off keep the apps they reported last, marked as not checked.
  const asleep = (p: Peer) => {
    const f = remote.get(p.host);
    return f ? { ...f, apps: f.apps.map((a) => ({ ...a, reachable: null })) } : null;
  };
  const [mine, ...theirs] = await Promise.all([appsLocal(force), ...peers.map((p) => (p.online ? askDevice(p) : Promise.resolve(asleep(p))))]);

  const devices: AppsDevice[] = [
    { name: mine.device, host: mine.host ?? '', os: mine.os, self: true, online: true, otterdeck: 'yes', url: null },
    ...peers.map((p, i) => ({ name: p.name, host: p.host, os: p.os, self: false, online: p.online, otterdeck: theirs[i]?.kind ?? 'no', url: theirs[i]?.url ?? null })),
  ];

  const apps = new Map<string, AppEntry>();
  for (const a of mine.apps) apps.set(a.id, a);
  for (const f of theirs) for (const a of f?.apps ?? []) if (!apps.has(a.id)) apps.set(a.id, { ...a, projectId: null });

  // Added by hand: looked at from here.
  await Promise.all(
    saved.manual.map(async (m) => {
      const id = appId(m.url);
      if (apps.has(id)) return;
      const p = await probe(m.url);
      let host = '';
      try {
        host = new URL(m.url).hostname.toLowerCase();
      } catch {}
      const dev = [ts.self, ...ts.peers].find((d) => d && (d.host.toLowerCase() === host || d.name.toLowerCase() === host || d.ips.includes(host)));
      apps.set(id, {
        id,
        url: m.url,
        device: dev?.name ?? host,
        port: Number(new URL(m.url).port) || null,
        source: 'manual',
        target: null,
        title: p.title,
        icon: p.icon,
        funnel: false,
        reachable: p.reachable && (p.status ?? 500) < 500,
        status: p.status,
        framable: p.framable,
        process: null,
        folder: null,
        projectId: null,
        firstSeen: m.addedAt,
        lastSeen: m.addedAt,
      });
    }),
  );

  // First and last time each app answered. On the very first look nothing counts as new (first = 0).
  const now = Date.now();
  const firstLook = !Object.keys(saved.seen).length;
  let dirty = false;
  for (const a of apps.values()) {
    const s = saved.seen[a.id];
    if (!s) {
      saved.seen[a.id] = { first: firstLook ? 0 : now, last: a.reachable ? now : 0 };
      dirty = true;
    } else if (a.reachable && now - s.last > 60_000) {
      s.last = now;
      dirty = true;
    }
    a.firstSeen = saved.seen[a.id].first;
    a.lastSeen = saved.seen[a.id].last;
  }
  if (dirty) persist();

  const value: AppsView = { apps: [...apps.values()], devices, prefs: saved.prefs, scannedAt: now };
  viewCache = { at: now, value };
  return value;
}

// ---------- changes ----------

export function setPref(id: string, pref: AppPref) {
  if (!/^[a-f0-9]{12}$/.test(id)) throw new Error('Unbekannte App.');
  const next: AppPref = { ...saved.prefs[id] };
  if (pref.name !== undefined) next.name = String(pref.name).trim().slice(0, 80) || undefined;
  if (pref.hidden !== undefined) next.hidden = !!pref.hidden || undefined;
  if (pref.pinned !== undefined) next.pinned = !!pref.pinned || undefined;
  if (Object.values(next).every((v) => v === undefined)) delete saved.prefs[id];
  else saved.prefs[id] = next;
  persist();
  if (viewCache) viewCache.value = { ...viewCache.value, prefs: saved.prefs };
}

export function addManual(raw: string) {
  const text = raw.trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) && !/^https?:\/\//i.test(text)) throw new Error('Nur http- und https-Adressen.');
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : 'http://' + text);
  } catch {
    throw new Error('Das ist keine Adresse.');
  }
  if (!url.hostname || /[^a-z0-9.\-[\]:]/i.test(url.hostname)) throw new Error('Das ist keine Adresse.');
  const href = url.href;
  if (!saved.manual.some((m) => normUrl(m.url) === normUrl(href))) saved.manual.push({ url: href, addedAt: Date.now() });
  persist();
  viewCache = null;
  return appId(href);
}

export function removeManual(id: string) {
  const before = saved.manual.length;
  saved.manual = saved.manual.filter((m) => appId(m.url) !== id);
  delete saved.prefs[id];
  persist();
  viewCache = null;
  return before !== saved.manual.length;
}

/** Publishes a local dev server in the tailnet under the same port number (this device only). */
export async function shareLocal(port: number) {
  if (!Number.isInteger(port) || port < 1 || port > 65535 || port === PORT) throw new Error('Ungültiger Port.');
  const mine = await appsLocal(true);
  const app = mine.apps.find((a) => a.port === port && a.source === 'local');
  if (!app) throw new Error('Auf diesem Port läuft keine lokale App.');
  if ((await serveEntries()).some((s) => s.port === port)) throw new Error(`Port ${port} ist im Tailnet schon belegt.`);
  await tailscaleRun(['serve', '--bg', `--https=${port}`, `http://127.0.0.1:${port}`], 20_000);
  localCache = null;
  viewCache = null;
}

/** Ends a serve entry of this device. Never Funnel entries, never Otterdeck. */
export async function unshareLocal(id: string) {
  const mine = await appsLocal(true);
  const app = mine.apps.find((a) => a.id === id && a.source === 'serve');
  if (!app || !app.port) throw new Error('Diese Freigabe gibt es auf diesem Gerät nicht.');
  if (app.funnel) throw new Error('Diese App ist über Funnel öffentlich. Das änderst du besser direkt in Tailscale.');
  await tailscaleRun(['serve', `--https=${app.port}`, 'off'], 20_000);
  localCache = null;
  viewCache = null;
}

/** The device an app runs on, if it is another one with Otterdeck (actions are sent there). */
export function otherOtterdeck(deviceName: string): string | null {
  const host = [...tsCache.peers].find((p) => p.name === deviceName)?.host;
  const f = host ? remote.get(host) : null;
  return f?.kind === 'yes' ? f.url : null;
}

/** Sends an action to the Otterdeck of another device. */
export async function forward(base: string, pathname: string, body: unknown) {
  const r = await tailnetFetch(base + pathname, {
    method: 'POST',
    headers: { origin: base, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    timeout: 30_000,
  });
  const out = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(out?.error || `Fehler ${r.status}`);
  viewCache = null;
  return out;
}
