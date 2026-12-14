/**
 * Metin katmanları. Aynı canvas çizim fonksiyonu hem önizlemede hem export'ta
 * kullanılır (export'ta PNG olarak FFmpeg'e verilir) — böylece önizleme ile çıktı birebir aynıdır.
 */
export type TextStyleId = 'classic' | 'box' | 'caption' | 'neon' | 'title' | 'outline';

export interface TextOverlay {
  id: string;
  text: string;
  start: number;
  duration: number;
  style: TextStyleId;
  /** Metin kutusunun merkezi, tuvale göre 0–1. */
  x: number;
  y: number;
  /** Yazı boyutu: tuval yüksekliğinin oranı (0.06 = %6). */
  size: number;
  color: string;
}

export const TEXT_STYLES: { id: TextStyleId; name: string; size: number; color: string; y: number }[] = [
  { id: 'classic', name: 'Klasik', size: 0.055, color: '#ffffff', y: 0.5 },
  { id: 'box', name: 'Kutu', size: 0.045, color: '#ffffff', y: 0.5 },
  { id: 'caption', name: 'Altyazı', size: 0.038, color: '#ffffff', y: 0.8 },
  { id: 'neon', name: 'Neon', size: 0.06, color: '#ff3df2', y: 0.45 },
  { id: 'title', name: 'Başlık', size: 0.075, color: '#ffe14d', y: 0.25 },
  { id: 'outline', name: 'Kontur', size: 0.065, color: '#ffffff', y: 0.15 },
];

export const TEXT_COLORS = ['#ffffff', '#111111', '#ffe14d', '#ff5a5f', '#ff3df2', '#7c5cff', '#2ec4ff', '#3ddc84'];

const FAMILY = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

const STYLE_FONT: Record<TextStyleId, { weight: number; upper?: boolean }> = {
  classic: { weight: 700 },
  box: { weight: 700 },
  caption: { weight: 600 },
  neon: { weight: 800 },
  title: { weight: 900, upper: true },
  outline: { weight: 900, upper: true },
};

export interface TextBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, h / 2, w / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** Açık renk mi? (Kutu stilinde metin/arka plan kontrastı için) */
const isLight = (hex: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return true;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * g + 0.114 * b > 150;
};

/**
 * Metni W×H boyutlu (şeffaf) bir tuval koordinat sisteminde `ctx`'e çizer.
 * Kutunun sınırlarını (piksel) döndürür.
 */
export function drawText(ctx: CanvasRenderingContext2D, o: TextOverlay, W: number, H: number): TextBox {
  const st = STYLE_FONT[o.style] ?? STYLE_FONT.classic;
  const px = Math.max(6, o.size * H);
  const raw = o.text.trim() || ' ';
  const lines = (st.upper ? raw.toLocaleUpperCase('tr') : raw).split('\n');
  ctx.font = `${st.weight} ${px}px ${FAMILY}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  const lineH = px * 1.22;
  const widths = lines.map((l) => ctx.measureText(l).width);
  const maxW = Math.max(...widths);
  const padX = px * 0.45;
  const padY = px * 0.25;
  const blockH = lineH * lines.length;
  const cx = o.x * W;
  const cy = o.y * H;
  const top = cy - blockH / 2;
  const box: TextBox = { x: cx - maxW / 2 - padX, y: top - padY, w: maxW + padX * 2, h: blockH + padY * 2 };

  ctx.save();
  if (o.style === 'box') {
    ctx.fillStyle = isLight(o.color) ? 'rgba(0,0,0,0.72)' : 'rgba(255,255,255,0.92)';
    roundRect(ctx, box.x, box.y, box.w, box.h, px * 0.3);
    ctx.fill();
  }
  lines.forEach((line, i) => {
    const y = top + lineH * (i + 0.5);
    if (o.style === 'caption') {
      const w = widths[i] + padX * 1.4;
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      roundRect(ctx, cx - w / 2, y - lineH / 2, w, lineH, px * 0.18);
      ctx.fill();
    }
    if (o.style === 'outline' || o.style === 'title') {
      ctx.lineJoin = 'round';
      ctx.lineWidth = px * (o.style === 'outline' ? 0.16 : 0.08);
      ctx.strokeStyle = '#000';
      ctx.strokeText(line, cx, y);
    }
    if (o.style === 'neon') {
      ctx.shadowColor = o.color;
      ctx.shadowBlur = px * 0.6;
      ctx.fillStyle = o.color;
      ctx.fillText(line, cx, y);
      ctx.shadowBlur = px * 0.25;
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = 0.85;
      ctx.fillText(line, cx, y);
      ctx.globalAlpha = 1;
      ctx.shadowBlur = 0;
      return;
    }
    if (o.style === 'classic') {
      ctx.shadowColor = 'rgba(0,0,0,0.55)';
      ctx.shadowBlur = px * 0.18;
      ctx.shadowOffsetY = px * 0.04;
    }
    ctx.fillStyle = o.color;
    ctx.fillText(line, cx, y);
    ctx.shadowBlur = 0;
    ctx.shadowOffsetY = 0;
  });
  ctx.restore();
  return box;
}

/** Metni tek başına W×H şeffaf PNG olarak çizer (export için). Base64 (önek olmadan) döndürür. */
export function renderTextPng(o: TextOverlay, W: number, H: number): string {
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  drawText(ctx, o, W, H);
  return c.toDataURL('image/png').split(',')[1];
}

/** Ölçüm için metin kutusunu hesaplar (çizmeden). */
let measureCtx: CanvasRenderingContext2D | null = null;
export function measureText(o: TextOverlay, W: number, H: number): TextBox {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  const ctx = measureCtx!;
  ctx.save();
  ctx.globalAlpha = 0;
  const b = drawText(ctx, o, W, H);
  ctx.restore();
  return b;
}
