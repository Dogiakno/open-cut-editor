import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Magnet, Scissors, Trash2, VolumeX, ZoomIn, ZoomOut } from 'lucide-react';
import { useProjectStore } from '../store/useProjectStore';
import { clipDuration, formatTimecode, layoutClips, snapToFrame, totalDuration } from '../utils/time';

const HEADER_WIDTH = 64;
const TRIM_HANDLE = 7;
const DRAG_THRESHOLD = 4;

/** Pencere seviyesinde pointer takibi (sürükleme). */
function trackPointer(
  e: React.PointerEvent,
  onMove: (dx: number, ev: PointerEvent) => void,
  onUp?: (dx: number, ev: PointerEvent) => void,
) {
  const startX = e.clientX;
  const move = (ev: PointerEvent) => onMove(ev.clientX - startX, ev);
  const up = (ev: PointerEvent) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    document.body.classList.remove('is-dragging');
    onUp?.(ev.clientX - startX, ev);
  };
  document.body.classList.add('is-dragging');
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

/* -------------------------------------------------------------------------- */
/*                                   Ruler                                    */
/* -------------------------------------------------------------------------- */

function pickTickStep(zoom: number, fps: number) {
  const frame = 1 / Math.max(1, Math.round(fps));
  const candidates = [frame, frame * 2, frame * 5, frame * 10, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
  const major = candidates.find((s) => s * zoom >= 90) ?? 600;
  // Ara çizgi sayısı: kare tabanlı adımlarda kare başına bir çizgi olacak şekilde.
  const minorDiv = major < 1 ? Math.max(1, Math.min(5, Math.round(major / frame))) : major >= 60 ? 6 : 5;
  return { major, minor: major / minorDiv };
}

function formatRulerLabel(t: number, step: number, fps: number) {
  const tc = formatTimecode(t, fps); // HH:MM:SS:FF
  const [hh, mm, ss, ff] = tc.split(':');
  if (step < 1) return `${hh !== '00' ? hh + ':' : ''}${mm}:${ss}:${ff}`;
  return `${hh !== '00' ? hh + ':' : ''}${mm}:${ss}`;
}

function Ruler({
  zoom,
  fps,
  viewStart,
  viewWidth,
  onScrubStart,
}: {
  zoom: number;
  fps: number;
  viewStart: number;
  viewWidth: number;
  onScrubStart: (e: React.PointerEvent) => void;
}) {
  const { major, minor } = pickTickStep(zoom, fps);
  const t0 = Math.max(0, Math.floor(viewStart / zoom / major) * major);
  const t1 = (viewStart + viewWidth) / zoom + major;

  const ticks: React.ReactNode[] = [];
  const minorCount = Math.round(major / minor);
  for (let i = 0, t = t0; t <= t1 && i < 2000; i++, t = t0 + i * major) {
    ticks.push(
      <div key={`M${i}`} className="tick major" style={{ left: t * zoom }}>
        <span>{formatRulerLabel(t, major, fps)}</span>
      </div>,
    );
    for (let j = 1; j < minorCount; j++) {
      const mt = t + j * minor;
      ticks.push(<div key={`m${i}-${j}`} className="tick minor" style={{ left: mt * zoom }} />);
    }
  }

  return (
    <div className="ruler" onPointerDown={onScrubStart}>
      {ticks}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                                  Playhead                                  */
/* -------------------------------------------------------------------------- */

function Playhead({
  zoom,
  scrollRef,
  onScrubStart,
}: {
  zoom: number;
  scrollRef: RefObject<HTMLDivElement | null>;
  onScrubStart: (e: React.PointerEvent) => void;
}) {
  const currentTime = useProjectStore((s) => s.currentTime);
  const isPlaying = useProjectStore((s) => s.isPlaying);
  const x = currentTime * zoom;

  // Oynatma sırasında playhead görünür alandan çıkarsa sayfayı kaydır.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !isPlaying) return;
    const visibleRight = el.scrollLeft + el.clientWidth;
    if (x > visibleRight - 40 || x < el.scrollLeft) {
      el.scrollLeft = Math.max(0, x - 80);
    }
  }, [x, isPlaying, scrollRef]);

  return (
    <div className="playhead" style={{ transform: `translateX(${x}px)` }}>
      <div className="playhead-head" onPointerDown={onScrubStart} />
      <div className="playhead-line" />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                                  Timeline                                  */
/* -------------------------------------------------------------------------- */

interface DragState {
  id: string;
  dx: number;
  targetIndex: number;
}

export function Timeline() {
  const clips = useProjectStore((s) => s.clips);
  const zoom = useProjectStore((s) => s.zoom);
  const selectedClipId = useProjectStore((s) => s.selectedClipId);
  const fps = useProjectStore((s) => s.projectFps());
  const setZoom = useProjectStore((s) => s.setZoom);
  const selectClip = useProjectStore((s) => s.selectClip);
  const split = useProjectStore((s) => s.splitAtCurrentTime);
  const removeSelected = useProjectStore((s) => s.removeSelectedClip);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [view, setView] = useState({ left: 0, width: 1000 });
  const [drag, setDrag] = useState<DragState | null>(null);

  const layout = useMemo(() => layoutClips(clips), [clips]);
  const total = totalDuration(clips);
  const contentWidth = Math.max(total * zoom + 600, view.width);

  // Görünür alanı takip et (cetvel sanallaştırma için).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const update = () => setView({ left: el.scrollLeft, width: el.clientWidth });
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener('scroll', update);
      ro.disconnect();
    };
  }, []);

  // Cmd/Ctrl + tekerlek (veya trackpad pinch) ile imleç noktasına göre yakınlaştır.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const s = useProjectStore.getState();
      const rect = el.getBoundingClientRect();
      const pointerX = e.clientX - rect.left;
      const timeAtPointer = (el.scrollLeft + pointerX) / s.zoom;
      s.setZoom(s.zoom * Math.exp(-e.deltaY * 0.01));
      const newZoom = useProjectStore.getState().zoom;
      el.scrollLeft = timeAtPointer * newZoom - pointerX;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  /** İstemci X koordinatını timeline zamanına çevirir. */
  const timeAtClientX = (clientX: number) => {
    const rect = contentRef.current?.getBoundingClientRect();
    if (!rect) return 0;
    return Math.max(0, (clientX - rect.left) / useProjectStore.getState().zoom);
  };

  /** Cetvel veya playhead üzerinden sürükleyerek scrub. */
  const startScrub = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const s = useProjectStore.getState();
    s.setIsPlaying(false);
    const f = s.projectFps();
    s.seek(snapToFrame(timeAtClientX(e.clientX), f));
    trackPointer(e, (_dx, ev) => {
      useProjectStore.getState().seek(snapToFrame(timeAtClientX(ev.clientX), f));
    });
  };

  /** Boş track alanına tıklama: seçimi kaldır ve playhead'i taşı. */
  const onTrackBackground = (e: React.PointerEvent) => {
    if (e.button !== 0 || e.target !== e.currentTarget) return;
    selectClip(null);
    startScrub(e);
  };

  /** Klip gövdesi: tıklayınca seç, sürükleyince sırasını değiştir. */
  const onClipPointerDown = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    selectClip(id);
    const z = useProjectStore.getState().zoom;
    const self = layout.find((l) => l.clip.id === id);
    if (!self) return;
    const others = layout.filter((l) => l.clip.id !== id);
    let dragging = false;

    const computeTarget = (dx: number) => {
      const center = (self.start + self.end) / 2 + dx / z;
      return others.filter((o) => (o.start + o.end) / 2 < center).length;
    };

    trackPointer(
      e,
      (dx) => {
        if (!dragging && Math.abs(dx) < DRAG_THRESHOLD) return;
        if (!dragging) {
          dragging = true;
          useProjectStore.getState().setIsPlaying(false);
        }
        setDrag({ id, dx, targetIndex: computeTarget(dx) });
      },
      (dx) => {
        setDrag(null);
        if (dragging) useProjectStore.getState().moveClip(id, computeTarget(dx));
      },
    );
  };

  /** Klip kenarından kırpma (ripple trim). */
  const onTrimPointerDown = (e: React.PointerEvent, id: string, edge: 'start' | 'end') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const s = useProjectStore.getState();
    const clip = s.clips.find((c) => c.id === id);
    if (!clip) return;
    selectClip(id);
    s.beginEdit();
    const z = s.zoom;
    const origin = edge === 'start' ? clip.sourceIn : clip.sourceOut;
    trackPointer(
      e,
      (dx) => {
        const t = snapToFrame(origin + dx / z, clip.fps);
        useProjectStore.getState().trimClip(id, edge, t);
      },
      () => useProjectStore.getState().endEdit(),
    );
  };

  // Sürükleme sırasında ekleme noktasının x konumu.
  let insertX: number | null = null;
  if (drag) {
    const others = layout.filter((l) => l.clip.id !== drag.id);
    if (drag.targetIndex >= others.length) insertX = (others[others.length - 1]?.end ?? 0) * zoom;
    else insertX = others[drag.targetIndex].start * zoom;
  }

  const zoomPercent = Math.round(((Math.log(zoom) - Math.log(8)) / (Math.log(400) - Math.log(8))) * 100);

  return (
    <section className="panel timeline">
      <div className="timeline-toolbar">
        <div className="tl-tools">
          <button className="btn ghost" onClick={split} disabled={clips.length === 0} title="Playhead konumunda kes (B / ⌘B)">
            <Scissors size={14} /> Kes
          </button>
          <button className="btn ghost" onClick={removeSelected} disabled={!selectedClipId} title="Seçili klibi sil (⌫)">
            <Trash2 size={14} /> Sil
          </button>
          <span className="tl-mode" title="Ripple modu: klipler arasında boşluk kalmaz">
            <Magnet size={13} /> Ripple
          </span>
        </div>

        <div className="tl-zoom">
          <button className="btn icon ghost" onClick={() => setZoom(zoom / 1.25)} title="Uzaklaştır (⌘−)">
            <ZoomOut size={15} />
          </button>
          <input
            type="range"
            min={0}
            max={100}
            value={zoomPercent}
            onChange={(e) => {
              const p = Number(e.target.value) / 100;
              setZoom(Math.exp(Math.log(8) + p * (Math.log(400) - Math.log(8))));
            }}
            aria-label="Timeline yakınlaştırma"
          />
          <button className="btn icon ghost" onClick={() => setZoom(zoom * 1.25)} title="Yakınlaştır (⌘+)">
            <ZoomIn size={15} />
          </button>
        </div>
      </div>

      <div className="timeline-body">
        <div className="track-headers" style={{ width: HEADER_WIDTH }}>
          <div className="ruler-spacer" />
          <div className="track-header video">V1</div>
          <div className="track-header audio">A1</div>
        </div>

        <div className="timeline-scroll" ref={scrollRef}>
          <div className="timeline-content" ref={contentRef} style={{ width: contentWidth }}>
            <Ruler zoom={zoom} fps={fps} viewStart={view.left} viewWidth={view.width} onScrubStart={startScrub} />

            <div className="track video" onPointerDown={onTrackBackground}>
              {layout.map(({ clip, start }) => {
                const isDragged = drag?.id === clip.id;
                const w = clipDuration(clip) * zoom;
                return (
                  <div
                    key={clip.id}
                    className={`clip video${clip.id === selectedClipId ? ' selected' : ''}${isDragged ? ' dragging' : ''}`}
                    style={{
                      left: start * zoom,
                      width: Math.max(2, w),
                      transform: isDragged ? `translateX(${drag.dx}px)` : undefined,
                    }}
                    onPointerDown={(e) => onClipPointerDown(e, clip.id)}
                    title={`${clip.name}\n${clip.sourceIn.toFixed(2)}s – ${clip.sourceOut.toFixed(2)}s`}
                  >
                    <div className="trim-handle left" style={{ width: TRIM_HANDLE }} onPointerDown={(e) => onTrimPointerDown(e, clip.id, 'start')} />
                    {w > 36 && (
                      <div className="clip-label">
                        <span className="clip-name">{clip.name}</span>
                        <span className="clip-dur">{clipDuration(clip).toFixed(2)}s</span>
                      </div>
                    )}
                    <div className="trim-handle right" style={{ width: TRIM_HANDLE }} onPointerDown={(e) => onTrimPointerDown(e, clip.id, 'end')} />
                  </div>
                );
              })}
              {insertX !== null && <div className="insert-marker" style={{ left: insertX }} />}
            </div>

            <div className="track audio" onPointerDown={onTrackBackground}>
              {layout.map(({ clip, start }) => {
                const isDragged = drag?.id === clip.id;
                return (
                  <div
                    key={clip.id}
                    className={`clip audio${clip.hasAudio ? '' : ' silent'}${clip.id === selectedClipId ? ' selected' : ''}${isDragged ? ' dragging' : ''}`}
                    style={{
                      left: start * zoom,
                      width: Math.max(2, clipDuration(clip) * zoom),
                      transform: isDragged ? `translateX(${drag.dx}px)` : undefined,
                    }}
                    onPointerDown={(e) => onClipPointerDown(e, clip.id)}
                  >
                    {!clip.hasAudio && clipDuration(clip) * zoom > 60 && (
                      <span className="silent-label">
                        <VolumeX size={11} /> sessiz
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            <Playhead zoom={zoom} scrollRef={scrollRef} onScrubStart={startScrub} />
          </div>
        </div>
      </div>
    </section>
  );
}
