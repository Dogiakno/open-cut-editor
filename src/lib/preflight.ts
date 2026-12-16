import type { ProjectState } from '../store/useProjectStore';
import { layoutClips, totalDuration } from '../utils/time';

export interface Warning {
  level: 'warn' | 'info';
  text: string;
}

/** Dışa aktarma öncesi kontrol: platformda sorun çıkarabilecek şeyleri önceden yakalar. */
export function preflight(s: ProjectState, exportHeight: number): Warning[] {
  const out: Warning[] = [];
  const total = totalDuration(s.clips);
  const layout = layoutClips(s.clips);

  if (s.aspect === '9:16') {
    const hidden = s.texts.filter((t) => t.y > 0.78 || t.y < 0.11 || t.x > 0.85);
    if (hidden.length)
      out.push({ level: 'warn', text: `${hidden.length} metin Reels/TikTok arayüzünün altında kalabilir (güvenli alanın dışında).` });
  }

  const lowRes = new Set(
    s.clips
      .map((c) => s.media.find((m) => m.id === c.mediaId))
      .filter((m) => m && Math.min(m.width, m.height) > 0 && Math.min(m.width, m.height) < exportHeight * 0.66)
      .map((m) => m!.name),
  );
  if (lowRes.size) out.push({ level: 'warn', text: `Düşük çözünürlüklü kaynak büyütülecek, bulanık görünebilir: ${[...lowRes].slice(0, 3).join(', ')}` });

  const hasSound = s.clips.some((c) => c.hasAudio && c.volume > 0) || s.audios.length > 0 || s.overlays.some((o) => o.hasAudio && o.volume > 0);
  if (!hasSound || s.audioMuted) out.push({ level: 'info', text: 'Videoda hiç ses yok. Kısa videolarda müzik izlenmeyi artırır.' });

  const cut = s.audios.filter((a) => a.start + a.duration > total + 0.05);
  if (cut.length) out.push({ level: 'info', text: `${cut.length} ses öğesi videonun sonunda kesilecek.` });

  const overEnd = s.overlays.filter((o) => o.start + o.duration > total + 0.05);
  if (overEnd.length) out.push({ level: 'warn', text: `${overEnd.length} video katmanı ana videonun bitişini aşıyor; aşan kısım kesilecek.` });

  const offCanvas = s.overlays.filter((o) => o.x - o.scale / 2 < -0.05 || o.x + o.scale / 2 > 1.05);
  if (offCanvas.length) out.push({ level: 'info', text: `${offCanvas.length} video katmanı kısmen tuvalin dışında.` });

  const fpsSet = new Set(s.clips.map((c) => Math.round(c.fps)));
  if (fpsSet.size > 1) out.push({ level: 'info', text: `Farklı kare hızları karışık (${[...fpsSet].join(', ')} fps); çıktı ${Math.round(s.projectFps())} fps olacak.` });

  const longest = layout.reduce((m, l) => Math.max(m, l.end - l.start), 0);
  if (s.aspect === '9:16' && longest > 8 && s.clips.length > 0)
    out.push({ level: 'info', text: `En uzun çekim ${longest.toFixed(1)} sn. Kısa videoda 3–5 sn'de bir kesme tutmayı artırır.` });

  if (total > 90 && s.aspect === '9:16') out.push({ level: 'info', text: `Video ${Math.round(total)} sn: Reels/Shorts için 90 sn'den uzun.` });

  return out;
}
