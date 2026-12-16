/**
 * Klip başına zamana bağlı görsel durum: hareket (Ken Burns), kesme geçişleri, solma, renk sıcaklığı.
 *
 * ÖNİZLEME = ÇIKTI: Buradaki her eğri `src-tauri/src/lib.rs` içindeki FFmpeg ifadeleriyle
 * (motion_zoompan, temperature_gains, fade) birebir aynı formülü kullanır.
 */
import type { LaidOutClip } from '../utils/time';

export type MotionKind = 'none' | 'zoomIn' | 'zoomOut' | 'panLeft' | 'panRight';
export type TransitionKind = 'none' | 'black' | 'flash' | 'zoom';

export const MOTIONS: { id: MotionKind; name: string; hint: string }[] = [
  { id: 'none', name: 'Yok', hint: 'Sabit kadraj' },
  { id: 'zoomIn', name: 'Yakınlaş', hint: 'Yavaşça içeri zoom' },
  { id: 'zoomOut', name: 'Uzaklaş', hint: 'Yavaşça dışarı zoom' },
  { id: 'panLeft', name: 'Sola kay', hint: 'Kamera sola kayar' },
  { id: 'panRight', name: 'Sağa kay', hint: 'Kamera sağa kayar' },
];

export const TRANSITIONS: { id: TransitionKind; name: string; hint: string }[] = [
  { id: 'none', name: 'Kesme', hint: 'Düz kesme' },
  { id: 'black', name: 'Siyaha geçiş', hint: 'Siyaha karar, siyahtan açılır' },
  { id: 'flash', name: 'Flaş', hint: 'Beyaz parlama' },
  { id: 'zoom', name: 'Zoom', hint: 'Kesmeye doğru hızla zoom' },
];

/** Zoom geçişinin kesme anındaki tepe büyütmesi (lib.rs → ZOOM_PUNCH). */
export const ZOOM_PUNCH = 0.35;

/** Sıcaklık → (R, G, B) kanal çarpanları (lib.rs → temperature_gains). */
export function temperatureGains(t: number): [number, number, number] {
  const v = Math.max(-1, Math.min(1, t));
  return v >= 0 ? [1, 1 - 0.06 * v, 1 - 0.3 * v] : [1 + 0.3 * v, 1 + 0.06 * v, 1];
}

export interface Transitions {
  inKind: TransitionKind;
  inHalf: number;
  outKind: TransitionKind;
  outHalf: number;
}

/**
 * Her klibin giriş/çıkış geçişleri. Geçiş, bir klibin `transition` alanında saklanır ve
 * sonraki klibe kesmede uygulanır; süre iki klibe eşit bölünür ve hiçbir klibin yarısını aşamaz.
 */
export function transitionsFor(layout: LaidOutClip[]): Transitions[] {
  const out: Transitions[] = layout.map(() => ({ inKind: 'none', inHalf: 0, outKind: 'none', outHalf: 0 }));
  for (let i = 0; i < layout.length - 1; i++) {
    const a = layout[i];
    const b = layout[i + 1];
    const kind = a.clip.transition;
    if (kind === 'none' || a.clip.transitionDur <= 0) continue;
    const half = Math.min(a.clip.transitionDur / 2, (a.end - a.start) / 2, (b.end - b.start) / 2);
    if (half <= 0) continue;
    out[i].outKind = kind;
    out[i].outHalf = half;
    out[i + 1].inKind = kind;
    out[i + 1].inHalf = half;
  }
  return out;
}

export interface ClipVisual {
  /** Görüntü opaklığı (solma + siyaha geçiş). Altında siyah tuval vardır. */
  opacity: number;
  /** Beyaz flaş katmanının opaklığı. */
  flash: number;
  /** Merkezden ölçek (Ken Burns × zoom geçişi). */
  scale: number;
  /** Yatay kaydırma, genişliğin oranı olarak (CSS translateX). */
  shiftX: number;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/** Klibin kendi yerel zamanındaki (0…dur) görsel durumu. */
export function visualAt(item: LaidOutClip, tr: Transitions, local: number): ClipVisual {
  const c = item.clip;
  const dur = Math.max(1e-3, item.end - item.start);
  const t = Math.max(0, Math.min(dur, local));
  const u = t / dur;
  const a = Math.max(0, Math.min(0.5, c.motionAmount));

  let z = 1;
  let p = 0.5;
  if (a > 0) {
    if (c.motion === 'zoomIn') z = 1 + a * u;
    else if (c.motion === 'zoomOut') z = 1 + a * (1 - u);
    else if (c.motion === 'panLeft') (z = 1 + a), (p = 1 - u);
    else if (c.motion === 'panRight') (z = 1 + a), (p = u);
  }
  if (tr.inKind === 'zoom' && tr.inHalf > 0) z *= 1 + ZOOM_PUNCH * Math.max(0, 1 - t / tr.inHalf) ** 2;
  if (tr.outKind === 'zoom' && tr.outHalf > 0) z *= 1 + ZOOM_PUNCH * Math.max(0, (t - (dur - tr.outHalf)) / tr.outHalf) ** 2;

  // FFmpeg `fade`: doğrusal.
  let opacity = 1;
  let flash = 0;
  if (c.fadeIn > 0) opacity = Math.min(opacity, clamp01(t / c.fadeIn));
  if (c.fadeOut > 0) opacity = Math.min(opacity, clamp01((dur - t) / c.fadeOut));
  for (const [kind, half, k] of [
    [tr.inKind, tr.inHalf, tr.inHalf > 0 ? clamp01(t / tr.inHalf) : 1],
    [tr.outKind, tr.outHalf, tr.outHalf > 0 ? clamp01((dur - t) / tr.outHalf) : 1],
  ] as const) {
    if (half <= 0) continue;
    if (kind === 'black') opacity *= k;
    else if (kind === 'flash') flash = Math.max(flash, 1 - k);
  }

  // zoompan: x = (iw - iw/z)·p → merkez kayması −(p − 0.5)(z − 1)·W
  return { opacity, flash, scale: z, shiftX: -(p - 0.5) * (z - 1) };
}
