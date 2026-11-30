import { Marked } from 'marked';
import DOMPurify from 'dompurify';
import { highlightLine } from '../highlight';
import hljs from 'highlight.js/lib/common';
import { api } from '../api';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** Text a copy button puts on the clipboard, kept safely in an attribute. */
const copyAttr = (s: string) => `data-copy="${encodeURIComponent(s)}"`;

/**
 * A mail Claude prepared, from a ```mail block:
 *   Betreff: …        (optional; also "Subject:")
 *   An: …             (optional; also "To:")
 *   <blank line>
 *   body
 */
function mailCard(text: string) {
  const lines = text.replace(/\r\n/g, '\n').replace(/^\n+|\s+$/g, '').split('\n');
  let subject = '';
  let to = '';
  while (lines.length) {
    const m = lines[0].match(/^\s*(Betreff|Subject|An|To)\s*:\s*(.*)$/i);
    if (!m) break;
    if (/^(Betreff|Subject)$/i.test(m[1])) subject = m[2].trim();
    else to = m[2].trim();
    lines.shift();
  }
  while (lines.length && !lines[0].trim()) lines.shift();
  const body = lines.join('\n');
  return `<div class="mail-card">
    <div class="mail-head">
      ${to ? `<div class="mail-to">An ${esc(to)}</div>` : ''}
      ${subject ? `<div class="mail-subject">${esc(subject)}</div>` : '<div class="mail-subject quiet">E-Mail</div>'}
    </div>
    <div class="mail-body">${esc(body)}</div>
    <div class="mail-actions">
      <button class="copy-btn primary" ${copyAttr(body)}>Text kopieren</button>
      ${subject ? `<button class="copy-btn" ${copyAttr(subject)}>Betreff kopieren</button>` : ''}
      ${subject ? `<button class="copy-btn" ${copyAttr(`${subject}\n\n${body}`)}>Beides</button>` : ''}
    </div>
  </div>`;
}

const IMG_EXT = /\.(png|jpe?g|gif|webp|svg)$/i;
const LOCAL = /^(?:[A-Za-z]:[\\/]|\/(?!\/)|file:\/\/)/i;
const MD_IMG = /!\[([^\]\n]*)\]\(\s*<?((?:[A-Za-z]:[\\/]|file:\/\/|\/(?!\/))[^<>\n]*?)>?(\s+"[^"\n]*")?\s*\)/g;
const BARE_IMG = /^\s*`?((?:[A-Za-z]:[\\/]|\/(?!\/))[^`<>|"*?\n]*?\.(?:png|jpe?g|gif|webp|svg))`?\s*$/i;

/**
 * Local pictures Claude names: Markdown images get forward slashes (marked would eat the "\" in
 * "C:\Users\x\.claude") and <…> so spaces work; a line that is only an image path shows it too.
 * Code blocks stay as they are.
 */
function prepareImages(text: string): string {
  if (!/\.(png|jpe?g|gif|webp|svg)/i.test(text)) return text;
  let fence: string | null = null;
  return text
    .split('\n')
    .map((line) => {
      const f = line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (f) {
        if (!fence) fence = f[1];
        else if (f[1][0] === fence[0] && f[1].length >= fence.length) fence = null;
        return line;
      }
      if (fence) return line;
      const bare = line.match(BARE_IMG);
      if (bare) return `![](<${bare[1].trim().replace(/\\/g, '/')}>)`;
      return line.replace(MD_IMG, (_, alt: string, p: string, title?: string) => `![${alt}](<${p.trim().replace(/\\/g, '/')}>${title ?? ''})`);
    })
    .join('\n');
}

/** Where a Markdown image loads from: web and data images as they are, local files through Otterdeck. */
function imageSrc(href: string): string | null {
  if (/^https?:\/\//i.test(href) || /^data:image\/(png|jpe?g|gif|webp);/i.test(href)) return href;
  if (LOCAL.test(href) && IMG_EXT.test(href.replace(/[?#].*$/, ''))) return api.imageUrl(href);
  return null;
}

const marked = new Marked({
  gfm: true,
  breaks: true,
  hooks: {
    preprocess: prepareImages,
  },
  renderer: {
    image({ href, title, text }) {
      const src = imageSrc(href);
      if (!src) return esc(text);
      return `<img class="chat-img" src="${esc(src)}" alt="${esc(text)}"${title ? ` title="${esc(title)}"` : ''} loading="lazy">`;
    },
    code({ text, lang }) {
      if (/^(mail|e-?mail|email)$/i.test(lang ?? '')) return mailCard(text);
      const language = lang && hljs.getLanguage(lang) ? lang : null;
      const html = text
        .split('\n')
        .map((l) => highlightLine(l, language))
        .join('\n');
      return `<div class="code-wrap"><button class="copy-btn small" ${copyAttr(text)}>Kopieren</button><pre class="md-code"><code>${html}</code></pre></div>`;
    },
  },
});

// Links from Claude open outside the app window.
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

const cache = new Map<string, string>();

/** Claude's Markdown as safe HTML (sanitized, so a transcript can't inject scripts). */
export function renderMarkdown(text: string): string {
  const hit = cache.get(text);
  if (hit !== undefined) return hit;
  const html = DOMPurify.sanitize(marked.parse(text, { async: false }) as string, {
    USE_PROFILES: { html: true },
    ADD_ATTR: ['data-copy'],
  });
  if (cache.size > 500) cache.clear();
  cache.set(text, html);
  return html;
}

/**
 * Click handler for the copy buttons inside rendered Markdown (they are plain HTML, so one
 * delegated listener on the chat handles them all).
 */
export function handleCopyClick(e: React.MouseEvent) {
  const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-copy]');
  if (!btn) return;
  e.preventDefault();
  const text = decodeURIComponent(btn.dataset.copy ?? '');
  navigator.clipboard.writeText(text).then(() => {
    const label = btn.textContent;
    btn.textContent = 'Kopiert ✓';
    btn.classList.add('done');
    setTimeout(() => {
      btn.textContent = label;
      btn.classList.remove('done');
    }, 1400);
  });
}
