import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { AudioLines, Eye, Lock, Magnet, Music, Scissors, Trash2, Type, Volume2, VolumeX, ZoomIn, ZoomOut } from 'lucide-react';
import { lookById } from '../data/looks';
import { useProjectStore, type TimelineClip } from '../store/useProjectStore';
import { useUiStore, type ContextMenuItem } from '../store/useUiStore';
import { clipDuration, formatSpeed, formatTimecode, layoutClips, snapToFrame, totalDuration } from '../utils/time';

const HEADER_WIDTH = 84;
const TRIM_HANDLE = 7;
const DRAG_THRESHOLD = 4;
const SPEED_MENU = [0.25, 0.5, 1, 1.5, 2, 4];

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
  const minorDiv = major < 1 ? Math.max(1, Math.min(5, Math.round(major / frame))) : major >= 60 ? 6 : 5;
  return { major, minor: major / minorDiv };
}

function formatRulerLabel(t: number, step: number, fps: number) {
  const [hh, mm, ss, ff] = formatTimecode(t, fps).split(':');
  const head = `${hh !== '00' ? hh + ':' : ''}${mm}:${ss}`;
  return step < 1 ? `${head}:${ff}` : head;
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
  const inPoint = useProjectStore((s) => s.inPoint);
  const outPoint = useProjectStore((s) => s.outPoint);
  const total = useProjectStore((s) => totalDuration(s.clips));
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
      ticks.push(<div key={`m${i}-${j}`} className="tick minor" style={{ left: (t + j * minor) * zoom }} />);
    }
  }

  const hasRange = inPoint !== null || outPoint !== null;
  const a = inPoint ?? 0;
  const b = outPoint ?? total;

  return (
    <div className="ruler" onPointerDown={onScrubStart}>
      {hasRange && <div className="ruler-range" style={{ left: a * zoom, width: Math.max(0, b - a) * zoom }} />}
      {inPoint !== null && <div className="ruler-mark in" style={{ left: inPoint * zoom }} />}
      {outPoint !== null && <div className="ruler-mark out" style={{ left: outPoint * zoom }} />}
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

  // Oynatma sırasında playhead görünür alandan çıkarsa kaydır.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !isPlaying) return;
    if (x > el.scrollLeft + el.clientWidth - 40 || x < el.scrollLeft) el.scrollLeft = Math.max(0, x - 80);
  }, [x, isPlaying, scrollRef]);

  return (
    <div className="playhead" style={{ transform: `translateX(${x}px)` }}>
      <div className="playhead-head" onPointerDown={onScrubStart} />
      <div className="playhead-line" />
    </div>
  );
}

/** İzleme aralığı (klibi izle / In→Out) track'ler üzerinde vurgulanır. */
function PlayRangeOverlay({ zoom }: { zoom: number }) {
  const range = useProjectStore((s) => (s.isPlaying ? s.playRange : null));
  if (!range) return null;
  return <div className="play-range-overlay" style={{ left: range.start * zoom, width: (range.end - range.start) * zoom }} />;
}

/** Proje panelinden sürüklenen medyanın bırakılacağı nokta. */
function MediaDropMarker({ zoom, clips }: { zoom: number; clips: TimelineClip[] }) {
  const dropTime = useUiStore((s) => s.mediaDrag?.dropTime ?? null);
  if (dropTime === null) return null;
  // addMediaToTimeline ile aynı kural: en yakın klip sınırı.
  let t = totalDuration(clips);
  for (const l of layoutClips(clips)) {
    if (dropTime <= l.start) {
      t = l.start;
      break;
    }
    if (dropTime < l.end) {
      t = dropTime < (l.start + l.end) / 2 ? l.start : l.end;
      break;
    }
  }
  return <div className="insert-marker media" style={{ left: t * zoom }} />;
}

/* -------------------------------------------------------------------------- */
/*                     Serbest izler: Metin ve Ses (efekt/müzik)                */
/* -------------------------------------------------------------------------- */

