import { useCallback, useEffect, useRef, useState } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import './App.css';
import { TopBar } from './components/TopBar';
import { LibraryPanel } from './components/LibraryPanel';
import { Inspector } from './components/Inspector';
import { ProgramMonitor } from './components/ProgramMonitor';
import { Timeline } from './components/Timeline';
import { ExportModal } from './components/ExportModal';
import { Toasts } from './components/Toasts';
import { ContextMenu, DragGhost, ShortcutsHelp } from './components/Overlays';
import { usePlaybackEngine } from './hooks/usePlaybackEngine';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useProjectStore } from './store/useProjectStore';
import { importPaths } from './lib/importMedia';
import { useDraftAutosave } from './lib/draft';

/** Finder'dan pencereye sürüklenen dosyaları içe aktarır. */
function useOsFileDrop() {
  const [over, setOver] = useState(false);
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    let disposed = false;
    try {
      getCurrentWebview()
        .onDragDropEvent((e) => {
          const p = e.payload;
          if (p.type === 'enter' || p.type === 'over') setOver(true);
          else if (p.type === 'leave') setOver(false);
          else if (p.type === 'drop') {
            setOver(false);
            void importPaths(p.paths);
          }
        })
        .then((f) => (disposed ? f() : (unlisten = f)))
        .catch(() => {});
    } catch {
      /* Tauri dışında (tarayıcı) çalışıyor */
    }
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
  return over;
}

export default function App() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const review = useProjectStore((s) => s.reviewMode);
  const fileOver = useOsFileDrop();

  // Oynatma motoru <video> ile store arasındaki tek köprüdür.
  // App, currentTime'a abone OLMAZ; böylece oynatma sırasında ağaç yeniden çizilmez.
  usePlaybackEngine(videoRef);
  useKeyboardShortcuts(!exportOpen);
  useDraftAutosave();

  const closeExport = useCallback(() => setExportOpen(false), []);

  return (
    <div className={`app${review ? ' reviewing' : ''}`}>
      <TopBar onExport={() => setExportOpen(true)} />
      <div className="workspace">
        <div className="row top">
          <LibraryPanel />
          <ProgramMonitor videoRef={videoRef} />
          <Inspector />
        </div>
        <div className="row bottom">
          <Timeline />
        </div>
      </div>
      {fileOver && (
        <div className="file-drop-overlay">
          <div>Video veya müzik dosyalarını bırak</div>
        </div>
      )}
      {exportOpen && <ExportModal onClose={closeExport} />}
      <ContextMenu />
      <ShortcutsHelp />
      <DragGhost />
      <Toasts />
    </div>
  );
}
