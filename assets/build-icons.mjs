// Renders the app icon (web/public/icon.svg) at every size Windows and browsers ask for, each drawn
// at its own size instead of scaled: assets/otterdeck.ico (16 to 256 px) and web/public/icon-*.png.
// Needs a Chromium browser (Edge or Chrome) and puppeteer-core:
//   npx -y -p puppeteer-core node assets/build-icons.mjs   (or with NODE_PATH pointing at puppeteer-core)
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const ROOT = path.resolve(import.meta.dirname, '..');
const require = createRequire(process.env.PUPPETEER_FROM || path.join(ROOT, 'package.json'));
const puppeteer = require('puppeteer-core');

const browser = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((p) => fs.existsSync(p));

const svg = fs.readFileSync(path.join(ROOT, 'web/public/icon.svg'), 'utf8');
const ICO = [16, 20, 24, 30, 32, 36, 40, 48, 64, 72, 96, 128, 256];
const PNG = [32, 48, 64, 180, 192, 512];

const b = await puppeteer.launch({ executablePath: browser, headless: true });
const p = await b.newPage();
const render = async (size) => {
  await p.setViewport({ width: size, height: size, deviceScaleFactor: 1 });
  await p.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  return p.screenshot({ omitBackground: true, clip: { x: 0, y: 0, width: size, height: size } });
};

const images = [];
for (const s of ICO) images.push({ size: s, png: await render(s) });
for (const s of PNG) fs.writeFileSync(path.join(ROOT, `web/public/icon-${s}.png`), await render(s));
await b.close();

// ICO with PNG entries (Windows Vista and later read them at every size).
const head = Buffer.alloc(6 + 16 * images.length);
head.writeUInt16LE(0, 0);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(images.length, 4);
let offset = head.length;
images.forEach((im, i) => {
  const e = 6 + 16 * i;
  head.writeUInt8(im.size >= 256 ? 0 : im.size, e);
  head.writeUInt8(im.size >= 256 ? 0 : im.size, e + 1);
  head.writeUInt8(0, e + 2);
  head.writeUInt8(0, e + 3);
  head.writeUInt16LE(1, e + 4);
  head.writeUInt16LE(32, e + 6);
  head.writeUInt32LE(im.png.length, e + 8);
  head.writeUInt32LE(offset, e + 12);
  offset += im.png.length;
});
fs.writeFileSync(path.join(ROOT, 'assets/otterdeck.ico'), Buffer.concat([head, ...images.map((im) => im.png)]));
console.log('otterdeck.ico:', ICO.join(', '), '| PNG:', PNG.join(', '));
