import { useCallback, useRef, useState } from 'react';
import './App.css';
import { TopBar } from './components/TopBar';
import { MediaPool } from './components/MediaPool';
import { PreviewMonitor } from './components/PreviewMonitor';
import { Inspector } from './components/Inspector';
import { Timeline } from './components/Timeline';
import { ExportModal } from './components/ExportModal';
import { Toasts } from './components/Toasts';
import { usePlaybackEngine } from './hooks/usePlaybackEngine';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';

export default function App() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [exportOpen, setExportOpen] = useState(false);

  // Oynatma motoru <video> ile store arasındaki tek köprüdür.
  // App, currentTime'a abone OLMAZ; böylece oynatma sırasında ağaç yeniden çizilmez.
  usePlaybackEngine(videoRef);
  useKeyboardShortcuts(!exportOpen);

  const closeExport = useCallback(() => setExportOpen(false), []);

  return (
    <div className="app">
      <TopBar onExport={() => setExportOpen(true)} />
      <div className="workspace">
        <MediaPool />
        <PreviewMonitor videoRef={videoRef} />
        <Inspector />
      </div>
      <Timeline />
      {exportOpen && <ExportModal onClose={closeExport} />}
      <Toasts />
    </div>
  );
}
