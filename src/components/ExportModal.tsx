import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { save } from '@tauri-apps/plugin-dialog';
import { CircleCheck, Download, FolderOpen, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import { useProjectStore } from '../store/useProjectStore';
import { toast } from '../store/useToastStore';
import { formatTimecode, totalDuration } from '../utils/time';

interface Props {
  onClose: () => void;
}

type Phase = 'idle' | 'rendering' | 'done' | 'error';

interface ProgressPayload {
  progress: number;
  out_time: number;
}

const sanitize = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'export';

export function ExportModal({ onClose }: Props) {
  const clips = useProjectStore((s) => s.clips);
  const media = useProjectStore((s) => s.media);
  const projectName = useProjectStore((s) => s.projectName);
  const fps = useProjectStore((s) => s.projectFps());

  const [outputPath, setOutputPath] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const total = totalDuration(clips);
  const first = media.find((m) => m.id === clips[0]?.mediaId);
  const silentCount = clips.filter((c) => !c.hasAudio).length;

  useEffect(() => {
    const un = listen<ProgressPayload>('export-progress', (e) => setProgress(e.payload.progress));
    return () => {
      void un.then((f) => f());
    };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && phase !== 'rendering') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [phase, onClose]);

  const choosePath = async () => {
    const p = await save({
      defaultPath: `${sanitize(projectName)}.mp4`,
      filters: [{ name: 'MP4 Video', extensions: ['mp4'] }],
    });
    if (p) setOutputPath(p);
  };

  const start = async () => {
    let path = outputPath;
    if (!path) {
      path = await save({
        defaultPath: `${sanitize(projectName)}.mp4`,
        filters: [{ name: 'MP4 Video', extensions: ['mp4'] }],
      });
      if (!path) return;
      setOutputPath(path);
    }
    useProjectStore.getState().setIsPlaying(false);
    setPhase('rendering');
    setProgress(0);
    setError(null);
    try {
      const payload = clips.map((c) => ({
        file_path: c.filePath,
        source_in: c.sourceIn,
        source_out: c.sourceOut,
      }));
      await invoke<string>('export_timeline', { clips: payload, outputPath: path });
      setProgress(1);
      setPhase('done');
      toast.success('Dışa aktarma tamamlandı', path);
    } catch (err) {
      const msg = String(err);
      setError(msg);
      setPhase('error');
      if (!msg.includes('iptal')) toast.error('Render başarısız', msg.split('\n').slice(-3).join('\n'));
    }
  };

  const cancel = async () => {
    try {
      await invoke('cancel_export');
    } catch {
      /* zaten bitmiş olabilir */
    }
  };

  const busy = phase === 'rendering';
  const pct = Math.round(progress * 100);

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="export-title">
        <div className="modal-header">
          <h2 id="export-title">
            <Download size={16} /> Dışa Aktar
          </h2>
          <button className="btn icon ghost" onClick={onClose} disabled={busy} title="Kapat">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div className="export-grid">
            <span>Format</span>
            <strong>MP4 · H.264 / AAC</strong>
            <span>Çözünürlük</span>
            <strong>{first ? `${first.width}×${first.height}` : '—'}</strong>
            <span>Kare hızı</span>
            <strong>{Math.round(fps * 1000) / 1000} fps</strong>
            <span>Süre</span>
            <strong className="mono">{formatTimecode(total, fps)}</strong>
            <span>Klip sayısı</span>
            <strong>
              {clips.length}
              {silentCount > 0 && <em className="hint"> ({silentCount} sessiz klibe boş ses eklenecek)</em>}
            </strong>
          </div>

          <div className="export-path">
            <span className="path-text" title={outputPath ?? ''}>
              {outputPath ?? 'Çıktı konumu seçilmedi'}
            </span>
            <button className="btn ghost" onClick={choosePath} disabled={busy}>
              <FolderOpen size={14} /> Konum seç
            </button>
          </div>

          {phase !== 'idle' && (
            <div className={`export-status ${phase}`}>
              <div className="status-line">
                {phase === 'rendering' && (
                  <>
                    <LoaderCircle size={15} className="spin" /> Render alınıyor… <span className="mono">{pct}%</span>
                  </>
                )}
                {phase === 'done' && (
                  <>
                    <CircleCheck size={15} /> Tamamlandı
                  </>
                )}
                {phase === 'error' && (
                  <>
                    <TriangleAlert size={15} /> {error?.includes('iptal') ? 'İptal edildi' : 'Render hatası'}
                  </>
                )}
              </div>
              <div className="progress">
                <div className="progress-bar" style={{ width: `${phase === 'done' ? 100 : pct}%` }} />
              </div>
              {phase === 'error' && error && !error.includes('iptal') && <pre className="error-log">{error}</pre>}
            </div>
          )}
        </div>

        <div className="modal-footer">
          {busy ? (
            <button className="btn danger" onClick={cancel}>
              İptal
            </button>
          ) : (
            <button className="btn ghost" onClick={onClose}>
              Kapat
            </button>
          )}
          <button className="btn primary" onClick={start} disabled={busy || clips.length === 0}>
            {phase === 'done' || phase === 'error' ? 'Tekrar render al' : 'Render başlat'}
          </button>
        </div>
      </div>
    </div>
  );
}
