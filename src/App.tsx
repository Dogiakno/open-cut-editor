import { useEffect, useRef, useState } from 'react';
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
import { useUiStore } from './store/useUiStore';
import { installAppMenu } from './lib/appMenu';
import { SettingsModal } from './components/SettingsModal';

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

const closeExport = () => useUiStore.getState().setExportOpen(false);

export default function App() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const exportOpen = useUiStore((s) => s.exportOpen);
  const settingsOpen = useUiStore((s) => s.settingsOpen);
  const review = useProjectStore((s) => s.reviewMode);
  const fileOver = useOsFileDrop();

  // Oynatma motoru <video> ile store arasındaki tek köprüdür.
  // App, currentTime'a abone OLMAZ; böylece oynatma sırasında ağaç yeniden çizilmez.
  usePlaybackEngine(videoRef);
  useKeyboardShortcuts(!exportOpen);
  useDraftAutosave();
  useEffect(() => installAppMenu(), []);

  return (
    <div className={`app${review ? ' reviewing' : ''}`}>
      <TopBar onExport={() => useUiStore.getState().setExportOpen(true)} />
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
      {settingsOpen && <SettingsModal />}
      <ContextMenu />
      <ShortcutsHelp />
      <DragGhost />
      <Toasts />
    </div>
  );
}
