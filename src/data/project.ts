/** Proje formatları (Edits/Reels varsayılanı 9:16 dikey). */
export type AspectRatio = '9:16' | '16:9' | '1:1' | '4:5';
export type FitMode = 'fill' | 'fit';
export type ExportQuality = '720' | '1080' | '2160';

export const ASPECTS: { id: AspectRatio; label: string; hint: string }[] = [
  { id: '9:16', label: '9:16', hint: 'Reels · Shorts · TikTok' },
  { id: '16:9', label: '16:9', hint: 'YouTube · Yatay' },
  { id: '1:1', label: '1:1', hint: 'Kare gönderi' },
  { id: '4:5', label: '4:5', hint: 'Akış gönderisi' },
];

export const aspectValue = (a: AspectRatio) => {
  const [w, h] = a.split(':').map(Number);
  return w / h;
};

/** Kısa kenarı `quality` piksel olan, çift sayılı tuval boyutu. */
export function canvasSize(a: AspectRatio, quality: ExportQuality = '1080') {
  const short = Number(quality);
  const r = aspectValue(a);
  const even = (n: number) => Math.round(n / 2) * 2;
  return r >= 1 ? { width: even(short * r), height: short } : { width: short, height: even(short / r) };
}
