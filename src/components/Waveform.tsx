import { useEffect, useRef } from 'react';
import { useAnalysisStore, WAVEFORM_RATE } from '../store/useAnalysisStore';
import { useSettingsStore } from '../store/useSettingsStore';

/**
 * Gerçek ses dalga formu (+ isteğe bağlı ritim vuruşları). Analiz önbellekte yoksa arka planda başlatılır.
 * `from`–`to`: dosya içindeki kaynak aralığı; `width` piksel genişliğe sığdırılır (hız dahil).
 */
export function Waveform({
  filePath,
  mediaDuration,
  from,
  to,
  width,
  beats = false,
  color = 'rgba(255,255,255,0.55)',
}: {
  filePath: string;
  mediaDuration: number;
  from: number;
  to: number;
  width: number;
  beats?: boolean;
  color?: string;
}) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const entry = useAnalysisStore((s) => s.byFile[filePath]);
  const show = useSettingsStore((s) => s.showWaveforms);

  useEffect(() => {
    if (!entry && show) void useAnalysisStore.getState().analyze(filePath, mediaDuration).catch(() => {});
  }, [entry, filePath, mediaDuration, show]);

  const data = entry?.status === 'ready' ? entry.data : null;
  const w = Math.max(1, Math.min(8000, Math.round(width)));

  useEffect(() => {
    const c = ref.current;
    if (!c || !data) return;
    const dpr = window.devicePixelRatio || 1;
    const h = c.clientHeight || 24;
    c.width = w * dpr;
    c.height = h * dpr;
    const ctx = c.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const span = Math.max(1e-3, to - from);
    ctx.fillStyle = color;
    const mid = h / 2;
    for (let x = 0; x < w; x += 2) {
      const a = Math.floor((from + (x / w) * span) * WAVEFORM_RATE);
      const b = Math.max(a + 1, Math.floor((from + ((x + 2) / w) * span) * WAVEFORM_RATE));
      let peak = 0;
      for (let i = a; i < b && i < data.waveform.length; i++) peak = Math.max(peak, data.waveform[i] ?? 0);
      const bar = Math.max(1, peak * (h - 4));
      ctx.fillRect(x, mid - bar / 2, 1.4, bar);
    }
    if (beats) {
      ctx.fillStyle = 'rgba(255, 225, 77, 0.9)';
      for (const t of data.beats) {
        if (t < from || t >= to) continue;
        ctx.fillRect(((t - from) / span) * w, 0, 1, h);
      }
    }
  }, [data, from, to, w, beats, color]);

  if (!data || !show) return null;
  return <canvas ref={ref} className="waveform" style={{ width: w }} />;
}
