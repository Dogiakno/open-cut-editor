import { useEffect, useRef } from 'react';
import { useProjectStore } from '../store/useProjectStore';
import { drawText, measureText, type TextOverlay } from '../data/text';

const visibleAt = (texts: TextOverlay[], t: number) => texts.filter((o) => t >= o.start && t < o.start + o.duration);

/**
 * Önizleme üzerindeki metin katmanı. Export'taki PNG'lerle aynı `drawText` fonksiyonunu kullanır.
 * React yeniden çizimi yerine doğrudan store aboneliğiyle çizilir (oynatma sırasında ucuz).
 * Metne tıkla → seç, sürükle → taşı. Boş alana tıklamak oynat/durdur yapar.
 */
export function TextLayer({ onMiss }: { onMiss?: (e: React.PointerEvent, frame: DOMRect) => boolean }) {
  const ref = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d')!;
    let raf = 0;

    const draw = () => {
      raf = 0;
      const { texts, currentTime, selectedItem } = useProjectStore.getState();
      const dpr = window.devicePixelRatio || 1;
      const W = canvas.clientWidth;
      const H = canvas.clientHeight;
      if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
        canvas.width = Math.round(W * dpr);
        canvas.height = Math.round(H * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      for (const o of visibleAt(texts, currentTime)) {
        const box = drawText(ctx, o, W, H);
        if (selectedItem?.kind === 'text' && selectedItem.id === o.id) {
          ctx.save();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([5, 4]);
          ctx.strokeRect(box.x - 6, box.y - 6, box.w + 12, box.h + 12);
          ctx.restore();
        }
      }
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(draw);
    };

    const unsub = useProjectStore.subscribe((s, p) => {
      if (s.texts !== p.texts || s.selectedItem !== p.selectedItem) return schedule();
      if (s.currentTime !== p.currentTime && s.texts.length > 0) {
        // Yalnızca görünür metin kümesi değiştiyse yeniden çiz.
        const a = visibleAt(s.texts, s.currentTime).map((o) => o.id).join();
        const b = visibleAt(p.texts, p.currentTime).map((o) => o.id).join();
        if (a !== b) schedule();
      }
    });
    const ro = new ResizeObserver(schedule);
    ro.observe(canvas);
    schedule();
    return () => {
      unsub();
      ro.disconnect();
      cancelAnimationFrame(raf);
    };
  }, []);

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const canvas = ref.current!;
    const r = canvas.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    const s = useProjectStore.getState();
    const hit = visibleAt(s.texts, s.currentTime)
      .reverse()
      .find((o) => {
        const b = measureText(o, r.width, r.height);
        return px >= b.x - 8 && px <= b.x + b.w + 8 && py >= b.y - 8 && py <= b.y + b.h + 8;
      });
    if (!hit) {
      if (onMiss?.(e, r)) return;
      s.togglePlay();
      return;
    }
    e.stopPropagation();
    s.setIsPlaying(false);
    s.selectItem({ kind: 'text', id: hit.id });
    const ox = hit.x;
    const oy = hit.y;
    let moved = false;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - e.clientX) / r.width;
      const dy = (ev.clientY - e.clientY) / r.height;
      if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return;
      if (!moved) {
        moved = true;
        useProjectStore.getState().beginEdit(false);
      }
      // Merkeze ve üçte birlere hafif yapışma (Edits'teki kılavuz çizgileri gibi).
      const snap = (v: number) => [0.5, 1 / 3, 2 / 3].reduce((acc, g) => (Math.abs(v - g) < 0.012 ? g : acc), v);
      useProjectStore.getState().updateText(hit.id, { x: snap(ox + dx), y: snap(oy + dy) }, true);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (moved) useProjectStore.getState().endEdit();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return <canvas ref={ref} className="text-layer" onPointerDown={onPointerDown} />;
}
