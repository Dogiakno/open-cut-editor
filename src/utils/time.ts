import type { TimelineClip } from '../store/useProjectStore';

/** Bir klibin timeline üzerindeki süresi (saniye), hız dahil. */
export const clipDuration = (c: TimelineClip) => Math.max(0, c.sourceOut - c.sourceIn) / (c.speed || 1);

export interface LaidOutClip {
  clip: TimelineClip;
  index: number;
  /** Timeline üzerindeki başlangıç (saniye). */
  start: number;
  /** Timeline üzerindeki bitiş (saniye). */
  end: number;
}

/** Klipleri ardışık (ripple) olarak timeline'a yerleştirir. */
export function layoutClips(clips: TimelineClip[]): LaidOutClip[] {
  let acc = 0;
  return clips.map((clip, index) => {
    const start = acc;
    acc += clipDuration(clip);
    return { clip, index, start, end: acc };
  });
}

export const totalDuration = (clips: TimelineClip[]) => clips.reduce((acc, c) => acc + clipDuration(c), 0);

export interface ClipLocation extends LaidOutClip {
  /** Kaynak dosya içindeki zaman (saniye). */
  local: number;
}

/** Timeline zamanını, klibin kaynak dosyasındaki zamana çevirir. */
export const toSource = (item: LaidOutClip, time: number) =>
  item.clip.sourceIn + Math.max(0, time - item.start) * (item.clip.speed || 1);

/** Kaynak zamanı timeline zamanına çevirir. */
export const toTimeline = (item: LaidOutClip, sourceTime: number) =>
  item.start + Math.max(0, sourceTime - item.clip.sourceIn) / (item.clip.speed || 1);

/**
 * Timeline zamanına karşılık gelen klibi ve kaynak dosya içindeki zamanı bulur.
 * Zaman toplam sürenin sonundaysa son klibin son karesini döndürür.
 */
export function locateTime(clips: TimelineClip[], time: number, frameDur = 1 / 30): ClipLocation | null {
  const layout = layoutClips(clips);
  if (layout.length === 0) return null;
  // Kayan nokta hatası: klip sınırına çok yakın zamanlar bir sonraki klibe aittir.
  const EPS = 1e-6;
  for (const item of layout) {
    if (time >= item.start - EPS && time < item.end - EPS) {
      return { ...item, local: toSource(item, time) };
    }
  }
  const last = layout[layout.length - 1];
  if (time >= last.end - EPS) {
    return { ...last, local: Math.max(last.clip.sourceIn, last.clip.sourceOut - frameDur) };
  }
  const first = layout[0];
  return { ...first, local: first.clip.sourceIn };
}

/** Klip sınırları (edit point'ler), 0 ve son dahil. */
export function editPoints(clips: TimelineClip[]): number[] {
  const pts = [0];
  for (const l of layoutClips(clips)) pts.push(l.end);
  return pts;
}

/** Saniyeyi HH:MM:SS:FF timecode biçimine çevirir. */
export function formatTimecode(seconds: number, fps: number): string {
  const nominal = Math.max(1, Math.round(fps));
  const totalFrames = Math.floor(Math.max(0, seconds) * nominal + 1e-6);
  const ff = totalFrames % nominal;
  const totalSec = Math.floor(totalFrames / nominal);
  const ss = totalSec % 60;
  const mm = Math.floor(totalSec / 60) % 60;
  const hh = Math.floor(totalSec / 3600);
  const p = (n: number) => n.toString().padStart(2, '0');
  return `${p(hh)}:${p(mm)}:${p(ss)}:${p(ff)}`;
}

/** Kısa insan-okur süre: 1:05.3 gibi. */
export function formatShort(seconds: number): string {
  const s = Math.max(0, seconds);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return m > 0 ? `${m}:${rest.toFixed(1).padStart(4, '0')}` : `${rest.toFixed(2)}s`;
}

/** 1.5 → "1.5×", 0.25 → "0.25×" */
export const formatSpeed = (speed: number) => `${Number(speed.toFixed(2))}×`;

/** Zamanı en yakın kare sınırına yuvarlar. */
export const snapToFrame = (t: number, fps: number) => Math.round(t * fps) / fps;
