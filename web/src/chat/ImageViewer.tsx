// Pictures in the chat: Claude's own (Markdown images, tool results) and yours, opened large on click.
import { createContext, useContext, useEffect, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { api } from '../api';
import './images.css';

/** The tab whose chat is shown, for images that load from its conversation. */
export const ChatTab = createContext('');

/** The images of a tool result (a Read of a picture, a screenshot), as thumbnails. */
export function ToolImages({ refId, count }: { refId: string; count: number }) {
  const tabId = useContext(ChatTab);
  if (!tabId) return null;
  return (
    <div className="tool-images">
      {Array.from({ length: Math.min(count, 8) }, (_, n) => (
        <img key={n} className="chat-img" src={api.toolImageUrl(tabId, refId, n)} alt="" loading="lazy" />
      ))}
    </div>
  );
}

function Viewer({ src, alt, onClose }: { src: string; alt: string; onClose: () => void }) {
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  return createPortal(
    <div className="img-viewer" onClick={onClose} role="dialog" aria-label={alt || 'Bild'}>
      <img src={src} alt={alt} onClick={(e) => e.stopPropagation()} />
      <button className="img-viewer-close" onClick={onClose} aria-label="Schließen">
        <X size={18} />
      </button>
    </div>,
    document.body,
  );
}

/**
 * Click on a picture in the chat opens it large; a picture that can't load (moved, or outside the
 * folders Otterdeck shows) becomes a short note. Returns the viewer to render.
 */
export function useImageViewer(scroller: RefObject<HTMLDivElement | null>) {
  const [open, setOpen] = useState<{ src: string; alt: string } | null>(null);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const click = (e: MouseEvent) => {
      const img = (e.target as HTMLElement).closest?.('img.chat-img, .bubble-file img') as HTMLImageElement | null;
      if (!img || img.classList.contains('failed')) return;
      e.preventDefault();
      e.stopPropagation();
      setOpen({ src: img.currentSrc || img.src, alt: img.alt });
    };
    // "error" doesn't bubble; seen here in the capture phase.
    const error = (e: Event) => {
      const img = e.target as HTMLElement;
      if (!(img instanceof HTMLImageElement) || !img.classList.contains('chat-img')) return;
      if (img.closest('.md')) {
        // Markdown HTML isn't React's: replace it with a note.
        const note = document.createElement('span');
        note.className = 'chat-img-missing';
        note.textContent = img.alt ? `Bild nicht verfügbar: ${img.alt}` : 'Bild nicht verfügbar';
        note.title = decodeURIComponent(img.getAttribute('src')?.replace(/^.*[?&]path=/, '') ?? '');
        img.replaceWith(note);
      } else img.classList.add('failed');
    };
    el.addEventListener('click', click);
    el.addEventListener('error', error, true);
    return () => {
      el.removeEventListener('click', click);
      el.removeEventListener('error', error, true);
    };
  }, [scroller]);
  return open ? <Viewer src={open.src} alt={open.alt} onClose={() => setOpen(null)} /> : null;
}
