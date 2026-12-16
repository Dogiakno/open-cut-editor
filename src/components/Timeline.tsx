import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { AudioLines, Eye, Layers, Lock, Magnet, Music, Plus, Scissors, Trash2, Type, Volume2, VolumeX, WandSparkles, X, ZoomIn, ZoomOut } from 'lucide-react';

const range = (n: number) => Array.from({ length: n }, (_, i) => i);
import { lookById } from '../data/looks';
import { TRANSITIONS } from '../lib/visual';
import { Waveform } from './Waveform';
import { PacingRadar } from './PacingRadar';
import { autoSfx } from '../lib/autoSfx';
import { toast } from '../store/useToastStore';
import { runCommand } from '../lib/commands';
import { hasClipboard, useProjectStore, type TimelineClip } from '../store/useProjectStore';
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
  /** Ses dalga formu için kaynak bilgisi. */
  wave?: { filePath: string; mediaDuration: number; sourceIn: number; beats: boolean };
}

/**
 * Metin ve ses öğeleri video izine bağlı değildir: gövdeden sürükle → taşı, kenardan → kırp.
 * Değişiklikler canlı uygulanır, bırakınca tek geri-al adımı olur.
 */
function FreeLane({
  kind,
  items,
  zoom,
  selected,
  onScrub,
  track = 0,
  dropTarget = false,
}: {
  kind: 'text' | 'audio' | 'overlay';
  items: FreeItem[];
  zoom: number;
  selected: Set<string>;
  onScrub: (e: React.PointerEvent) => void;
  track?: number;
  dropTarget?: boolean;
}) {
  const fps = useProjectStore((s) => s.projectFps());
  const openMenu = useUiStore((s) => s.openContextMenu);

  const apply = (id: string, patch: { start?: number; duration?: number; sourceIn?: number; track?: number }) => applyTo(kind, id, patch);
  const onDown = (e: React.PointerEvent, it: FreeItem, mode: 'move' | 'start' | 'end') => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const s = useProjectStore.getState();
    if (mode === 'move' && (e.shiftKey || e.metaKey || e.ctrlKey)) {
      s.toggleSelect({ kind, id: it.id });
      return;
    }
    const inMulti = s.selection.length > 1 && s.selection.some((r) => r.id === it.id);
    if (!inMulti) s.selectItem({ kind, id: it.id });
    // Çoklu seçimde gövdeden sürükleme: seçili tüm serbest öğeler birlikte kayar.
    const group =
      mode === 'move' && inMulti
        ? useProjectStore
            .getState()
            .selection.filter((r) => r.kind !== 'clip')
            .map((r) => ({ ...r, start: startOf(r) }))
            .filter((g) => g.start !== null)
        : [];
    // Ses ve video katmanında sol kenar kaynağın giriş noktasını da kaydırır.
    const audio =
      kind === 'audio' ? s.audios.find((a) => a.id === it.id) : kind === 'overlay' ? s.overlays.find((o) => o.id === it.id) : undefined;
    let began = false;
    trackPointer(
      e,
      (dx, ev) => {
        if (!began && Math.abs(dx) < DRAG_THRESHOLD && Math.abs(ev.clientY - e.clientY) < DRAG_THRESHOLD) return;
        if (!began) {
          began = true;
          useProjectStore.getState().beginEdit(false);
        }
        const dt = snapToFrame(dx / zoom, fps);
        if (mode === 'move' && group.length > 1) {
          const minStart = Math.min(...group.map((g) => g.start!));
          const d = Math.max(dt, -minStart);
          for (const g of group) applyTo(g.kind as FreeKind, g.id, { start: g.start! + d });
        } else if (mode === 'move') {
          // Dikey sürükleme: imlecin altındaki aynı türden ize taşı.
          const lane = kind === 'text' ? null : laneUnder(ev.clientX, ev.clientY, kind);
          apply(it.id, { start: Math.max(0, it.start + dt), ...(lane !== null ? { track: lane } : {}) });
        } else if (mode === 'end') apply(it.id, { duration: Math.max(0.1, it.duration + dt) });
        else {
          // Sol kenar: başlangıç ileri gider, süre kısalır (seste kaynak girişi de kayar).
          const d = Math.min(Math.max(dt, -it.start, audio ? -audio.sourceIn : -it.start), it.duration - 0.1);
          apply(it.id, { start: it.start + d, duration: it.duration - d, ...(audio ? { sourceIn: audio.sourceIn + d } : {}) });
        }
      },
      (dx, ev) => {
        if (!began) {
          if (inMulti) useProjectStore.getState().selectItem({ kind, id: it.id });
          return;
        }
        // Video katmanı ana izin (V1) üstüne bırakıldı: canlı kaydırmayı geri koy, tek adımda ana ize taşı.
        if (kind === 'overlay' && audio && mode === 'move' && group.length <= 1 && overMainTrack(ev.clientX, ev.clientY)) {
          apply(it.id, { start: it.start, track: (audio as { track: number }).track });
          useProjectStore.setState({ editSnapshot: null }); // boş adım bırakma
          useProjectStore.getState().overlayToMain(it.id, Math.max(0, it.start + dx / zoom));
          return;
        }
        useProjectStore.getState().endEdit();
      },
    );
  };

  const onMenu = (e: React.MouseEvent, it: FreeItem) => {
    e.preventDefault();
    e.stopPropagation();
    const st = useProjectStore.getState;
    if (!st().selection.some((r) => r.id === it.id)) st().selectItem({ kind, id: it.id });
    openMenu(e.clientX, e.clientY, [
      { label: 'Playhead konumunda böl', shortcut: 'B', onSelect: () => st().splitAtCurrentTime() },
      ...(kind === 'overlay'
        ? [{ label: 'Ana ize (V1) taşı', onSelect: () => st().overlayToMain(it.id, it.start) }]
        : []),
      { separator: true },
      { label: 'Kopyala', shortcut: '⌘C', onSelect: () => runCommand('copy') },
      { label: 'Kes', shortcut: '⌘X', onSelect: () => runCommand('cut') },
      { label: 'Yapıştır', shortcut: '⌘V', disabled: !hasClipboard(), onSelect: () => runCommand('paste') },
      { label: 'Çoğalt', shortcut: '⌘D', onSelect: () => runCommand('duplicate') },
      { separator: true },
      {
        label: 'Playhead konumuna taşı',
        onSelect: () => {
          const t = st().currentTime;
          if (kind === 'text') st().updateText(it.id, { start: t });
          else if (kind === 'overlay') st().updateOverlay(it.id, { start: t });
          else st().updateAudio(it.id, { start: t });
        },
      },
      { separator: true },
      { label: 'Sil', shortcut: '⌫', onSelect: () => st().removeSelection() },
    ]);
  };

  return (
    <div className={`track lane ${kind}${dropTarget ? ' drop-target' : ''}`} data-lane={kind} data-track={track} onPointerDown={(e) => e.target === e.currentTarget && onScrub(e)}>
      {items.map((it) => {
        const w = Math.max(4, it.duration * zoom);
        return (
          <div
            key={it.id}
            className={`lane-item ${kind}${selected.has(it.id) ? ' selected' : ''}`}
            style={{ left: it.start * zoom, width: w }}
            onPointerDown={(e) => onDown(e, it, 'move')}
            onContextMenu={(e) => onMenu(e, it)}
            title={`${it.label}
${it.start.toFixed(2)}s · ${it.duration.toFixed(2)}s`}
          >
            <div className="trim-handle left" style={{ width: TRIM_HANDLE }} onPointerDown={(e) => onDown(e, it, 'start')} />
            {it.wave && (
              <Waveform
                filePath={it.wave.filePath}
                mediaDuration={it.wave.mediaDuration}
                from={it.wave.sourceIn}
                to={it.wave.sourceIn + it.duration}
                width={w}
                beats={it.wave.beats}
                color="rgba(233, 213, 255, 0.7)"
              />
            )}
            {w > 28 && (
              <span className="lane-label">
                {kind === 'text' ? <Type size={10} /> : kind === 'overlay' ? <Layers size={10} /> : <AudioLines size={10} />}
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

type FreeKind = 'text' | 'audio' | 'overlay';

/** Serbest öğeyi canlı günceller (sürükleme sırasında; geri-al adımı endEdit'te). */
function applyTo(kind: FreeKind, id: string, patch: { start?: number; duration?: number; sourceIn?: number; track?: number }) {
  const s = useProjectStore.getState();
  if (kind === 'text') s.updateText(id, patch, true);
  else if (kind === 'overlay') s.updateOverlay(id, patch, true);
  else s.updateAudio(id, patch, true);
}

function startOf(r: { kind: string; id: string }): number | null {
  const s = useProjectStore.getState();
  const x =
    r.kind === 'text' ? s.texts.find((t) => t.id === r.id) : r.kind === 'audio' ? s.audios.find((a) => a.id === r.id) : s.overlays.find((o) => o.id === r.id);
  return x ? x.start : null;
}

/** İmleç ana video izinin (V1) üstünde mi? */
function overMainTrack(x: number, y: number): boolean {
  return document.elementsFromPoint(x, y).some((el) => (el as HTMLElement).closest?.('.track.video'));
}

/** Ekran koordinatının altındaki `kind` türü izin numarası. */
function laneUnder(x: number, y: number, kind: 'audio' | 'overlay'): number | null {
  for (const el of document.elementsFromPoint(x, y)) {
    const lane = (el as HTMLElement).closest?.<HTMLElement>(`.track.lane[data-lane="${kind}"]`);
    if (lane) return Number(lane.dataset.track);
  }
  return null;
}

/** İz başlığı: ad, (boşsa veya fazlaysa) sil düğmesi. */
function LaneHeader({ kind, track, count }: { kind: 'video' | 'audio'; track: number; count: number }) {
  const st = useProjectStore.getState;
  const label = kind === 'video' ? `V${track + 2}` : `A${track + 2}`;
  return (
    <div className={`track-header lane ${kind === 'video' ? 'overlay' : 'audio'}`} title={kind === 'video' ? 'Video katmanı: alttaki izlerin üstünde görünür' : 'Ses izi'}>
      <span className="track-name">
        {kind === 'video' ? <Layers size={11} /> : <Music size={11} />} {label}
      </span>
      {count > 1 && (
        <button className="track-btn lane-x" title={`${label} izini ve içindekileri sil`} onClick={() => st().removeTrack(kind, track)}>
          <X size={11} />
        </button>
      )}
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
  /** Klip bir video katmanı izinin üstündeyse o iz ve dikey kayma. */
  lane: number | null;
  dy: number;
}

export function Timeline() {
  const clips = useProjectStore((s) => s.clips);
  const zoom = useProjectStore((s) => s.zoom);
  const selectedClipId = useProjectStore((s) => s.selectedClipId);
  const texts = useProjectStore((s) => s.texts);
  const audios = useProjectStore((s) => s.audios);
  const overlays = useProjectStore((s) => s.overlays);
  const videoLanes = useProjectStore((s) => Math.max(s.videoTracks, ...s.overlays.map((o) => o.track + 1)));
  const audioLanes = useProjectStore((s) => Math.max(s.audioTracks, ...s.audios.map((a) => a.track + 1)));
  const selectedItem = useProjectStore((s) => s.selectedItem);
  const selection = useProjectStore((s) => s.selection);
  const selIds = useMemo(() => {
    const ids = new Set(selection.map((r) => r.id));
    if (selectedClipId) ids.add(selectedClipId);
    if (selectedItem) ids.add(selectedItem.id);
    return ids;
  }, [selection, selectedClipId, selectedItem]);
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
    ...overlays.map((o) => o.start + o.duration),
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
    if (e.shiftKey || e.metaKey || e.ctrlKey) {
      st().toggleSelect({ kind: 'clip', id });
      return;
    }
    const inMulti = st().selection.length > 1 && st().selection.some((r) => r.id === id);
    if (!inMulti) st().selectClip(id);
    const z = useProjectStore.getState().zoom;
    const self = layout.find((l) => l.clip.id === id);
    if (!self) return;
    const others = layout.filter((l) => l.clip.id !== id);
    let dragging = false;

    const computeTarget = (dx: number) => {
      const center = (self.start + self.end) / 2 + dx / z;
      return others.filter((o) => (o.start + o.end) / 2 < center).length;
    };

    const startY = e.clientY;
    trackPointer(
      e,
      (dx, ev) => {
        if (!dragging && Math.abs(dx) < DRAG_THRESHOLD && Math.abs(ev.clientY - startY) < DRAG_THRESHOLD) return;
        if (!dragging) {
          dragging = true;
          useProjectStore.getState().setIsPlaying(false);
        }
        // Yukarı sürüklenip bir video izinin üstüne gelirse: o ize katman olarak bırakılır.
        const lane = laneUnder(ev.clientX, ev.clientY, 'overlay');
        setDrag({ id, dx, targetIndex: computeTarget(dx), lane, dy: lane !== null ? ev.clientY - startY : 0 });
      },
      (dx, ev) => {
        setDrag(null);
        if (!dragging) {
          if (inMulti) st().selectClip(id);
          return;
        }
        const lane = laneUnder(ev.clientX, ev.clientY, 'overlay');
        if (lane !== null) {
          const err = st().clipToOverlay(id, lane, snapToFrame(Math.max(0, self.start + dx / z), useProjectStore.getState().projectFps()));
          if (err) toast.info('Taşınamadı', err);
        } else useProjectStore.getState().moveClip(id, computeTarget(dx));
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
    if (!s.selection.some((r) => r.id === clip.id)) s.selectClip(clip.id);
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
      { label: 'Sesi ayır', shortcut: '⌘⇧D', disabled: !clip.hasAudio || clip.volume === 0, onSelect: () => runCommand('detachAudio') },
      { label: 'Üst ize (katmana) taşı', shortcut: '⌘⇧L', onSelect: () => runCommand('toLayer') },
      { separator: true },
      { label: 'Kopyala', shortcut: '⌘C', onSelect: () => runCommand('copy') },
      { label: 'Kes', shortcut: '⌘X', onSelect: () => runCommand('cut') },
      { label: 'Yapıştır', shortcut: '⌘V', disabled: !hasClipboard(), onSelect: () => runCommand('paste') },
      { label: 'Çoğalt', shortcut: '⌘D', onSelect: () => runCommand('duplicate') },
      { separator: true },
      { label: 'Sil (ripple)', shortcut: '⌫', onSelect: () => st().removeSelection() },
    ];
    openMenu(e.clientX, e.clientY, items);
  };

  let insertX: number | null = null;
  if (drag && drag.lane === null) {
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
        transform: isDragged ? `translate(${drag!.dx}px, ${drag!.dy}px)` : undefined,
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
          {selIds.size > 1 && (
            <span className="tl-mode sel-count" title="Shift/⌘ + tık ile seçime ekle/çıkar · ⌘C kopyala · ⌘D çoğalt · ⌫ sil">
              {selIds.size} seçili
            </span>
          )}
          <button
            className="btn ghost"
            disabled={clips.length === 0}
            title="Geçişlere whoosh, katman girişlerine kaydırma, metinlere pop sesi ekler"
            onClick={() =>
              void autoSfx().then((n) =>
                n > 0 ? toast.success(`${n} ses efekti eklendi`, 'Geri almak için ⌘Z') : toast.info('Eklenecek yer yok', 'Önce geçiş, metin veya video katmanı ekle.'),
              )
            }
          >
            <WandSparkles size={14} /> Oto SFX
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
          {range(videoLanes)
            .reverse()
            .map((t) => (
              <LaneHeader key={`vh${t}`} kind="video" track={t} count={videoLanes} />
            ))}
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
          {range(audioLanes).map((t) => (
            <LaneHeader key={`ah${t}`} kind="audio" track={t} count={audioLanes} />
          ))}
          <div className="track-add-row">
            <button className="track-add" onClick={() => st().addTrack('video')} title="Yeni video izi (üst üste bindirme)">
              <Plus size={11} /> Video
            </button>
            <button className="track-add" onClick={() => st().addTrack('audio')} title="Yeni ses izi">
              <Plus size={11} /> Ses
            </button>
          </div>
        </div>

        <div className="timeline-scroll" ref={scrollRef}>
          <div className="timeline-content" ref={contentRef} style={{ width: contentWidth }}>
            <Ruler zoom={zoom} fps={fps} viewStart={view.left} viewWidth={view.width} onScrubStart={startScrub} />
            <PacingRadar zoom={zoom} />

            <FreeLane
              kind="text"
              zoom={zoom}
              onScrub={startScrub}
              selected={selIds}
              items={texts.map((t) => ({ id: t.id, label: t.text.split('\n')[0] || 'Metin', start: t.start, duration: t.duration }))}
            />

            {range(videoLanes)
              .reverse()
              .map((t) => (
                <FreeLane
                  key={`v${t}`}
                  kind="overlay"
                  track={t}
                  dropTarget={drag?.lane === t}
                  zoom={zoom}
                  onScrub={startScrub}
                  selected={selIds}
                  items={overlays
                    .filter((o) => o.track === t)
                    .map((o) => ({ id: o.id, label: o.name, start: o.start, duration: o.duration }))}
                />
              ))}

            <div className="track video" onPointerDown={onTrackBackground}>
              {layout.map(({ clip, start }) => {
                const { isDragged, w, style } = clipBox(clip, start);
                return (
                  <div
                    key={clip.id}
                    className={`clip video${selIds.has(clip.id) ? ' selected' : ''}${isDragged ? ' dragging' : ''}${clip.speed !== 1 || clip.filter !== 'none' ? ' has-fx' : ''}`}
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
              {!drag &&
                layout.slice(0, -1).map(({ clip, end }) => {
                  const t = TRANSITIONS.find((x) => x.id === clip.transition) ?? TRANSITIONS[0];
                  return (
                    <button
                      key={`cut-${clip.id}`}
                      className={`cut-marker${clip.transition !== 'none' ? ' on' : ''}`}
                      style={{ left: end * zoom }}
                      title={`Geçiş: ${t.name} — değiştirmek için tıkla`}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        st().selectClip(clip.id);
                        openMenu(
                          e.clientX,
                          e.clientY,
                          TRANSITIONS.map((x) => ({
                            label: x.name,
                            checked: clip.transition === x.id,
                            onSelect: () => st().setClipProps(clip.id, { transition: x.id }),
                          })),
                        );
                      }}
                    >
                      <span>{clip.transition !== 'none' ? '✦' : '+'}</span>
                    </button>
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
                    className={`clip audio${silent ? ' silent' : ''}${selIds.has(clip.id) ? ' selected' : ''}${isDragged ? ' dragging' : ''}`}
                    style={style}
                    onPointerDown={(e) => onClipPointerDown(e, clip.id)}
                    onContextMenu={(e) => onClipContextMenu(e, clip)}
                  >
                    {!silent && (
                      <Waveform
                        filePath={clip.filePath}
                        mediaDuration={clip.mediaDuration}
                        from={clip.sourceIn}
                        to={clip.sourceOut}
                        width={clipDuration(clip) * zoom}
                        color="rgba(160, 240, 205, 0.75)"
                      />
                    )}
                    {silent && clipDuration(clip) * zoom > 60 && (
                      <span className="silent-label">
                        <VolumeX size={11} /> {clip.hasAudio ? 'kapalı' : 'sessiz'}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            {range(audioLanes).map((t) => (
              <FreeLane
                key={`a${t}`}
                kind="audio"
                track={t}
                zoom={zoom}
                onScrub={startScrub}
                selected={selIds}
                items={audios
                  .filter((a) => a.track === t)
                  .map((a) => ({
                    id: a.id,
                    label: a.name,
                    start: a.start,
                    duration: a.duration,
                    wave: { filePath: a.filePath, mediaDuration: a.mediaDuration, sourceIn: a.sourceIn, beats: a.kind === 'music' },
                  }))}
              />
            ))}
            <div className="track-add-spacer" onPointerDown={startScrub} />

            <PlayRangeOverlay zoom={zoom} />
            <Playhead zoom={zoom} scrollRef={scrollRef} onScrubStart={startScrub} />
          </div>
        </div>
      </div>
    </section>
  );
}
