import { Clapperboard, Download, FolderPlus, Redo2, Undo2 } from 'lucide-react';
import { useProjectStore } from '../store/useProjectStore';
import { importMedia } from '../lib/importMedia';

interface Props {
  onExport: () => void;
}

export function TopBar({ onExport }: Props) {
  const projectName = useProjectStore((s) => s.projectName);
  const setProjectName = useProjectStore((s) => s.setProjectName);
  const canUndo = useProjectStore((s) => s.past.length > 0);
  const canRedo = useProjectStore((s) => s.future.length > 0);
  const hasClips = useProjectStore((s) => s.clips.length > 0);
  const undo = useProjectStore((s) => s.undo);
  const redo = useProjectStore((s) => s.redo);

  return (
    <header className="topbar">
      <div className="topbar-left">
        <div className="brand">
          <Clapperboard size={18} />
          <span>Open Cut</span>
        </div>
        <span className="divider" />
        <input
          className="project-name"
          value={projectName}
          onChange={(e) => setProjectName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          spellCheck={false}
          aria-label="Proje adı"
        />
      </div>

      <div className="topbar-center">
        <button className="btn ghost" onClick={() => void importMedia()} title="Medya içe aktar">
          <FolderPlus size={15} /> İçe Aktar
        </button>
        <span className="divider" />
        <button className="btn icon ghost" onClick={undo} disabled={!canUndo} title="Geri al (⌘Z)">
          <Undo2 size={16} />
        </button>
        <button className="btn icon ghost" onClick={redo} disabled={!canRedo} title="İleri al (⌘⇧Z)">
          <Redo2 size={16} />
        </button>
      </div>

      <div className="topbar-right">
        <button className="btn primary" onClick={onExport} disabled={!hasClips} title="Dışa aktar">
          <Download size={15} /> Dışa Aktar
        </button>
      </div>
    </header>
  );
}
