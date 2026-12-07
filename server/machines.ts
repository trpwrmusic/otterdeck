// Several Otterdecks in one tailnet: PCs, laptops and servers of the same person. Each one finds the
// others by itself and shows what their Claude sessions are doing; tasks can be handed to any of them
// (handoff.ts).
//
// Found are devices of the same Tailscale user (phones left out) whose address answers
// GET /api/server/info like an Otterdeck: on 443, where a PC publishes itself, or on 4747, the server's
// port. Every five minutes the tailnet is searched again; every 15 seconds the known ones are asked for
// their state. Devices that Tailscale reports as offline are not asked at all.

import os from 'node:os';
import type { MachineView, RemoteSession } from '../shared/types.ts';
import { SERVER_MODE } from './config.ts';
import { hasTailscale, remoteView, tailscaleRun } from './remote.ts';
import { sessionsOf } from './remoteSessions.ts';
import { data, save, type MachineRecord } from './store.ts';
import { tailnetFetch } from './tailnet.ts';

const PORTS = ['', ':4747'];
const SEARCH_EVERY = 5 * 60_000;
const POLL_EVERY = 15_000;

type RemoteTab = { status: string; title: string; question: string | null };
interface Live {
  online: boolean | null;
  sessions: RemoteSession[];
  tabs: Map<string, RemoteTab>;
}
const live = new Map<string, Live>();

/** This user's devices in the tailnet: host → name and whether Tailscale sees it online. */
let peers = new Map<string, { name: string; online: boolean }>();
/** Every host in the tailnet (also other users'), to notice devices that were removed. */
let allHosts: Set<string> | null = null;
let self = { host: null as string | null, name: os.hostname() };

const hostOf = (url: string) => new URL(url).hostname.toLowerCase();
const TAILNET_URL = /^https:\/\/[a-z0-9.-]+\.ts\.net(:\d+)?$/i;

/** What an Otterdeck at this address says about itself, or null if none answers there. */
export async function infoAt(url: string): Promise<any | null> {
  try {
    const r = await tailnetFetch(url + '/api/server/info', { headers: { origin: url }, timeout: 6000 });
    if (!r.ok) return null;
    const j = await r.json();
    return j && typeof j === 'object' && 'hostname' in j ? j : null;
  } catch {
    return null;
  }
}

function remember(url: string, info: any, name?: string): MachineRecord | null {
  const id = hostOf(url);
  if (id === self.host) return null;
  const list = (data.machines ??= []);
  const rec: MachineRecord = {
    id,
    url,
    name: name || list.find((m) => m.id === id)?.name || String(info.name || id.split('.')[0]),
    kind: info.server ? 'server' : 'pc',
    // Older Otterdecks don't say; back then only a server took tasks.
    takesTasks: typeof info.takesTasks === 'boolean' ? info.takesTasks : !!info.server,
    tokenAt: typeof info.tokenAt === 'number' ? info.tokenAt : null,
    seenAt: Date.now(),
  };
  const i = list.findIndex((m) => m.id === id);
  if (i >= 0) list[i] = rec;
  else list.push(rec);
  save();
  return rec;
}

async function readPeers() {
  if (!hasTailscale()) return;
  try {
    const st = JSON.parse(await tailscaleRun(['status', '--json']));
    const me = st.Self ?? {};
    self = { host: String(me.DNSName ?? '').replace(/\.$/, '').toLowerCase() || null, name: me.HostName || os.hostname() };
    const mine = new Map<string, { name: string; online: boolean }>();
    const every = new Set<string>();
    for (const p of Object.values<any>(st.Peer ?? {})) {
      const host = String(p.DNSName ?? '').replace(/\.$/, '').toLowerCase();
      if (!host) continue;
      every.add(host);
      if (p.UserID !== me.UserID || /^(android|ios)$/i.test(String(p.OS ?? ''))) continue;
      mine.set(host, { name: p.HostName || host.split('.')[0], online: !!p.Online });
    }
    peers = mine;
    allHosts = every;
  } catch {}
}

