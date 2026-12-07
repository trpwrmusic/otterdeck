import { useState, type ReactNode } from 'react';
import {
  ArrowRightLeft,
  ChevronDown,
  ChevronLeft,
  CloudUpload,
  FileCode2,
  FileDiff,
  GitCompare,
  MessageSquare,
  MoreHorizontal,
  Orbit,
  Plus,
  RotateCcw,
  Sparkles,
  SquareTerminal,
  X,
} from 'lucide-react';
import type { ProjectView, TabView } from '../../shared/types';
import { attentionOf } from './api';
import { ProjectAvatar, StatusMark } from './bits';
import { BottomSheet, SheetItem } from './mobile';

export interface PhoneViewTab {
  id: string;
  kind: 'diff' | 'file';
  path: string;
}

interface Props {
  project: ProjectView;
  tabs: TabView[];
  views: PhoneViewTab[];
  current: TabView | null;
  currentView: PhoneViewTab | null;
  mode: 'chat' | 'terminal';
  canHandoff: boolean;
  onBack: () => void;
  onActivate: (id: string | null) => void;
  onNewChat: () => void;
  onShell: () => void;
  onToggleView: () => void;
  onChanges: () => void;
  onHandoff: (t: TabView) => void;
  onContinue: (t: TabView) => void;
  onRestart: (t: TabView) => void;
  onClose: (t: TabView) => void;
  onCloseView: (v: PhoneViewTab) => void;
  /** Plan limits of this session's account, shown at the top of the ⋯ menu. */
  usage?: ReactNode;
}

const fileName = (p: string) => p.split('/').pop() ?? p;
const isAgent = (t: TabView | null): t is TabView => !!t && (t.kind === 'claude' || t.kind === 'agy');

function stateText(t: TabView) {
  if (t.status === 'waiting') return t.question || 'Wartet auf dich';
  if (t.status === 'working') return t.activity || 'Arbeitet …';
  if (t.status === 'done' && t.unseen) return 'Fertig, noch nicht angesehen';
  if (t.status === 'dormant') return 'Ruht, startet beim Öffnen';
  if (t.status === 'exited') return 'Beendet';
  if (t.kind === 'shell') return 'Shell';
  return t.kind === 'agy' ? 'Antigravity' : 'Claude';
}

function tabIcon(t: TabView) {
  const a = attentionOf([t]);
  if (a) return <StatusMark attention={a} size={14} />;
  if (t.kind === 'claude') return <Sparkles size={18} />;
  if (t.kind === 'agy') return <Orbit size={18} />;
  return <SquareTerminal size={18} />;
}

/**
 * Phone header of a project: back, the project with the session in front, and one "⋯".
 * The session name opens the list of sessions; "⋯" holds what you do with the one in front.
 */
