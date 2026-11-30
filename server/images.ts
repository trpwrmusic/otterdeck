// Pictures Claude shows in the chat: local image files it names in its answer, and the images
// inside tool results (a Read of a png, a screenshot from a tool).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
};

/**
 * Headers for an image response. An SVG can carry scripts: the sandbox CSP keeps it inert even
 * when the URL is opened on its own (inside <img> it never runs scripts anyway).
 */
export function imageHeaders(type: string): Record<string, string> {
  return {
    'content-type': type,
    'cache-control': 'private, max-age=60',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox",
  };
}

const real = (p: string) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return null;
  }
};

const inside = (file: string, root: string) => {
  const f = file.toLowerCase();
  const r = root.toLowerCase().replace(/[\\/]+$/, '');
  return f === r || f.startsWith(r + path.sep);
};

/**
 * A local image Claude wants to show, or null. Not a general file reader: only image types, and
 * only inside the given roots (project folders, the upload folder, the temp folder with Claude's
 * scratchpads). Links are followed first, so a link can't point out of these folders.
 */
export function localImage(raw: string, roots: string[]): { file: string; type: string } | null {
  let p = raw.trim();
  if (/^file:\/\//i.test(p)) {
    try {
      p = decodeURIComponent(p.replace(/^file:\/\/(localhost)?/i, ''));
    } catch {
      return null;
    }
    if (/^\/[A-Za-z]:[\\/]/.test(p)) p = p.slice(1); // file:///C:/…
  }
  if (!path.isAbsolute(p)) return null;
  const type = TYPES[path.extname(p).toLowerCase()];
  if (!type) return null;
  const file = real(path.resolve(p));
  if (!file || TYPES[path.extname(file).toLowerCase()] !== type) return null;
  const ok = roots.some((r) => {
    const root = real(r);
    return !!root && inside(file, root);
  });
  if (!ok) return null;
  try {
    if (!fs.statSync(file).isFile()) return null;
  } catch {
    return null;
  }
  return { file, type };
}

/** Folders whose pictures the chat may show, besides the projects and the upload folder. */
export const TEMP_DIR = os.tmpdir();

// ---------- images inside tool results ----------

const cache = new Map<string, { type: string; data: Buffer }>();
const CACHE_MAX = 40;

/**
 * The n-th image of a tool result, read from the conversation's transcript (the chat items carry
 * only how many there are, the data stays in the file).
 */
export function toolImage(transcript: string, toolUseId: string, n: number): { type: string; data: Buffer } | null {
  if (!/^[\w-]{1,100}$/.test(toolUseId)) return null;
  const key = `${transcript}|${toolUseId}|${n}`;
  const hit = cache.get(key);
  if (hit) return hit;
  let text: string;
  try {
    text = fs.readFileSync(transcript, 'utf8');
  } catch {
    return null;
  }
  const needle = `"tool_use_id":"${toolUseId}"`;
  let at = text.indexOf(needle);
  while (at >= 0) {
    const start = text.lastIndexOf('\n', at) + 1;
    let end = text.indexOf('\n', at);
    if (end < 0) end = text.length;
    let entry: any = null;
    try {
      entry = JSON.parse(text.slice(start, end));
    } catch {
      /* a line still being written */
    }
    const content = entry?.message?.content;
    const block = Array.isArray(content) ? content.find((b: any) => b?.type === 'tool_result' && b.tool_use_id === toolUseId) : null;
    if (block && Array.isArray(block.content)) {
      const img = block.content.filter((b: any) => b?.type === 'image')[n];
      const src = img?.source;
      if (src?.type === 'base64' && typeof src.data === 'string' && /^image\/(png|jpeg|gif|webp)$/.test(src.media_type)) {
        const found = { type: src.media_type as string, data: Buffer.from(src.data, 'base64') };
        if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
        cache.set(key, found);
        return found;
      }
      return null;
    }
    at = text.indexOf(needle, end);
  }
  return null;
}
