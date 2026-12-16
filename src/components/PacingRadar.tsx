import { useEffect, useMemo, useRef } from 'react';
import { useProjectStore } from '../store/useProjectStore';
import { useAnalysisStore } from '../store/useAnalysisStore';
import { useSettingsStore } from '../store/useSettingsStore';
import { useUiStore } from '../store/useUiStore';
import { computePacing, PACING_BIN } from '../lib/pacing';
import { SFX_LIBRARY, sfxPath } from '../data/sfx';

/**
 * Tempo radarı: cetvelin altında ince bir ısı şeridi (yeşil = akıcı, kırmızı = sıkıcı)
 * ve sıkıcı bölgeler için tıklanabilir işaretler (punch-in zoom, whoosh ekle, git).
 */
export function PacingRadar({ zoom }: { zoom: number }) {
  const on = useSettingsStore((s) => s.pacingRadar);
  const clips = useProjectStore((s) => s.clips);
  const texts = useProjectStore((s) => s.texts);
  const overlays = useProjectStore((s) => s.overlays);
  const audios = useProjectStore((s) => s.audios);
  const byFile = useAnalysisStore((s) => s.byFile);
  const ref = useRef<HTMLCanvasElement | null>(null);

  const pacing = useMemo(
    () =>
      computePacing({
        clips,
        texts,
        overlays,
        audios,
        analysis: (p) => {
          const e = byFile[p];
          return e?.status === 'ready' ? e.data : null;
        },
      }),
    [clips, texts, overlays, audios, byFile],
  );

  const width = Math.min(16000, pacing.scores.length * PACING_BIN * zoom);
  useEffect(() => {
    const c = ref.current;
    if (!c || !on) return;
    const n = pacing.scores.length;
    c.width = Math.max(1, n);
    c.height = 1;
    const ctx = c.getContext('2d')!;
    pacing.scores.forEach((v, i) => {
      // yeşil → sarı → kırmızı
      const hue = 140 - Math.min(1, v) * 140;
      ctx.fillStyle = `hsla(${hue}, 85%, 55%, ${0.35 + v * 0.6})`;
      ctx.fillRect(i, 0, 1, 1);
    });
  }, [pacing, on]);

  if (!on || pacing.scores.length === 0) return null;

  const openZone = (e: React.MouseEvent, z: { start: number; end: number }) => {
    e.stopPropagation();
    const st = useProjectStore.getState;
    useUiStore.getState().openContextMenu(e.clientX, e.clientY, [
      { label: `Sıkıcı bölge · ${(z.end - z.start).toFixed(1)} sn`, disabled: true, onSelect: () => {} },
      { separator: true },
      { label: 'Punch-in zoom ekle (yavaş yakınlaşma)', onSelect: () => st().punchIn(z.start + (z.end - z.start) * 0.35, z.end) },
      { label: 'Başına whoosh efekti ekle', onSelect: () => void addWhoosh(z.start + (z.end - z.start) * 0.35) },
      { label: 'Buraya git', onSelect: () => st().seek(z.start) },
    ]);
  };

  return (
    <div className="pacing-radar" title="Tempo radarı: kırmızı bölgelerde izleyici sıkılabilir. İşaretlere tıkla.">
      <canvas ref={ref} style={{ width }} />
      {pacing.zones.map((z) => (
        <button
          key={`${z.start}-${z.end}`}
          className="pacing-zone"
          style={{ left: z.start * zoom, width: Math.max(10, (z.end - z.start) * zoom) }}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => openZone(e, z)}
          title="Sıkıcı bölge — öneriler için tıkla"
        />
      ))}
    </div>
  );
}

async function addWhoosh(at: number) {
  const e = SFX_LIBRARY.find((x) => x.id === 'whoosh');
  if (!e) return;
  const filePath = await sfxPath(e);
  useProjectStore.getState().addAudios([
    { name: e.name, kind: 'sfx', filePath, duration: e.duration, mediaDuration: e.duration, volume: 0.5, start: Math.max(0, at - 0.4) },
  ]);
}