export function PhoneSessionHead(props: Props) {
  const { project, tabs, views, current, currentView, mode } = props;
  const [sheet, setSheet] = useState<'sessions' | 'actions' | null>(null);
  const close = () => setSheet(null);
  const run = (f: () => void) => () => {
    setSheet(null);
    f();
  };
  const others = tabs.filter((t) => t.id !== current?.id && attentionOf([t]) && t.status !== 'working').length;
  const subtitle = currentView ? fileName(currentView.path) : current ? current.title : tabs.length ? 'Neue Sitzung' : 'Keine Sitzung offen';

  return (
    <>
      <header className="m-head">
        <button className="m-icon m-back" onClick={props.onBack} aria-label="Zurück zur Übersicht">
          <ChevronLeft size={26} strokeWidth={2.2} />
        </button>
        <button className="m-head-title" onClick={() => setSheet('sessions')} aria-label="Sitzungen in diesem Projekt">
          <ProjectAvatar project={project} size={32} />
          <span className="m-head-text">
            <span className="m-head-project">{project.displayName}</span>
            <span className="m-head-session">
              {current && attentionOf([current]) && <StatusMark attention={attentionOf([current])} size={11} />}
              <span className="m-head-session-name">{subtitle}</span>
              <ChevronDown size={14} className="m-head-chev" />
            </span>
          </span>
          {others > 0 && <span className="m-head-badge" aria-label={`${others} weitere Sitzungen brauchen dich`}>{others}</span>}
        </button>
        <button className={`m-icon m-more${sheet === 'actions' ? ' on' : ''}`} onClick={() => setSheet('actions')} aria-label="Mehr">
          <MoreHorizontal size={22} />
        </button>
      </header>

      {sheet === 'sessions' && (
        <BottomSheet title={project.displayName} onClose={close}>
          {tabs.map((t) => (
            <SheetItem
              key={t.id}
              icon={tabIcon(t)}
              label={t.title}
              sub={stateText(t)}
              on={t.id === current?.id && !currentView}
              onClick={run(() => props.onActivate(t.id))}
              trailing={
                <span
                  className="m-item-close"
                  role="button"
                  aria-label={`${t.title} schließen`}
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onClose(t);
                  }}
                >
                  <X size={16} />
                </span>
              }
            />
          ))}
          {views.map((v) => (
            <SheetItem
              key={v.id}
              icon={v.kind === 'diff' ? <FileDiff size={18} /> : <FileCode2 size={18} />}
              label={fileName(v.path)}
              sub={v.kind === 'diff' ? 'Änderungen' : 'Datei'}
              on={v.id === currentView?.id}
              onClick={run(() => props.onActivate(v.id))}
              trailing={
                <span
                  className="m-item-close"
                  role="button"
                  aria-label={`${fileName(v.path)} schließen`}
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onCloseView(v);
                  }}
                >
                  <X size={16} />
                </span>
              }
            />
          ))}
          {!tabs.length && !views.length && <p className="m-sheet-empty">Noch keine Sitzung in diesem Projekt.</p>}
          <div className="m-sheet-actions">
            <button className="m-pill primary big" onClick={run(props.onNewChat)} disabled={!project.exists}>
              <Plus size={18} /> Neuer Chat
            </button>
            <button className="m-pill big" onClick={run(props.onShell)} disabled={!project.exists}>
              <SquareTerminal size={18} /> Shell
            </button>
          </div>
        </BottomSheet>
      )}

      {sheet === 'actions' && (
        <BottomSheet onClose={close}>
          {props.usage && <div className="sheet-usage">{props.usage}</div>}
          {isAgent(current) && !currentView && (
            <SheetItem
              icon={mode === 'chat' ? <SquareTerminal size={18} /> : <MessageSquare size={18} />}
              label={mode === 'chat' ? 'Als Terminal ansehen' : 'Als Chat ansehen'}
              onClick={run(props.onToggleView)}
            />
          )}
          <SheetItem icon={<GitCompare size={18} />} label="Änderungen" sub={project.branch ? `Branch ${project.branch}` : undefined} onClick={run(props.onChanges)} />
          {isAgent(current) && !currentView && (
            <>
              {current.kind === 'claude' && props.canHandoff && (
                <SheetItem icon={<CloudUpload size={18} />} label="Abgeben" sub="Claude macht auf einem anderen Rechner weiter" onClick={run(() => props.onHandoff(current))} />
              )}
              <SheetItem
                icon={<ArrowRightLeft size={18} />}
                label="Mit anderem Anbieter fortsetzen"
                sub="z. B. wenn das Limit erreicht ist"
                onClick={run(() => props.onContinue(current))}
              />
              <SheetItem icon={<RotateCcw size={18} />} label="Sitzung neu starten" onClick={run(() => props.onRestart(current))} />
            </>
          )}
          {currentView ? (
            <SheetItem icon={<X size={18} />} label="Ansicht schließen" danger onClick={run(() => props.onCloseView(currentView))} />
          ) : (
            current && <SheetItem icon={<X size={18} />} label={current.kind === 'shell' ? 'Shell schließen' : 'Sitzung schließen'} danger onClick={run(() => props.onClose(current))} />
          )}
        </BottomSheet>
      )}
    </>
  );
}

/** Full-screen layer for the changes panel on the phone. */
export function PhoneLayer({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="m-layer" role="dialog" aria-modal="true">
      <header className="m-head">
        <button className="m-icon m-back" onClick={onClose} aria-label="Schließen">
          <ChevronLeft size={26} strokeWidth={2.2} />
        </button>
        <span className="m-layer-title">{title}</span>
      </header>
      <div className="m-layer-body">{children}</div>
    </div>
  );
}