let searching = false;
/** Looks through the tailnet for Otterdecks (also again for the known ones: port, role, name may change). */
export async function search(changed: () => void) {
  if (searching) return;
  searching = true;
  try {
    await readPeers();
    const before = JSON.stringify(data.machines ?? []);
    // Devices gone from the tailnet are forgotten.
    if (allHosts) data.machines = (data.machines ?? []).filter((m) => !m.id.endsWith('.ts.net') || allHosts!.has(m.id));
    const targets = new Map<string, string | undefined>();
    for (const [host, p] of peers) if (p.online) targets.set(host, p.name);
    // A machine entered by hand (older versions: the one server), even if it belongs to another user.
    for (const m of data.machines ?? []) if (!targets.has(m.id) && peers.get(m.id)?.online !== false) targets.set(m.id, m.name);
    // Addresses older versions kept (the laptop's server, the server's laptop) become machines too.
    const legacy = [data.server?.url, data.laptopUrl].filter((u): u is string => !!u && TAILNET_URL.test(u));
    for (const u of legacy) if (!targets.has(hostOf(u))) targets.set(hostOf(u), undefined);
    await Promise.all(
      [...targets].map(async ([host, name]) => {
        const known = data.machines?.find((m) => m.id === host);
        const urls = [...new Set([known?.url, ...legacy.filter((u) => hostOf(u) === host), ...PORTS.map((p) => `https://${host}${p}`)].filter(Boolean) as string[])];
        for (const url of urls) {
          const info = await infoAt(url);
          if (info) {
            remember(url, info, name);
            return;
          }
        }
      }),
    );
    if (JSON.stringify(data.machines ?? []) !== before) {
      save();
      changed();
    }
    await pollAll(changed);
  } finally {
    searching = false;
  }
}

/** Adds an Otterdeck by its address (settings, or an older laptop telling the server where it is). */
export async function addMachine(url: string, changed: () => void) {
  const clean = url.trim().replace(/\/+$/, '');
  if (!TAILNET_URL.test(clean)) throw new Error('Bitte die Tailscale-Adresse (https://….ts.net, beim Server mit :4747).');
  const info = await infoAt(clean);
  if (!info) throw new Error('Dort antwortet kein Otterdeck. Läuft es, und ist es im Tailnet freigegeben?');
  const rec = remember(clean, info);
  if (!rec) throw new Error('Das ist dieser Rechner.');
  changed();
  pollOne(rec, changed);
  return rec;
}

async function pollOne(m: MachineRecord, changed: () => void) {
  const before = JSON.stringify(viewOf(m));
  const prev = live.get(m.id);
  if (peers.get(m.id)?.online === false) {
    live.set(m.id, { online: false, sessions: prev?.sessions ?? [], tabs: prev?.tabs ?? new Map() });
  } else {
    try {
      const r = await tailnetFetch(m.url + '/api/state', { headers: { origin: m.url }, timeout: 8000 });
      if (!r.ok) throw new Error(String(r.status));
      const st = await r.json();
      const tabs = new Map<string, RemoteTab>();
      for (const t of st.tabs ?? []) tabs.set(t.id, { status: t.status, title: t.title, question: t.question ?? t.activity ?? null });
      live.set(m.id, { online: true, sessions: sessionsOf(st), tabs });
      // Kept on disk only now and then; in memory it is always current.
      const saveSeen = Date.now() - m.seenAt > 10 * 60_000;
      m.seenAt = Date.now();
      if (saveSeen) save();
    } catch {
      // Keep the last known sessions, so the list doesn't jump while it is briefly gone.
      live.set(m.id, { online: false, sessions: prev?.sessions ?? [], tabs: prev?.tabs ?? new Map() });
    }
  }
  if (JSON.stringify(viewOf(m)) !== before) changed();
}

const pollAll = (changed: () => void) => Promise.all((data.machines ?? []).map((m) => pollOne(m, changed)));

export function startMachines(changed: () => void) {
  setTimeout(() => search(changed), 3000).unref();
  setInterval(() => search(changed), SEARCH_EVERY).unref();
  setInterval(() => {
    if (!searching) pollAll(changed);
  }, POLL_EVERY).unref();
}

// ---------- views ----------

function viewOf(m: MachineRecord): MachineView {
  const l = live.get(m.id);
  return { id: m.id, name: m.name, url: m.url, kind: m.kind, self: false, online: l?.online ?? null, seenAt: m.seenAt, takesTasks: m.takesTasks, tokenAt: m.tokenAt, sessions: l?.sessions ?? [] };
}

/** All Otterdecks, this one first, then PCs, then servers; empty while no other one is known. */
export function machinesView(): MachineView[] {
  const others = (data.machines ?? []).map(viewOf).sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, 'de') : a.kind === 'pc' ? -1 : 1));
  if (!others.length) return [];
  const here: MachineView = {
    id: self.host ?? 'self',
    name: self.name,
    url: remoteView().url,
    kind: SERVER_MODE ? 'server' : 'pc',
    self: true,
    online: true,
    seenAt: Date.now(),
    takesTasks: true,
    tokenAt: null,
    sessions: [],
  };
  return [here, ...others];
}

export const machine = (id: string) => data.machines?.find((m) => m.id === id) ?? null;
export const machineOnline = (id: string) => live.get(id)?.online ?? null;
/** A tab on another machine, from its last answer (status of handed-over tasks). */
export const remoteTab = (machineId: string, tabId: string) => live.get(machineId)?.tabs.get(tabId) ?? null;
/** Name of this machine in the tailnet (for tasks handed away: "Von laptop"). */
export const selfName = () => self.name;
