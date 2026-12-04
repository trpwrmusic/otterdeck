#!/usr/bin/env node
// otter – starts Otterdeck in the background (if it isn't running) and opens its window.
//
//   otter            open Otterdeck
//   otter background start the server only (autostart), no window
//   otter stop       stop the server (ends all sessions)
//   otter status     is it running?
//   otter restart    restart into the current code once no Claude is working

import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const IS_WIN = process.platform === 'win32';
// Same folder as server/config.ts.
const DATA = process.env.OTTER_DATA
  ? path.resolve(process.env.OTTER_DATA)
  : IS_WIN
    ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Otterdeck')
    : path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'otterdeck');
const LOG = path.join(DATA, 'server.log');
let saved = {};
try {
  saved = JSON.parse(fs.readFileSync(path.join(DATA, 'settings.json'), 'utf8'));
} catch {}
const PORT = Number(process.env.OTTER_PORT || saved.port || 4747);
const URL = `http://127.0.0.1:${PORT}`;

async function running() {
  try {
    const r = await fetch(`${URL}/api/ping`, { signal: AbortSignal.timeout(800) });
    return (await r.json()).app === 'otterdeck';
  } catch {
    return false;
  }
}

function startServer() {
  fs.mkdirSync(DATA, { recursive: true });
  const out = fs.openSync(LOG, 'a');
  const child = spawn(process.execPath, ['--import', 'tsx', path.join(ROOT, 'server', 'index.ts')], {
    cwd: ROOT,
    detached: true,
    windowsHide: true,
    stdio: ['ignore', out, out],
    env: process.env,
  });
  child.unref();
}

// Browsers that open a page as an app window (--app=…): the Chromium family.
const APP_BROWSERS = /^(chrome|msedge|brave|vivaldi|chromium|opera)(\.exe)?$/i;

const quiet = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 });
  } catch {
    return '';
  }
};

/** Windows: the default browser's program, read from the registry (UserChoice → its open command). */
function defaultBrowserWin() {
  const choice = quiet('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice', '/v', 'ProgId']);
  const progId = choice.match(/ProgId\s+REG_SZ\s+(\S+)/i)?.[1];
  if (!progId) return null;
  const open = quiet('reg', ['query', `HKCR\\${progId}\\shell\\open\\command`, '/ve']);
  const exe = open.match(/REG_SZ\s+"([^"]+\.exe)"/i)?.[1] ?? open.match(/REG_SZ\s+(\S+\.exe)/i)?.[1];
  return exe && fs.existsSync(exe) ? exe : null;
}

/** Windows: the default browser if it can do app windows, else Edge (always there), else Chrome. */
function findBrowserWin() {
  const def = defaultBrowserWin();
  if (def && APP_BROWSERS.test(path.basename(def))) return def;
  const pf = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  const rel = ['Microsoft\\Edge\\Application\\msedge.exe', 'Google\\Chrome\\Application\\chrome.exe'];
  for (const r of rel) for (const base of pf) if (fs.existsSync(path.join(base, r))) return path.join(base, r);
  return null;
}

/** Linux: the default browser's command (xdg-settings), if it is one of the Chromium family. */
function findBrowserLinux() {
  const desktop = quiet('xdg-settings', ['get', 'default-web-browser'])
    .trim()
    .replace(/\.desktop$/, '');
  const names = {
    'google-chrome': ['google-chrome', 'google-chrome-stable'],
    chromium: ['chromium', 'chromium-browser'],
    'chromium-browser': ['chromium-browser', 'chromium'],
    'brave-browser': ['brave-browser'],
    'microsoft-edge': ['microsoft-edge', 'microsoft-edge-stable'],
    'vivaldi-stable': ['vivaldi-stable', 'vivaldi'],
  };
  const key = Object.keys(names).find((k) => desktop === k || desktop.startsWith(k + '-') || desktop.endsWith('_' + k));
  for (const cmd of key ? names[key] : []) {
    const found = quiet('which', [cmd]).trim();
    if (found) return found;
  }
  return null;
}

/**
 * Windows: the AppUserModelID a Chromium browser gives the app window of URL, e.g. "Chrome.127.0.0.1_/"
 * (base name of the browser, host and path of the page, the profile when it isn't "Default").
 */