interface FreeItem {
  id: string;
  label: string;
  start: number;
  duration: number;
}

/**
 * Metin ve ses öğeleri video izine bağlı değildir: gövdeden sürükle → taşı, kenardan → kırp.
 * Değişiklikler canlı uygulanır, bırakınca tek geri-al adımı olur.
 */
function FreeLane({
  kind,
  items,
  zoom,
  selectedId,
  onScrub,
}: {
  kind: 'text' | 'audio';
  items: FreeItem[];
  zoom: number;
  selectedId: string | null;
  onScrub: (e: React.PointerEvent) => void;
}) {
  const fps = useProjectStore((s) => s.projectFps());
  const openMenu = useUiStore((s) => s.openContextMenu);

  const apply = (id: string, patch: { start?: number; duration?: number; sourceIn?: number }) => {
    const s = useProjectStore.getState();
    if (kind === 'text') s.updateText(id, patch, true);
    else s.updateAudio(id, patch, true);
  };

  const onDown = (e: React.PointerEvent, it: FreeItem, mode: 'move' | 'start' | 'end') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const s = useProjectStore.getState();
    s.selectItem({ kind, id: it.id });
    const audio = kind === 'audio' ? s.audios.find((a) => a.id === it.id) : undefined;
    let began = false;
    trackPointer(
      e,
      (dx) => {
        if (!began && Math.abs(dx) < DRAG_THRESHOLD) return;
        if (!began) {
          began = true;
          useProjectStore.getState().beginEdit(false);
        }
        const dt = snapToFrame(dx / zoom, fps);
        if (mode === 'move') apply(it.id, { start: Math.max(0, it.start + dt) });
        else if (mode === 'end') apply(it.id, { duration: Math.max(0.1, it.duration + dt) });
        else {
          // Sol kenar: başlangıç ileri gider, süre kısalır (seste kaynak girişi de kayar).
          const d = Math.min(Math.max(dt, -it.start, audio ? -audio.sourceIn : -it.start), it.duration - 0.1);
          apply(it.id, { start: it.start + d, duration: it.duration - d, ...(audio ? { sourceIn: audio.sourceIn + d } : {}) });
        }
      },
      () => {
        if (began) useProjectStore.getState().endEdit();
      },
    );
  };

  const onMenu = (e: React.MouseEvent, it: FreeItem) => {
    e.preventDefault();
    e.stopPropagation();
    const st = useProjectStore.getState;
    st().selectItem({ kind, id: it.id });
    openMenu(e.clientX, e.clientY, [
      {
        label: 'Playhead konumuna taşı',
        onSelect: () => (kind === 'text' ? st().updateText(it.id, { start: st().currentTime }) : st().updateAudio(it.id, { start: st().currentTime })),
      },
      { separator: true },
      { label: 'Sil', shortcut: '⌫', onSelect: () => st().removeItem({ kind, id: it.id }) },
    ]);
  };

  return (
    <div className={`track lane ${kind}`} onPointerDown={(e) => e.target === e.currentTarget && onScrub(e)}>
      {items.map((it) => {
        const w = Math.max(4, it.duration * zoom);
        return (
          <div
            key={it.id}
            className={`lane-item ${kind}${it.id === selectedId ? ' selected' : ''}`}
            style={{ left: it.start * zoom, width: w }}
            onPointerDown={(e) => onDown(e, it, 'move')}
            onContextMenu={(e) => onMenu(e, it)}
            title={`${it.label}
${it.start.toFixed(2)}s · ${it.duration.toFixed(2)}s`}
          >
            <div className="trim-handle left" style={{ width: TRIM_HANDLE }} onPointerDown={(e) => onDown(e, it, 'start')} />
            {w > 28 && (
              <span className="lane-label">
                {kind === 'text' ? <Type size={10} /> : <AudioLines size={10} />}
                {it.label}
              </span>
            )}
            <div className="trim-handle right" style={{ width: TRIM_HANDLE }} onPointerDown={(e) => onDown(e, it, 'end')} />
          </div>
        );
      })}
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
  const texts = useProjectStore((s) => s.texts);
  const audios = useProjectStore((s) => s.audios);
  const selectedItem = useProjectStore((s) => s.selectedItem);
  const fps = useProjectStore((s) => s.projectFps());
  const audioMuted = useProjectStore((s) => s.audioMuted);
  const active = useProjectStore((s) => s.activePanel === 'timeline');
  const st = useProjectStore.getState;
  const openMenu = useUiStore((s) => s.openContextMenu);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [view, setView] = useState({ left: 0, width: 1000 });
  const [drag, setDrag] = useState<DragState | null>(null);

  const layout = useMemo(() => layoutClips(clips), [clips]);
  const total = Math.max(
    totalDuration(clips),
    ...texts.map((t) => t.start + t.duration),
    ...audios.map((a) => a.start + a.duration),
  );
  const contentWidth = Math.max(total * zoom + 600, view.width);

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
      el.scrollLeft = timeAtPointer * useProjectStore.getState().zoom - pointerX;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const timeAtClientX = (clientX: number) => {
    const rect = contentRef.current?.getBoundingClientRect();
    if (!rect) return 0;
    return Math.max(0, (clientX - rect.left) / useProjectStore.getState().zoom);
  };

  const startScrub = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const s = useProjectStore.getState();
    s.setIsPlaying(false);
    const f = s.projectFps();
    s.seek(snapToFrame(timeAtClientX(e.clientX), f));
    trackPointer(e, (_dx, ev) => useProjectStore.getState().seek(snapToFrame(timeAtClientX(ev.clientX), f)));
  };

  const onTrackBackground = (e: React.PointerEvent) => {
    if (e.button !== 0 || e.target !== e.currentTarget) return;
    st().selectClip(null);
    startScrub(e);
  };

  const onClipPointerDown = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    st().selectClip(id);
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

  /** Klip kenarından kırpma (ripple trim). Hızlı kliplerde kaynak süresi hızla ölçeklenir. */
  const onTrimPointerDown = (e: React.PointerEvent, id: string, edge: 'start' | 'end') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const s = useProjectStore.getState();
    const clip = s.clips.find((c) => c.id === id);
    if (!clip) return;
    s.selectClip(id);
    s.beginEdit();
    const z = s.zoom;
    const origin = edge === 'start' ? clip.sourceIn : clip.sourceOut;
    trackPointer(
      e,
      (dx) => {
        const t = snapToFrame(origin + (dx / z) * clip.speed, clip.fps);
        useProjectStore.getState().trimClip(id, edge, t);
      },
      () => useProjectStore.getState().endEdit(),
    );
  };

  const onClipContextMenu = (e: React.MouseEvent, clip: TimelineClip) => {
    e.preventDefault();
    e.stopPropagation();
    const s = st();
    s.selectClip(clip.id);
    const items: ContextMenuItem[] = [
      { label: 'Klibi izle', shortcut: '/', onSelect: () => st().playClip({ id: clip.id }) },
      { label: 'Çevresiyle izle', shortcut: '⇧K', onSelect: () => st().playClip({ id: clip.id, around: true }) },
      { separator: true },
      ...SPEED_MENU.map((v) => ({
        label: `Hız ${formatSpeed(v)}`,
        checked: Math.abs(clip.speed - v) < 1e-3,
        onSelect: () => st().setClipProps(clip.id, { speed: v }),
      })),
      {
        label: 'Hız / süre ayarı…',
        shortcut: '⌘R',
        onSelect: () => {
          st().setInspectorTab('edit');
          window.setTimeout(() => document.getElementById('speed-input')?.focus(), 30);
        },
      },
      { separator: true },
      { label: 'Playhead konumunda kes', shortcut: 'B', onSelect: () => st().splitAtCurrentTime() },
      { label: 'Kaynakta aç', onSelect: () => st().openInSource(clip.mediaId) },
      {
        label: clip.volume === 0 ? 'Sesi aç' : 'Sesi kapat',
        disabled: !clip.hasAudio,
        onSelect: () => st().setClipProps(clip.id, { volume: clip.volume === 0 ? 1 : 0 }),
      },
      { separator: true },
      { label: 'Sil (ripple)', shortcut: '⌫', onSelect: () => st().removeClip(clip.id) },
    ];
    openMenu(e.clientX, e.clientY, items);
  };

  let insertX: number | null = null;
  if (drag) {
    const others = layout.filter((l) => l.clip.id !== drag.id);
    if (drag.targetIndex >= others.length) insertX = (others[others.length - 1]?.end ?? 0) * zoom;
    else insertX = others[drag.targetIndex].start * zoom;
  }

  const zoomPercent = Math.round(((Math.log(zoom) - Math.log(8)) / (Math.log(400) - Math.log(8))) * 100);

  const clipBox = (clip: TimelineClip, start: number) => {
    const isDragged = drag?.id === clip.id;
    return {
      isDragged,
      w: clipDuration(clip) * zoom,
      style: {
        left: start * zoom,
        width: Math.max(2, clipDuration(clip) * zoom),
        transform: isDragged ? `translateX(${drag!.dx}px)` : undefined,
      } as React.CSSProperties,
    };
  };

  return (
    <section className={`panel timeline${active ? ' active' : ''}`} onPointerDown={() => st().setActivePanel('timeline')}>
      <div className="timeline-toolbar">
        <div className="tl-tools">
          <span className="panel-tab active">Timeline</span>
          <span className="divider" />
          <button className="btn ghost" onClick={() => st().splitAtCurrentTime()} disabled={clips.length === 0} title="Playhead konumunda kes (B)">
            <Scissors size={14} /> Kes
          </button>
          <button className="btn ghost" onClick={() => st().removeSelection()} disabled={!selectedClipId && !selectedItem} title="Seçili öğeyi sil (⌫)">
            <Trash2 size={14} /> Sil
          </button>
          <button className="btn ghost" onClick={() => st().playClip()} disabled={clips.length === 0} title="Seçili klibi izle (/)">
            <Eye size={14} /> Klibi izle
          </button>
          <span className="tl-mode" title="Ripple modu: klipler arasında boşluk kalmaz">
            <Magnet size={13} /> Ripple
          </span>
        </div>

        <div className="tl-zoom">
          <button className="btn icon ghost" onClick={() => st().setZoom(zoom / 1.25)} title="Uzaklaştır (⌘−)">
            <ZoomOut size={15} />
          </button>
          <input
            type="range"
            min={0}
            max={100}
            value={zoomPercent}
            onChange={(e) => {
              const p = Number(e.target.value) / 100;
              st().setZoom(Math.exp(Math.log(8) + p * (Math.log(400) - Math.log(8))));
            }}
            aria-label="Timeline yakınlaştırma"
          />
          <button className="btn icon ghost" onClick={() => st().setZoom(zoom * 1.25)} title="Yakınlaştır (⌘+)">
            <ZoomIn size={15} />
          </button>
        </div>
      </div>

      <div className="timeline-body">
        <div className="track-headers" style={{ width: HEADER_WIDTH }}>
          <div className="ruler-spacer" />
          <div className="track-header lane text">
            <span className="track-name">
              <Type size={11} /> Metin
            </span>
          </div>
          <div className="track-header video">
            <span className="track-name">V1</span>
            <span className="track-btn static" title="Video izi">
              <Lock size={11} />
            </span>
          </div>
          <div className="track-header audio">
            <span className="track-name">A1</span>
            <button
              className={`track-btn${audioMuted ? ' on' : ''}`}
              title={audioMuted ? 'Sesi aç (önizleme ve export)' : 'Sessize al (önizleme ve export)'}
              onClick={() => st().toggleAudioMuted()}
            >
              {audioMuted ? <VolumeX size={12} /> : <Volume2 size={12} />}
            </button>
          </div>
          <div className="track-header lane audio">
            <span className="track-name">
              <Music size={11} /> Ses
            </span>
          </div>
        </div>

        <div className="timeline-scroll" ref={scrollRef}>
          <div className="timeline-content" ref={contentRef} style={{ width: contentWidth }}>
            <Ruler zoom={zoom} fps={fps} viewStart={view.left} viewWidth={view.width} onScrubStart={startScrub} />

            <FreeLane
              kind="text"
              zoom={zoom}
              onScrub={startScrub}
              selectedId={selectedItem?.kind === 'text' ? selectedItem.id : null}
              items={texts.map((t) => ({ id: t.id, label: t.text.split('\n')[0] || 'Metin', start: t.start, duration: t.duration }))}
            />

            <div className="track video" onPointerDown={onTrackBackground}>
              {layout.map(({ clip, start }) => {
                const { isDragged, w, style } = clipBox(clip, start);
                return (
                  <div
                    key={clip.id}
                    className={`clip video${clip.id === selectedClipId ? ' selected' : ''}${isDragged ? ' dragging' : ''}${clip.speed !== 1 || clip.filter !== 'none' ? ' has-fx' : ''}`}
                    style={style}
                    onPointerDown={(e) => onClipPointerDown(e, clip.id)}
                    onDoubleClick={() => st().playClip({ id: clip.id })}
                    onContextMenu={(e) => onClipContextMenu(e, clip)}
                    title={`${clip.name}\n${clip.sourceIn.toFixed(2)}s – ${clip.sourceOut.toFixed(2)}s · ${formatSpeed(clip.speed)}\nÇift tıkla: izle · Sağ tık: menü`}
                  >
                    <div className="trim-handle left" style={{ width: TRIM_HANDLE }} onPointerDown={(e) => onTrimPointerDown(e, clip.id, 'start')} />
                    {w > 36 && (
                      <div className="clip-label">
                        <span className="clip-name">
                          {clip.speed !== 1 && <span className="clip-fx">{formatSpeed(clip.speed)}</span>}
                          {clip.filter !== 'none' && <span className="clip-fx look">{lookById(clip.filter).name}</span>}
                          {clip.name}
                        </span>
                        <span className="clip-dur">{clipDuration(clip).toFixed(2)}s</span>
                      </div>
                    )}
                    <div className="trim-handle right" style={{ width: TRIM_HANDLE }} onPointerDown={(e) => onTrimPointerDown(e, clip.id, 'end')} />
                  </div>
                );
              })}
              {insertX !== null && <div className="insert-marker" style={{ left: insertX }} />}
              <MediaDropMarker zoom={zoom} clips={clips} />
            </div>

            <div className={`track audio${audioMuted ? ' muted' : ''}`} onPointerDown={onTrackBackground}>
              {layout.map(({ clip, start }) => {
                const { isDragged, style } = clipBox(clip, start);
                const silent = !clip.hasAudio || clip.volume === 0;
                return (
                  <div
                    key={clip.id}
                    className={`clip audio${silent ? ' silent' : ''}${clip.id === selectedClipId ? ' selected' : ''}${isDragged ? ' dragging' : ''}`}
                    style={style}
                    onPointerDown={(e) => onClipPointerDown(e, clip.id)}
                    onContextMenu={(e) => onClipContextMenu(e, clip)}
                  >
                    {silent && clipDuration(clip) * zoom > 60 && (
                      <span className="silent-label">
                        <VolumeX size={11} /> {clip.hasAudio ? 'kapalı' : 'sessiz'}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            <FreeLane
              kind="audio"
              zoom={zoom}
              onScrub={startScrub}
              selectedId={selectedItem?.kind === 'audio' ? selectedItem.id : null}
              items={audios.map((a) => ({ id: a.id, label: a.name, start: a.start, duration: a.duration }))}
            />

            <PlayRangeOverlay zoom={zoom} />
            <Playhead zoom={zoom} scrollRef={scrollRef} onScrubStart={startScrub} />
          </div>
        </div>
      </div>
    </section>
  );
}
