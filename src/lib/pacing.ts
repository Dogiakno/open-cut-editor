import type { AudioItem, OverlayClip, TimelineClip, TextOverlay } from '../store/useProjectStore';
import type { AudioAnalysis } from '../store/useAnalysisStore';
import { WAVEFORM_RATE } from '../store/useAnalysisStore';
import { layoutClips, totalDuration } from '../utils/time';

/**
 * Tempo radarı ("sıkıcı bölge" ısı haritası). Her 0.25 sn için 0–1 arası bir skor:
 *  - Görsel durağanlık: son görsel olaydan (kesme, katman, metin) bu yana geçen süre.
 *    Ken Burns hareketi olan klipte durağanlık daha yavaş birikir.
 *  - Ses tekdüzeliği: son 2 sn'deki ses enerjisinin değişkenliği (sessizlik = tamamen tekdüze).
 * Yüksek skor = izleyicinin kaydırıp geçme riski yüksek bölge.
 */
export const PACING_BIN = 0.25;

export interface Pacing {
  scores: number[];
  zones: { start: number; end: number; peak: number }[];
}

interface Input {
  clips: TimelineClip[];
  texts: TextOverlay[];
  overlays: OverlayClip[];
  audios: AudioItem[];
  analysis: (filePath: string) => AudioAnalysis | null;
}

const envAt = (a: AudioAnalysis, sec: number) => a.waveform[Math.floor(sec * WAVEFORM_RATE)] ?? 0;

export function computePacing({ clips, texts, overlays, audios, analysis }: Input): Pacing {
  const total = totalDuration(clips);
  const n = Math.ceil(total / PACING_BIN);
  if (n === 0) return { scores: [], zones: [] };
  const layout = layoutClips(clips);

  // Görsel olay zamanları
  const events = [0, ...layout.map((l) => l.end)];
  for (const o of overlays) events.push(o.start, o.start + o.duration);
  for (const t of texts) events.push(t.start, t.start + t.duration);
  events.sort((a, b) => a - b);

  // Ses enerjisi (ana iz + ses öğeleri), bilinmiyorsa null
  let known = false;
  const energy = new Float32Array(n);
  for (const l of layout) {
    const c = l.clip;
    if (!c.hasAudio || c.volume === 0) continue;
    const a = analysis(c.filePath);
    if (!a) continue;
    known = true;
    for (let i = Math.floor(l.start / PACING_BIN); i < Math.min(n, Math.ceil(l.end / PACING_BIN)); i++) {
      const src = c.sourceIn + (i * PACING_BIN - l.start) * c.speed;
      energy[i] = Math.max(energy[i], envAt(a, src) * c.volume);
    }
  }
  for (const au of audios) {
    const a = analysis(au.filePath);
    if (!a) continue;
    known = true;
    for (let i = Math.floor(au.start / PACING_BIN); i < Math.min(n, Math.ceil((au.start + au.duration) / PACING_BIN)); i++) {
      energy[i] = Math.max(energy[i], envAt(a, au.sourceIn + i * PACING_BIN - au.start) * au.volume);
    }
  }

  const win = Math.round(2 / PACING_BIN);
  const scores: number[] = new Array(n);
  let ev = 0;
  let li = 0;
  for (let i = 0; i < n; i++) {
    const t = i * PACING_BIN;
    while (ev + 1 < events.length && events[ev + 1] <= t) ev++;
    while (li + 1 < layout.length && layout[li].end <= t) li++;
    const moving = layout[li]?.clip.motion !== 'none';
    const still = Math.min(1, Math.max(0, (t - events[ev] - 2.5) / 3.5)) * (moving ? 0.4 : 1);

    let flat = 0.5;
    if (known) {
      let sum = 0;
      let sq = 0;
      let m = 0;
      for (let j = Math.max(0, i - win); j <= i; j++) {
        sum += energy[j];
        sq += energy[j] * energy[j];
        m++;
      }
      const mean = sum / m;
      const std = Math.sqrt(Math.max(0, sq / m - mean * mean));
      flat = mean < 0.02 ? 1 : 1 - Math.min(1, std / mean / 0.35);
    }
    scores[i] = still * (0.45 + 0.55 * flat);
  }

  // Sıkıcı bölgeler: skor ≥ 0.55 ve en az 1.5 sn.
  const zones: Pacing['zones'] = [];
  let z0 = -1;
  let peak = 0;
  for (let i = 0; i <= n; i++) {
    const hot = i < n && scores[i] >= 0.55;
    if (hot) {
      if (z0 < 0) (z0 = i), (peak = 0);
      peak = Math.max(peak, scores[i]);
    } else if (z0 >= 0) {
      const start = Math.max(0, z0 * PACING_BIN - 2.5);
      const end = Math.min(total, i * PACING_BIN);
      if (end - z0 * PACING_BIN >= 1.5) zones.push({ start, end, peak });
      z0 = -1;
    }
  }
  return { scores, zones };
}
