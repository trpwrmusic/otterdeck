import { MoreHorizontal } from 'lucide-react';
import type { MenuItem } from './bits';
import { api } from './api';

type Toast = { text: string; sub?: string; action?: { label: string; run: () => void } };
const toast = (t: Toast) => window.dispatchEvent(new CustomEvent('otter:toast', { detail: t }));
const fail = (err: unknown) => toast({ text: String((err as Error).message ?? err) });

/** What can be done with a past chat: archive or bring back, delete for good (Claude chats only). */
export function chatMenuItems(chat: { sessionId: string; title: string; provider?: 'claude' | 'agy' }, archived: boolean, changed: () => void): MenuItem[] {
  const name = chat.title.length > 60 ? chat.title.slice(0, 59).trimEnd() + '…' : chat.title;
  const archive = (on: boolean) =>
    api
      .archiveChat(chat.sessionId, on)
      .then(() => {
        changed();
        toast({
          text: on ? `„${name}“ archiviert` : `„${name}“ ist zurück`,
          sub: on ? 'Unter Chats → Archiv' : undefined,
          action: { label: 'Rückgängig', run: () => api.archiveChat(chat.sessionId, !on).then(changed, fail) },
        });
      })
      .catch(fail);
  const items: MenuItem[] = [
    archived ? { label: 'Aus dem Archiv holen', onClick: () => archive(false) } : { label: 'Archivieren', hint: 'Ausblenden', onClick: () => archive(true) },
  ];
  if (chat.provider !== 'agy')
    items.push({
      label: 'Löschen',
      danger: true,
      separatorBefore: true,
      confirm: 'Endgültig vom Gerät löschen?',
      onClick: () =>
        api
          .deleteChat(chat.sessionId)
          .then(() => {
            changed();
            toast({ text: `„${name}“ gelöscht` });
          })
          .catch(fail),
    });
  return items;
}

/** The "…" on a chat card; opens the menu below it. */
export function CardMore({ onMenu }: { onMenu: (x: number, y: number) => void }) {
  return (
    <button
      className="card-more"
      title="Mehr"
      aria-label="Mehr"
      onClick={(e) => {
        e.stopPropagation();
        const r = e.currentTarget.getBoundingClientRect();
        onMenu(r.left, r.bottom + 4);
      }}
    >
      <MoreHorizontal size={16} />
    </button>
  );
}
