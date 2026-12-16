import type { AudioItem, VoiceFx } from '../store/useProjectStore';

/** CapCut'taki ses değiştiricilere benzer hazır efektler. */
export const VOICE_FX: { id: VoiceFx; name: string }[] = [
  { id: 'none', name: 'Yok' },
  { id: 'radio', name: 'Radyo' },
  { id: 'phone', name: 'Telefon' },
  { id: 'megaphone', name: 'Megafon' },
  { id: 'echo', name: 'Yankı' },
  { id: 'hall', name: 'Salon' },
  { id: 'deep', name: 'Kalın ses' },
  { id: 'chipmunk', name: 'İnce ses' },
];

/** EQ hazırları (bas / orta / tiz, dB). */
export const EQ_PRESETS: { name: string; low: number; mid: number; high: number }[] = [
  { name: 'Düz', low: 0, mid: 0, high: 0 },
  { name: 'Konuşma netliği', low: -4, mid: 3, high: 2 },
  { name: 'Bas güçlendir', low: 6, mid: 0, high: 0 },
  { name: 'Parlak', low: -1, mid: 0, high: 5 },
  { name: 'Podcast', low: 2, mid: 2, high: 1 },
  { name: 'Uzak / boğuk', low: -3, mid: -2, high: -9 },
];

/** Rust `ExportAudio` yükü (snake_case). */
export function toExportAudio(a: AudioItem, volume = a.volume) {
  return {
    file_path: a.filePath,
    start: a.start,
    source_in: a.sourceIn,
    duration: a.duration,
    volume,
    duck: a.duck,
    fade_in: a.fadeIn,
    fade_out: a.fadeOut,
    pan: a.pan,
    eq_low: a.eqLow,
    eq_mid: a.eqMid,
    eq_high: a.eqHigh,
    denoise: a.denoise,
    pitch: a.pitch,
    compress: a.compress,
    voice_fx: a.voiceFx,
  };
}

/** Önizlemede (oynatma sırasında) uygulanabilen kısım: solma çarpanı. */
export function audioFadeGain(a: AudioItem, local: number): number {
  let k = 1;
  if (a.fadeIn > 0) k = Math.min(k, local / a.fadeIn);
  if (a.fadeOut > 0) k = Math.min(k, (a.duration - local) / a.fadeOut);
  return Math.max(0, Math.min(1, k));
}

/** Önizlemede birebir duyulmayan (yalnız "Efektli dinle" ve export'ta) ayarlar var mı? */
export function hasRenderOnlyFx(a: AudioItem): boolean {
  return a.eqLow !== 0 || a.eqMid !== 0 || a.eqHigh !== 0 || a.denoise > 0 || a.pitch !== 0 || a.compress || a.voiceFx !== 'none' || a.pan !== 0;
}
