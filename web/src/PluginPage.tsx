import { useEffect, useRef, useState } from 'react';
import { DynamicIcon, type IconName } from 'lucide-react/dynamic';
import { Puzzle, RotateCw } from 'lucide-react';
import type { PluginView } from '../../shared/types';

/** A plugin's icon from its plugin.json; the puzzle piece while loading or when the name is unknown. */
export function PluginIcon({ plugin, size = 16 }: { plugin: PluginView; size?: number }) {
  return <DynamicIcon name={plugin.icon as IconName} size={size} fallback={() => <Puzzle size={size} />} />;
}

/** Messages a plugin page may send to Otterdeck (see web/public/plugin-sdk.js). */
type PluginMsg = { otter: 'open-tab'; projectId: string; tabId: string | null } | { otter: 'toast'; text: string; sub?: string };

interface Props {
  plugin: PluginView;
  onOpenTab: (projectId: string, tabId: string | null) => void;
  onToast: (text: string, sub?: string) => void;
}

export function PluginPage({ plugin, onOpenTab, onToast }: Props) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== location.origin || e.source !== frame.current?.contentWindow) return;
      const m = e.data as PluginMsg;
      if (m?.otter === 'open-tab' && typeof m.projectId === 'string') onOpenTab(m.projectId, m.tabId ?? null);
      else if (m?.otter === 'toast' && typeof m.text === 'string') onToast(m.text.slice(0, 200), m.sub?.slice(0, 300));
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [onOpenTab, onToast]);

  useEffect(() => setLoaded(false), [plugin.id, reload]);

  if (plugin.error)
    return (
      <main className="pane plugin-page plugin-broken">
        <div className="plugin-broken-card">
          <Puzzle size={28} />
          <h2>{plugin.name} lässt sich nicht öffnen</h2>
          <p>{plugin.error}</p>
          <p className="faint">
            Ordner: <code>plugins/{plugin.id}</code> im Otterdeck-Datenordner. Sobald die Datei stimmt, erscheint das Plugin hier von selbst.
          </p>
        </div>
      </main>
    );

  return (
    <main className="pane plugin-page">
      <iframe
        key={`${plugin.id}:${reload}`}
        ref={frame}
        className={`plugin-frame${loaded ? ' ready' : ''}`}
        src={`/plugins/${plugin.id}/`}
        title={plugin.name}
        onLoad={() => setLoaded(true)}
      />
      {!loaded && (
        <div className="plugin-loading">
          <PluginIcon plugin={plugin} size={22} />
          <span>{plugin.name} wird geladen …</span>
        </div>
      )}
      <button className="plugin-reload icon-btn" title="Plugin neu laden" onClick={() => setReload((n) => n + 1)}>
        <RotateCw size={14} />
      </button>
    </main>
  );
}