function windowAppId(browser) {
  const exe = path
    .basename(browser)
    .toLowerCase()
    .replace(/\.exe$/, '');
  const base = { chrome: 'Chrome', msedge: 'MSEdge', brave: 'Brave', vivaldi: 'Vivaldi', chromium: 'Chromium' }[exe];
  if (!base) return null;
  const userData = {
    chrome: 'Google\\Chrome\\User Data',
    msedge: 'Microsoft\\Edge\\User Data',
    brave: 'BraveSoftware\\Brave-Browser\\User Data',
  }[exe];
  let profile = 'Default';
  try {
    if (userData)
      profile = JSON.parse(fs.readFileSync(path.join(process.env.LOCALAPPDATA || '', userData, 'Local State'), 'utf8')).profile?.last_used || 'Default';
  } catch {}
  const u = new globalThis.URL(URL + '/');
  return `${base}.${u.hostname}_${u.pathname}${profile === 'Default' ? '' : '.' + profile.replace(/\s+/g, '')}`;
}

/** Windows: the Start menu shortcut gets the window's ID, so the taskbar shows and pins Otterdeck, not the browser. */
function tieShortcut(browser) {
  const id = windowAppId(browser);
  if (!id) return;
  spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'bin', 'shortcut-appid.ps1'), '-AppId', id], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  }).unref();
}

/** The desktop app that came with this version (built by the release workflow), if any. */
function desktopApp() {
  if (process.env.OTTER_BROWSER === '1' || saved.desktopApp === false) return null;
  const exe = path.join(ROOT, 'app', IS_WIN ? 'otterdeck.exe' : 'otterdeck');
  if (!fs.existsSync(exe)) return null;
  // Linux: the window needs WebKitGTK (libwebkit2gtk-4.1); without it the browser window stays.
  if (!IS_WIN && !/libwebkit2gtk-4\.1\.so/.test(quiet('ldconfig', ['-p']) || quiet('/sbin/ldconfig', ['-p']))) return null;
  return exe;
}

function openWindow() {
  // The desktop app: its own window, tray and notifications. It shows the server started above.
  const app = desktopApp();
  if (app) {
    spawn(app, [], { detached: true, stdio: 'ignore', windowsHide: false, env: { ...process.env, OTTER_PORT: String(PORT) } }).unref();
    return;
  }
  const browser = IS_WIN ? findBrowserWin() : process.platform === 'linux' ? findBrowserLinux() : null;
  if (browser) spawn(browser, [`--app=${URL}`], { detached: true, stdio: 'ignore' }).unref();
  if (browser && IS_WIN) tieShortcut(browser);
  else if (IS_WIN) spawn('cmd.exe', ['/c', 'start', '', URL], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  else if (!browser) spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [URL], { detached: true, stdio: 'ignore' }).unref();
}

const cmd = process.argv[2];

if (cmd === 'status') {
  console.log((await running()) ? `Otterdeck läuft auf ${URL}` : 'Otterdeck läuft nicht.');
} else if (cmd === 'restart') {
  if (!(await running())) console.log('Otterdeck läuft nicht.');
  else {
    await fetch(`${URL}/api/restart`, { method: 'POST', headers: { origin: URL } });
    console.log('Neustart vorgemerkt: Otterdeck startet neu, sobald kein Claude mehr arbeitet.');
  }
} else if (cmd === 'stop') {
  if (!(await running())) {
    console.log('Otterdeck läuft nicht.');
  } else {
    await fetch(`${URL}/api/shutdown`, { method: 'POST', headers: { origin: URL } }).catch(() => {});
    console.log('Otterdeck beendet.');
  }
} else {
  if (!(await running())) {
    startServer();
    for (let i = 0; i < 50 && !(await running()); i++) await new Promise((r) => setTimeout(r, 200));
    if (!(await running())) {
      console.error(`Otterdeck startet nicht. Details: ${LOG}`);
      process.exit(1);
    }
  }
  const noWindow = cmd === 'background' || process.env.OTTER_NO_WINDOW === '1' || (process.env.OTTER_NO_WINDOW === undefined && saved.openWindow === false);
  if (!noWindow) openWindow();
  else console.log(`Otterdeck läuft auf ${URL}`);
}
