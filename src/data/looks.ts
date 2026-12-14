/**
 * Filtre (look) kütüphanesi. Her filtrenin önizleme için bir CSS karşılığı var;
 * export'taki FFmpeg karşılığı Rust tarafında aynı `id` ile tanımlıdır (lib.rs → look_filter).
 * CSS ve FFmpeg renk matematiği birebir aynı değildir; önizleme yakın bir tahmindir.
 */
export interface LookPreset {
  id: string;
  name: string;
  css: string;
}

export const LOOKS: LookPreset[] = [
  { id: 'none', name: 'Orijinal', css: '' },
  { id: 'vivid', name: 'Canlı', css: 'saturate(1.5) contrast(1.08)' },
  { id: 'warm', name: 'Sıcak', css: 'sepia(0.25) saturate(1.2) hue-rotate(-6deg)' },
  { id: 'cool', name: 'Soğuk', css: 'saturate(1.05) hue-rotate(12deg) brightness(1.02)' },
  { id: 'cinematic', name: 'Sinematik', css: 'contrast(1.15) saturate(0.85) sepia(0.08)' },
  { id: 'dramatic', name: 'Dramatik', css: 'contrast(1.35) brightness(0.93) saturate(1.1)' },
  { id: 'faded', name: 'Soluk', css: 'contrast(0.8) brightness(1.08) saturate(0.8)' },
  { id: 'vintage', name: 'Vintage', css: 'sepia(0.45) contrast(0.9) brightness(1.05) saturate(0.9)' },
  { id: 'dreamy', name: 'Rüya', css: 'brightness(1.08) saturate(1.2) blur(0.6px)' },
  { id: 'bw', name: 'Siyah-Beyaz', css: 'grayscale(1)' },
  { id: 'noir', name: 'Noir', css: 'grayscale(1) contrast(1.4)' },
  { id: 'sepia', name: 'Sepya', css: 'sepia(1)' },
];

export const lookById = (id: string) => LOOKS.find((l) => l.id === id) ?? LOOKS[0];

export interface Adjustments {
  filter: string;
  brightness: number; // -0.5 … 0.5 (0 = değişmez)
  contrast: number; // 0.5 … 1.5 (1 = değişmez)
  saturation: number; // 0 … 2 (1 = değişmez)
}

/** Önizleme için CSS filter zinciri. */
export function cssFilterFor(a: Adjustments): string {
  const parts: string[] = [];
  const look = lookById(a.filter).css;
  if (look) parts.push(look);
  if (a.brightness !== 0) parts.push(`brightness(${(1 + a.brightness).toFixed(3)})`);
  if (a.contrast !== 1) parts.push(`contrast(${a.contrast.toFixed(3)})`);
  if (a.saturation !== 1) parts.push(`saturate(${a.saturation.toFixed(3)})`);
  return parts.join(' ');
}
