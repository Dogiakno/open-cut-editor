import { useEffect, useRef } from 'react';
import { mediaSrc } from "../lib/media";
import { useProjectStore, type OverlayClip } from '../store/useProjectStore';
import { aspectValue } from '../data/project';

/** Katmanın tuval içindeki kutusu (0–1 oranları). Export'taki hesapla aynı. */
export function overlayBox(o: OverlayClip, canvasAspect: number) {
  const w = o.scale;
  const h = (o.scale * canvasAspect) / o.aspect;
  return { left: o.x - w / 2, top: o.y - h / 2, w, h };
}

const isActive = (o: OverlayClip, t: number) => t >= o.start && t < o.start + o.duration;

/** Merkeze ve kenarlara hafif yapışma. */
const snap = (v: number) => [0.5, 1 / 3, 2 / 3].reduce((acc, g) => (Math.abs(v - g) < 0.012 ? g : acc), v);

/**
 * Önizleme tuvalinde boş alana (metin dışı) basıldığında çağrılır: bir katmana denk geliyorsa
 * seçer ve sürüklemeye başlar; `true` döner. `frame` tuval elemanının ekran dikdörtgeni.
 */
export function overlayPointerDown(e: React.PointerEvent, frame: DOMRect): boolean {
  const s = useProjectStore.getState();
  const ar = aspectValue(s.aspect);
  const px = (e.clientX - frame.left) / frame.width;
  const py = (e.clientY - frame.top) / frame.height;
  const hit = [...s.overlays].reverse().find((o) => {
    if (!isActive(o, s.currentTime)) return false;
    const b = overlayBox(o, ar);
    return px >= b.left && px <= b.left + b.w && py >= b.top && py <= b.top + b.h;
  });
  if (!hit) return false;

  e.stopPropagation();
  s.setIsPlaying(false);
  s.selectItem({ kind: 'overlay', id: hit.id });
  const ox = hit.x;
  const oy = hit.y;
  let moved = false;
  const move = (ev: PointerEvent) => {
    if (!moved && Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 3) return;
    if (!moved) {
      moved = true;
      useProjectStore.getState().beginEdit(false);
    }
    const x = snap(ox + (ev.clientX - e.clientX) / frame.width);
    const y = snap(oy + (ev.clientY - e.clientY) / frame.height);
    useProjectStore.getState().updateOverlay(hit.id, { x, y }, true);
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    if (moved) useProjectStore.getState().endEdit();
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  return true;
}

/**
 * Video katmanları (V2). Her katman için bir <video>; oynatma ana motordan bağımsız
 * olarak playhead'e göre senkronlanır (sapma > 0.3 sn ise düzeltilir).
 */
export function OverlayLayer() {
  const overlays = useProjectStore((s) => s.overlays);
  const aspect = useProjectStore((s) => s.aspect);
  const selectedId = useProjectStore((s) => (s.selectedItem?.kind === 'overlay' ? s.selectedItem.id : null));
  const videos = useRef(new Map<string, HTMLVideoElement>());
  const boxes = useRef(new Map<string, HTMLDivElement>());
  const selRef = useRef<HTMLDivElement | null>(null);
  const ar = aspectValue(aspect);

  useEffect(() => {
    const sync = () => {
      const s = useProjectStore.getState();
      const t = s.currentTime;
      const forward = s.isPlaying && s.shuttleRate > 0;
      const selId = s.selectedItem?.kind === 'overlay' ? s.selectedItem.id : null;
      let selVisible = false;
      for (const o of s.overlays) {
        const v = videos.current.get(o.id);
        const box = boxes.current.get(o.id);
        if (!v || !box) continue;
        const active = isActive(o, t);
        box.style.visibility = active ? 'visible' : 'hidden';
        if (o.id === selId) selVisible = active;
        if (!active) {
          if (!v.paused) v.pause();
          continue;
        }
        const target = o.sourceIn + (t - o.start);
        const vol = s.audioMuted || !forward ? 0 : o.volume;
        if (Math.abs(v.volume - vol) > 1e-3) v.volume = vol;
        if (forward) {
          const rate = s.shuttleRate;
          if (Math.abs(v.playbackRate - rate) > 1e-3) v.playbackRate = rate;
          if (v.paused) {
            if (Math.abs(v.currentTime - target) > 0.05) v.currentTime = target;
            v.play().catch(() => {});
          } else if (Math.abs(v.currentTime - target) > 0.3) {
            v.currentTime = target;
          }
        } else {
          if (!v.paused) v.pause();
          if (!v.seeking && Math.abs(v.currentTime - target) > 0.02) v.currentTime = target;
        }
      }
      if (selRef.current) selRef.current.style.visibility = selVisible ? 'visible' : 'hidden';
    };

    sync();
    const unsub = useProjectStore.subscribe((s, p) => {
      if (
        s.currentTime !== p.currentTime ||
        s.isPlaying !== p.isPlaying ||
        s.overlays !== p.overlays ||
        s.shuttleRate !== p.shuttleRate ||
        s.audioMuted !== p.audioMuted ||
        s.selectedItem !== p.selectedItem
      )
        sync();
    });
    // Duraklatılmışken scrub sırasında atlanan son seek'i tamamla.
    const onSeeked = () => sync();
    const vids = videos.current;
    vids.forEach((v) => v.addEventListener('seeked', onSeeked));
    return () => {
      unsub();
      vids.forEach((v) => {
        v.removeEventListener('seeked', onSeeked);
        v.pause();
      });
    };
  }, [overlays]);

  const selected = overlays.find((o) => o.id === selectedId);

  const startResize = (e: React.PointerEvent, o: OverlayClip) => {
    e.stopPropagation();
    e.preventDefault();
    const frame = (e.currentTarget as HTMLElement).closest('.monitor-frame')!.getBoundingClientRect();
    const cx = frame.left + o.x * frame.width;
    useProjectStore.getState().beginEdit(false);
    const move = (ev: PointerEvent) => {
      // Merkezden ölçekle: genişlik = imlecin merkeze yatay uzaklığının iki katı.
      const w = (2 * Math.abs(ev.clientX - cx)) / frame.width;
      useProjectStore.getState().updateOverlay(o.id, { scale: w }, true);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      useProjectStore.getState().endEdit();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const pct = (v: number) => `${v * 100}%`;

  return (
    <>
      {overlays.map((o) => {
        const b = overlayBox(o, ar);
        return (
          <div
            key={o.id}
            className="overlay-item"
            ref={(el) => {
              if (el) boxes.current.set(o.id, el);
              else boxes.current.delete(o.id);
            }}
            style={{ left: pct(b.left), top: pct(b.top), width: pct(b.w), height: pct(b.h), opacity: o.opacity, visibility: 'hidden' }}
          >
            <video
              ref={(el) => {
                if (el) videos.current.set(o.id, el);
                else videos.current.delete(o.id);
              }}
              src={mediaSrc(o.filePath)}
              preload="auto"
              playsInline
            />
          </div>
        );
      })}
      {selected &&
        (() => {
          const b = overlayBox(selected, ar);
          return (
            <div
              ref={selRef}
              className="overlay-sel"
              style={{
                left: pct(b.left),
                top: pct(b.top),
                width: pct(b.w),
                height: pct(b.h),
                visibility: isActive(selected, useProjectStore.getState().currentTime) ? 'visible' : 'hidden',
              }}
            >
              <div className="overlay-handle" title="Boyutlandır" onPointerDown={(e) => startResize(e, selected)} />
            </div>
          );
        })()}
    </>
  );
}
