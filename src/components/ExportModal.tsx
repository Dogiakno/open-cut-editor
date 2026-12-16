import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { save } from '@tauri-apps/plugin-dialog';
import { CircleCheck, Download, FolderOpen, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import { useProjectStore } from '../store/useProjectStore';
import { toast } from '../store/useToastStore';
import { formatTimecode, layoutClips, toSource, totalDuration } from '../utils/time';
import { canvasSize, type ExportQuality } from '../data/project';
import { renderTextPng } from '../data/text';
import { lookById } from '../data/looks';
import { transitionsFor } from '../lib/visual';
import { toExportAudio } from '../lib/audioFx';
import { preflight } from '../lib/preflight';
import { useSettingsStore } from '../store/useSettingsStore';

type Range = { start: number; end: number } | null;

/**
 * Projeyi Rust `ExportRequest` yüküne çevirir. Aralık seçiliyse klipler, metinler ve
 * sesler o aralığa kırpılıp sıfıra kaydırılır.
 */
function buildRequest(
  s: ReturnType<typeof useProjectStore.getState>,
  range: Range,
  quality: ExportQuality,
  outputPath: string,
  normalizeAudio: boolean,
) {
  const total = totalDuration(s.clips);
  const r0 = range?.start ?? 0;
  const r1 = range?.end ?? total;
  const { width, height } = canvasSize(s.aspect, quality);

  const clips = [];
  const layout = layoutClips(s.clips);
  const trs = transitionsFor(layout);
  for (const item of layout) {
    const a = Math.max(r0, item.start);
    const b = Math.min(r1, item.end);
    if (b - a < 1e-3) continue;
    const c = item.clip;
    clips.push({
      file_path: c.filePath,
      source_in: toSource(item, a),
      source_out: b < item.end ? toSource(item, b) : c.sourceOut,
      speed: c.speed,
      volume: s.audioMuted ? 0 : c.volume,
      filter: c.filter,
      brightness: c.brightness,
      contrast: c.contrast,
      saturation: c.saturation,
      fade_in: a <= item.start + 1e-6 ? c.fadeIn : 0,
      fade_out: b >= item.end - 1e-6 ? c.fadeOut : 0,
      motion: c.motion,
      motion_amount: c.motionAmount,
      // Aralık klibi kestiyse o kenardaki geçiş uygulanmaz.
      trans_in: a <= item.start + 1e-6 && a > r0 + 1e-6 ? trs[item.index].inKind : 'none',
      trans_in_dur: trs[item.index].inHalf,
      trans_out: b >= item.end - 1e-6 && b < r1 - 1e-6 ? trs[item.index].outKind : 'none',
      trans_out_dur: trs[item.index].outHalf,
      temperature: c.temperature,
      vignette: c.vignette,
    });
  }

  const texts = s.texts
    .map((t) => ({ t, a: Math.max(r0, t.start), b: Math.min(r1, t.start + t.duration) }))
    .filter(({ a, b }) => b - a > 1e-3)
    .map(({ t, a, b }) => ({ png_base64: renderTextPng(t, width, height), start: a - r0, end: b - r0 }));

  const audios = s.audios
    .map((x) => ({ x, a: Math.max(r0, x.start), b: Math.min(r1, x.start + x.duration) }))
    .filter(({ b, a }) => b - a > 1e-3)
    .map(({ x, a, b }) => ({
      ...toExportAudio(x, s.audioMuted ? 0 : x.volume),
      start: a - r0,
      source_in: x.sourceIn + (a - x.start),
      duration: b - a,
      // Aralık öğeyi kestiyse solmalar kesilen pencereye kaydırılır.
      fade_in: Math.max(0, x.fadeIn - (a - x.start)),
      fade_out: Math.max(0, x.fadeOut - (x.start + x.duration - b)),
    }));

  const overlays = s.overlays
    .map((o) => ({ o, a: Math.max(r0, o.start), b: Math.min(r1, o.start + o.duration) }))
    .filter(({ a, b }) => b - a > 1e-3)
    .map(({ o, a, b }) => ({
      file_path: o.filePath,
      start: a - r0,
      source_in: o.sourceIn + (a - o.start),
      duration: b - a,
      x: o.x,
      y: o.y,
      scale: o.scale,
      opacity: o.opacity,
      volume: s.audioMuted ? 0 : o.volume,
    }));

  return { clips, texts, overlays, audios, width, height, fit: s.fit, normalize_audio: normalizeAudio, output_path: outputPath };
}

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
  const inPoint = useProjectStore((s) => s.inPoint);
  const outPoint = useProjectStore((s) => s.outPoint);
  const audioMuted = useProjectStore((s) => s.audioMuted);
  const aspect = useProjectStore((s) => s.aspect);
  const fit = useProjectStore((s) => s.fit);
  const textCount = useProjectStore((s) => s.texts.length);
  const sfxCount = useProjectStore((s) => s.audios.length);
  const overlayCount = useProjectStore((s) => s.overlays.length);
  const [quality, setQuality] = useState<ExportQuality>('1080');
  const [normalize, setNormalize] = useState(() => useSettingsStore.getState().normalizeAudio);
  const size = canvasSize(aspect, quality);
  const hasRange = inPoint !== null || outPoint !== null;
  const [rangeOnly, setRangeOnly] = useState(hasRange);

  const [outputPath, setOutputPath] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const fullTotal = totalDuration(clips);
  const range = rangeOnly && hasRange ? { start: inPoint ?? 0, end: outPoint ?? fullTotal } : null;
  const total = range ? range.end - range.start : fullTotal;
  const fxCount = clips.filter((c) => c.speed !== 1).length;
  const looks = [...new Set(clips.filter((c) => c.filter !== 'none').map((c) => lookById(c.filter).name))];
  const maxSrcH = Math.max(0, ...media.map((m) => Math.min(m.width, m.height)));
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
      const request = buildRequest(useProjectStore.getState(), range, quality, path, normalize);
      await invoke<string>('export_timeline', { request });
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
            <span>Kalite</span>
            <div className="seg">
              {(['720', '1080', '2160'] as ExportQuality[]).map((q) => (
                <button key={q} className={quality === q ? 'on' : ''} onClick={() => setQuality(q)} disabled={busy}>
                  {q === '2160' ? '4K' : `${q}p`}
                </button>
              ))}
            </div>
            <span>Çözünürlük</span>
            <strong>
              {size.width}×{size.height} · {aspect} · {fit === 'fill' ? 'doldur' : 'sığdır'}
              {maxSrcH > 0 && Number(quality) > maxSrcH && <em className="hint"> (kaynak {maxSrcH}p — büyütülecek)</em>}
            </strong>
            <span>Kare hızı</span>
            <strong>{Math.round(fps * 1000) / 1000} fps</strong>
            <span>Süre</span>
            <strong className="mono">{formatTimecode(total, fps)}</strong>
            <span>Klip sayısı</span>
            <strong>
              {clips.length}
              {silentCount > 0 && <em className="hint"> ({silentCount} sessiz klibe boş ses eklenecek)</em>}
            </strong>
            {fxCount > 0 && (
              <>
                <span>Hız efekti</span>
                <strong>{fxCount} klipte (ses perdesi korunur)</strong>
              </>
            )}
            {looks.length > 0 && (
              <>
                <span>Filtreler</span>
                <strong>{looks.join(', ')}</strong>
              </>
            )}
            {(textCount > 0 || sfxCount > 0 || overlayCount > 0) && (
              <>
                <span>Katmanlar</span>
                <strong>
                  {overlayCount} video · {textCount} metin · {sfxCount} ses
                </strong>
              </>
            )}
            {audioMuted && (
              <>
                <span>Ses</span>
                <strong className="hint">A1 sessize alınmış — çıktı sessiz olacak</strong>
              </>
            )}
          </div>

          {hasRange && (
            <label className="check-row">
              <input type="checkbox" checked={rangeOnly} onChange={(e) => setRangeOnly(e.target.checked)} disabled={phase === 'rendering'} />
              Yalnızca In–Out aralığını dışa aktar
              <span className="mono">
                ({formatTimecode(inPoint ?? 0, fps)} → {formatTimecode(outPoint ?? fullTotal, fps)})
              </span>
            </label>
          )}

          <Preflight quality={quality} />

          <label className="check-row" title="Instagram, TikTok ve YouTube'un hedeflediği ses seviyesi; platformlar sesini kısmaz">
            <input type="checkbox" checked={normalize} onChange={(e) => setNormalize(e.target.checked)} disabled={busy} />
            Ses seviyesini sosyal medyaya göre ayarla <span className="mono">(-14 LUFS)</span>
          </label>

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

/** Dışa aktarma öncesi kontrol listesi. */
function Preflight({ quality }: { quality: ExportQuality }) {
  const s = useProjectStore.getState();
  const warnings = preflight(s, Number(quality));
  if (warnings.length === 0)
    return <div className="preflight ok">✓ Kontrol tamam: güvenli alan, çözünürlük ve ses sorunsuz görünüyor.</div>;
  return (
    <ul className="preflight">
      {warnings.map((w) => (
        <li key={w.text} className={w.level}>
          {w.level === 'warn' ? '⚠' : 'ℹ'} {w.text}
        </li>
      ))}
    </ul>
  );
}
