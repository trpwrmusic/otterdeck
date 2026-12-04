import { useEffect, useState, type ReactNode } from 'react';
import { AppWindow, House, MessagesSquare, Settings } from 'lucide-react';

/** Phone-sized window: the same breakpoint as responsive.css and mobile.css. */
export const PHONE_QUERY = '(max-width: 760px)';

export function usePhone() {
  const [phone, setPhone] = useState(() => window.matchMedia(PHONE_QUERY).matches);
  useEffect(() => {
    const m = window.matchMedia(PHONE_QUERY);
    const on = () => setPhone(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return phone;
}

/**
 * Keeps the app exactly as tall as the visible part of the screen, so the chat box sits right above
 * the on-screen keyboard (iOS shrinks only the visual viewport). `html.kb` marks an open keyboard.
 */
export function useVisualViewport(on: boolean) {
  useEffect(() => {
    const vv = window.visualViewport;
    const root = document.documentElement;
    if (!on || !vv) return;
    const update = () => {
      root.style.setProperty('--vv-h', `${Math.round(vv.height)}px`);
      root.style.setProperty('--vv-top', `${Math.round(vv.offsetTop)}px`);
      root.classList.toggle('kb', window.innerHeight - vv.height > 120);
    };
    update();
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      root.style.removeProperty('--vv-h');
      root.style.removeProperty('--vv-top');
      root.classList.remove('kb');
    };
  }, [on]);
}

/** A sheet from the bottom edge, in reach of the thumb. Tap outside or swipe it down to close. */
export function BottomSheet({ title, onClose, children, full }: { title?: ReactNode; onClose: () => void; children: ReactNode; full?: boolean }) {
  const [drag, setDrag] = useState<{ start: number; dy: number } | null>(null);
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="m-scrim" onClick={onClose}>
      <div
        className={`m-sheet${full ? ' full' : ''}`}
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
        style={drag && drag.dy > 0 ? { transform: `translateY(${drag.dy}px)`, transition: 'none' } : undefined}
      >
        <div
          className="m-grab"
          onTouchStart={(e) => setDrag({ start: e.touches[0].clientY, dy: 0 })}
          onTouchMove={(e) => drag && setDrag({ ...drag, dy: e.touches[0].clientY - drag.start })}
          onTouchEnd={() => {
            if (drag && drag.dy > 80) onClose();
            setDrag(null);
          }}
        >
          <span />
        </div>
        {title && <div className="m-sheet-title">{title}</div>}
        <div className="m-sheet-body">{children}</div>
      </div>
    </div>
  );
}

/** One row in a sheet: icon, label, optional second line. */
export function SheetItem({
  icon,
  label,
  sub,
  onClick,
  danger,
  on,
  trailing,
}: {
  icon?: ReactNode;
  label: ReactNode;
  sub?: ReactNode;
  onClick: () => void;
  danger?: boolean;
  on?: boolean;
  trailing?: ReactNode;
}) {
  return (
    <button className={`m-item${danger ? ' danger' : ''}${on ? ' on' : ''}`} onClick={onClick}>
      {icon && <span className="m-item-icon">{icon}</span>}
      <span className="m-item-text">
        <span className="m-item-label">{label}</span>
        {sub && <span className="m-item-sub">{sub}</span>}
      </span>
      {trailing}
    </button>
  );
}

export type PhoneSection = 'home' | 'chats' | 'apps' | 'settings';

/** The places of the app on the phone; hidden inside a session, where the chat box needs the edge. */
export function TabBar({ section, waiting, onGo }: { section: PhoneSection | null; waiting: number; onGo: (s: PhoneSection) => void }) {
  const item = (s: PhoneSection, label: string, icon: ReactNode, badge?: number) => (
    <button className={section === s ? 'on' : ''} onClick={() => onGo(s)} aria-current={section === s ? 'page' : undefined}>
      <span className="m-tab-icon">
        {icon}
        {!!badge && <span className="m-badge">{badge}</span>}
      </span>
      <span>{label}</span>
    </button>
  );
  return (
    <nav className="m-tabbar" aria-label="Bereiche">
      {item('home', 'Start', <House size={22} strokeWidth={section === 'home' ? 2.3 : 1.8} />, waiting)}
      {item('chats', 'Chats', <MessagesSquare size={22} strokeWidth={section === 'chats' ? 2.3 : 1.8} />)}
      {item('apps', 'Apps', <AppWindow size={22} strokeWidth={section === 'apps' ? 2.3 : 1.8} />)}
      {item('settings', 'Einstellungen', <Settings size={22} strokeWidth={section === 'settings' ? 2.3 : 1.8} />)}
    </nav>
  );
}
