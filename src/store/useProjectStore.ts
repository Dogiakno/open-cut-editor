import { create } from 'zustand';
import { editPoints, layoutClips, toSource, totalDuration } from '../utils/time';
import type { AspectRatio, FitMode } from '../data/project';
import { TEXT_STYLES, type TextOverlay, type TextStyleId } from '../data/text';

/** Rust `probe_media` komutunun döndürdüğü veri. */
export interface MediaMetadata {
  file_path: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  has_audio: boolean;
  has_video: boolean;
}

/** Proje kütüphanesindeki ham video. */
export interface MediaItem {
  id: string;
  name: string;
  filePath: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  markIn: number | null;
  markOut: number | null;
}

/** Kullanıcının içe aktardığı müzik / ses dosyası. */
export interface AudioAsset {
  id: string;
  name: string;
  filePath: string;
  duration: number;
}

export interface TimelineClip {
  id: string;
  mediaId: string;
  name: string;
  filePath: string;
  sourceIn: number;
  sourceOut: number;
  mediaDuration: number;
  fps: number;
  hasAudio: boolean;
  speed: number;
  volume: number;
  /** Görünüm: filtre (look) id'si ve ayarlar. */
  filter: string;
  brightness: number;
  contrast: number;
  saturation: number;
  /** Giriş/çıkış solma süreleri (saniye, timeline). */
  fadeIn: number;
  fadeOut: number;
}

/** Ses izi (A2): ses efektleri ve müzik. Timeline'da serbest konumlanır. */
export interface AudioItem {
  id: string;
  name: string;
  kind: 'sfx' | 'music';
  filePath: string;
  start: number;
  sourceIn: number;
  duration: number;
  mediaDuration: number;
  volume: number;
}

export type { TextOverlay };
export type ClipPatch = Partial<
  Pick<TimelineClip, 'speed' | 'volume' | 'filter' | 'brightness' | 'contrast' | 'saturation' | 'fadeIn' | 'fadeOut'>
>;

export type PanelId = 'source' | 'program' | 'timeline' | 'project';
export type LibraryTab = 'media' | 'audio' | 'effects' | 'text';
export type InspectorTab = 'edit' | 'source';
export type ItemRef = { kind: 'text' | 'audio'; id: string };

export interface PlayRange {
  start: number;
  end: number;
}

/** Geri al / ileri al kapsamındaki belge. */
interface Doc {
  clips: TimelineClip[];
  texts: TextOverlay[];
  audios: AudioItem[];
}

export const MIN_SPEED = 0.1;
export const MAX_SPEED = 16;
const MIN_CLIP_DURATION = 0.1;
const HISTORY_LIMIT = 100;

interface ProjectState extends Doc {
  projectName: string;
  aspect: AspectRatio;
  fit: FitMode;
  media: MediaItem[];
  audioAssets: AudioAsset[];
  selectedClipId: string | null;
  selectedItem: ItemRef | null;
  selectedMediaId: string | null;
  sourceMediaId: string | null;
  activePanel: PanelId;
  libraryTab: LibraryTab;
  inspectorTab: InspectorTab;

  // ---- Program oynatma ----
  currentTime: number;
  isPlaying: boolean;
  seekToken: number;
  shuttleRate: number;
  loop: boolean;
  playRange: PlayRange | null;
  playRangeClip: { id: string; pad: number } | null;
  inPoint: number | null;
  outPoint: number | null;
  bypassSpeed: boolean;
  reviewMode: boolean;
  roll: number;
  audioMuted: boolean;

  zoom: number;
  past: Doc[];
  future: Doc[];
  editSnapshot: Doc | null;

  // Oynatma
  setPlaybackTime: (time: number) => void;
  seek: (time: number) => void;
  stepFrames: (frames: number) => void;
  setIsPlaying: (playing: boolean) => void;
  togglePlay: () => void;
  playSegment: (start: number, end: number) => void;
  playClip: (opts?: { id?: string; around?: boolean }) => void;
  playInOut: () => void;
  shuttle: (key: 'J' | 'K' | 'L') => void;
  toggleLoop: () => void;
  toggleBypassSpeed: () => void;
  setRoll: (sec: number) => void;
  setReviewMode: (on: boolean) => void;
  toggleAudioMuted: () => void;
  markIn: () => void;
  markOut: () => void;
  clearInOut: () => void;
  goToEdit: (dir: -1 | 1) => void;
  projectFps: () => number;

  // Proje & paneller
  setAspect: (a: AspectRatio) => void;
  setFit: (f: FitMode) => void;
  setActivePanel: (p: PanelId) => void;
  setLibraryTab: (t: LibraryTab) => void;
  setInspectorTab: (t: InspectorTab) => void;
  setProjectName: (name: string) => void;
  setZoom: (zoom: number) => void;

  // Medya
  addMedia: (meta: MediaMetadata) => MediaItem;
  addAudioAsset: (meta: MediaMetadata) => AudioAsset;
  selectMedia: (id: string | null) => void;
  openInSource: (id: string) => void;
  setMediaMarks: (id: string, markIn: number | null, markOut: number | null) => void;
  addMediaToTimeline: (mediaId: string, opts?: { at?: number; split?: boolean; useMarks?: boolean }) => void;

  // Video klipleri
  selectClip: (id: string | null) => void;
  splitAtCurrentTime: () => void;
  removeClip: (id: string) => void;
  removeSelection: () => void;
  moveClip: (id: string, toIndex: number) => void;
  setClipProps: (id: string, patch: ClipPatch) => void;
  applyLookToAll: (filter: string) => void;
  beginEdit: (pause?: boolean) => void;
  patchClipLive: (id: string, patch: ClipPatch) => void;
  trimClip: (id: string, edge: 'start' | 'end', sourceTime: number) => void;
  endEdit: () => void;

  // Metin & ses katmanları
  selectItem: (ref: ItemRef | null) => void;
  addText: (style: TextStyleId, text?: string) => void;
  updateText: (id: string, patch: Partial<TextOverlay>, live?: boolean) => void;
  addAudio: (item: Omit<AudioItem, 'id' | 'start' | 'sourceIn'> & { start?: number }) => void;
  updateAudio: (id: string, patch: Partial<AudioItem>, live?: boolean) => void;
  removeItem: (ref: ItemRef) => void;

  undo: () => void;
  redo: () => void;
  /** Kayıtlı taslaktan belgeyi yükler. */
  loadDraft: (d: Partial<DraftData>) => void;
}

export interface DraftData extends Doc {
  projectName: string;
  aspect: AspectRatio;
  fit: FitMode;
  media: MediaItem[];
  audioAssets: AudioAsset[];
}

const fileNameOf = (p: string) => p.split(/[\\/]/).pop() || 'Dosya';
const clampSpeed = (s: number) => Math.min(MAX_SPEED, Math.max(MIN_SPEED, s));
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** Eski taslaklarda eksik alanları tamamlar. */
export function normalizeClip(c: Partial<TimelineClip> & Pick<TimelineClip, 'id' | 'filePath'>): TimelineClip {
  return {
    mediaId: '',
    name: fileNameOf(c.filePath),
    sourceIn: 0,
    sourceOut: 1,
    mediaDuration: c.sourceOut ?? 1,
    fps: 30,
    hasAudio: true,
    speed: 1,
    volume: 1,
    filter: 'none',
    brightness: 0,
    contrast: 1,
    saturation: 1,
    fadeIn: 0,
    fadeOut: 0,
    ...c,
  };
}

export const useProjectStore = create<ProjectState>((set, get) => {
  const doc = (): Doc => ({ clips: get().clips, texts: get().texts, audios: get().audios });

  /** Belgeyi geçmişe kaydederek değiştirir ve önizlemeyi yeniden senkronlar. */
  const commit = (patch: Partial<Doc>, extra: Partial<ProjectState> = {}, resync = true) => {
    const s = get();
    const clips = patch.clips ?? s.clips;
    const total = totalDuration(clips);
    set({
      past: [...s.past, doc()].slice(-HISTORY_LIMIT),
      future: [],
      ...patch,
      currentTime: Math.min(s.currentTime, total),
      ...(resync ? { seekToken: s.seekToken + 1 } : {}),
      inPoint: s.inPoint !== null && s.inPoint > total ? null : s.inPoint,
      outPoint: s.outPoint !== null && s.outPoint > total ? total : s.outPoint,
      ...extra,
    });
  };

  const sanitizePatch = (patch: ClipPatch): ClipPatch => {
    const p = { ...patch };
    if (p.speed !== undefined) p.speed = clampSpeed(p.speed);
    if (p.volume !== undefined) p.volume = clamp(p.volume, 0, 1);
    if (p.brightness !== undefined) p.brightness = clamp(p.brightness, -0.5, 0.5);
    if (p.contrast !== undefined) p.contrast = clamp(p.contrast, 0.5, 1.5);
    if (p.saturation !== undefined) p.saturation = clamp(p.saturation, 0, 2);
    if (p.fadeIn !== undefined) p.fadeIn = clamp(p.fadeIn, 0, 5);
    if (p.fadeOut !== undefined) p.fadeOut = clamp(p.fadeOut, 0, 5);
    return p;
  };

  /**
   * Klip özelliği değişikliği. Oynatma sırasında seek YAPILMAZ: motor yeni hızı/görünümü
   * anında uygular, böylece döngüde izlerken canlı ayarlanabilir.
   */
  const applyPropPatch = (id: string, p: ClipPatch) => {
    const s = get();
    const clips = s.clips.map((c) => (c.id === id ? { ...c, ...p } : c));
    const total = totalDuration(clips);
    let playRange = s.playRange;
    if (s.playRangeClip) {
      const item = layoutClips(clips).find((l) => l.clip.id === s.playRangeClip!.id);
      if (item) {
        const pad = s.playRangeClip.pad;
        playRange = { start: Math.max(0, item.start - pad), end: Math.min(total, item.end + pad) };
      }
    }
    set({
      clips,
      playRange,
      currentTime: Math.min(s.currentTime, total),
      ...(s.isPlaying ? {} : { seekToken: s.seekToken + 1 }),
    });
  };

  return {
    projectName: 'Yeni Proje',
    aspect: '9:16',
    fit: 'fill',
    media: [],
    audioAssets: [],
    clips: [],
    texts: [],
    audios: [],
    selectedClipId: null,
    selectedItem: null,
    selectedMediaId: null,
    sourceMediaId: null,
    activePanel: 'timeline',
    libraryTab: 'media',
    inspectorTab: 'edit',
    currentTime: 0,
    isPlaying: false,
    seekToken: 0,
    shuttleRate: 1,
    loop: false,
    playRange: null,
    playRangeClip: null,
    inPoint: null,
    outPoint: null,
    bypassSpeed: false,
    reviewMode: false,
    roll: 2,
    audioMuted: false,
    zoom: 60,
    past: [],
    future: [],
    editSnapshot: null,

    /* ------------------------------ Oynatma ------------------------------ */

    setPlaybackTime: (time) => {
      if (time !== get().currentTime) set({ currentTime: time });
    },

    seek: (time) => {
      const s = get();
      const total = totalDuration(s.clips);
      set({ currentTime: clamp(time, 0, total), seekToken: s.seekToken + 1 });
    },

    stepFrames: (frames) => {
      const s = get();
      const fps = s.projectFps();
      const frame = Math.round(s.currentTime * fps) + frames;
      get().setIsPlaying(false);
      get().seek(frame / fps);
    },

    setIsPlaying: (playing) => {
      if (playing && get().clips.length === 0) return;
      if (playing) set({ isPlaying: true });
      else set({ isPlaying: false, playRange: null, playRangeClip: null, shuttleRate: 1 });
    },

    togglePlay: () => {
      const s = get();
      if (s.isPlaying) s.setIsPlaying(false);
      else {
        set({ shuttleRate: 1 });
        s.setIsPlaying(true);
      }
    },

    playSegment: (start, end) => {
      const s = get();
      const total = totalDuration(s.clips);
      const a = clamp(start, 0, total);
      const b = clamp(end, a, total);
      if (b - a < 1 / s.projectFps()) return;
      set({
        playRange: { start: a, end: b },
        playRangeClip: null,
        currentTime: a,
        seekToken: s.seekToken + 1,
        shuttleRate: 1,
        isPlaying: true,
      });
    },

    playClip: (opts) => {
      const s = get();
      const layout = layoutClips(s.clips);
      const id = opts?.id ?? s.selectedClipId;
      const item =
        layout.find((l) => l.clip.id === id) ??
        layout.find((l) => s.currentTime >= l.start && s.currentTime < l.end) ??
        layout[layout.length - 1];
      if (!item) return;
      const pad = opts?.around ? s.roll : 0;
      set({ selectedClipId: item.clip.id, selectedItem: null, inspectorTab: 'edit' });
      s.playSegment(item.start - pad, item.end + pad);
      if (get().playRange) set({ playRangeClip: { id: item.clip.id, pad } });
    },

    playInOut: () => {
      const s = get();
      s.playSegment(s.inPoint ?? 0, s.outPoint ?? totalDuration(s.clips));
    },

    shuttle: (key) => {
      const s = get();
      if (key === 'K') return s.setIsPlaying(false);
      if (s.clips.length === 0) return;
      const dir = key === 'L' ? 1 : -1;
      const rate = !s.isPlaying || Math.sign(s.shuttleRate) !== dir ? dir : clamp(s.shuttleRate * 2, -8, 8);
      set({ shuttleRate: rate, isPlaying: true });
    },

    toggleLoop: () => set({ loop: !get().loop }),
    toggleBypassSpeed: () => set({ bypassSpeed: !get().bypassSpeed }),
    setRoll: (sec) => set({ roll: clamp(sec, 0, 10) }),
    setReviewMode: (on) => set({ reviewMode: on }),
    toggleAudioMuted: () => set({ audioMuted: !get().audioMuted }),

    markIn: () => {
      const s = get();
      const t = s.currentTime;
      set({ inPoint: t, outPoint: s.outPoint !== null && s.outPoint <= t ? null : s.outPoint });
    },
    markOut: () => {
      const s = get();
      const t = s.currentTime;
      set({ outPoint: t, inPoint: s.inPoint !== null && s.inPoint >= t ? null : s.inPoint });
    },
    clearInOut: () => set({ inPoint: null, outPoint: null }),

    goToEdit: (dir) => {
      const s = get();
      const pts = editPoints(s.clips);
      const eps = 1e-4;
      const target =
        dir > 0 ? pts.find((p) => p > s.currentTime + eps) : [...pts].reverse().find((p) => p < s.currentTime - eps);
      if (target === undefined) return;
      s.setIsPlaying(false);
      s.seek(target);
    },

    projectFps: () => get().clips[0]?.fps || get().media[0]?.fps || 30,

    /* -------------------------- Proje & paneller -------------------------- */

    setAspect: (a) => set({ aspect: a }),
    setFit: (f) => set({ fit: f }),
    setActivePanel: (p) => {
      if (get().activePanel !== p) set({ activePanel: p });
    },
    setLibraryTab: (t) => set({ libraryTab: t }),
    setInspectorTab: (t) => set({ inspectorTab: t }),
    setProjectName: (name) => set({ projectName: name }),
    setZoom: (zoom) => set({ zoom: clamp(zoom, 8, 400) }),

    /* ------------------------------- Medya ------------------------------- */

    addMedia: (meta) => {
      const existing = get().media.find((m) => m.filePath === meta.file_path);
      if (existing) return existing;
      const item: MediaItem = {
        id: crypto.randomUUID(),
        name: fileNameOf(meta.file_path),
        filePath: meta.file_path,
        duration: meta.duration,
        width: meta.width,
        height: meta.height,
        fps: meta.fps || 30,
        hasAudio: meta.has_audio,
        markIn: null,
        markOut: null,
      };
      set((s) => ({ media: [...s.media, item], selectedMediaId: item.id, sourceMediaId: s.sourceMediaId ?? item.id }));
      return item;
    },

    addAudioAsset: (meta) => {
      const existing = get().audioAssets.find((a) => a.filePath === meta.file_path);
      if (existing) return existing;
      const a: AudioAsset = { id: crypto.randomUUID(), name: fileNameOf(meta.file_path), filePath: meta.file_path, duration: meta.duration };
      set((s) => ({ audioAssets: [...s.audioAssets, a] }));
      return a;
    },

    selectMedia: (id) => set({ selectedMediaId: id }),

    openInSource: (id) => set({ sourceMediaId: id, selectedMediaId: id, inspectorTab: 'source', activePanel: 'source' }),

    setMediaMarks: (id, markIn, markOut) =>
      set((s) => ({ media: s.media.map((m) => (m.id === id ? { ...m, markIn, markOut } : m)) })),

    addMediaToTimeline: (mediaId, opts) => {
      const m = get().media.find((x) => x.id === mediaId);
      if (!m || m.duration <= 0) return;
      let sIn = 0;
      let sOut = m.duration;
      if (opts?.useMarks) {
        sIn = m.markIn ?? 0;
        sOut = m.markOut ?? m.duration;
        if (sOut - sIn < MIN_CLIP_DURATION) {
          sIn = 0;
          sOut = m.duration;
        }
      }
      const clip = normalizeClip({
        id: crypto.randomUUID(),
        mediaId: m.id,
        name: m.name,
        filePath: m.filePath,
        sourceIn: sIn,
        sourceOut: sOut,
        mediaDuration: m.duration,
        fps: m.fps,
        hasAudio: m.hasAudio,
      });

      const clips = get().clips;
      const extra = { selectedClipId: clip.id, selectedItem: null };
      if (opts?.at === undefined) return commit({ clips: [...clips, clip] }, extra);

      const at = opts.at;
      const next: TimelineClip[] = [];
      let inserted = false;
      for (const item of layoutClips(clips)) {
        if (!inserted && at <= item.start + 1e-6) {
          next.push(clip);
          inserted = true;
        }
        if (!inserted && at > item.start && at < item.end) {
          inserted = true;
          if (opts.split && at - item.start > 1e-3 && item.end - at > 1e-3) {
            const sp = toSource(item, at);
            next.push({ ...item.clip, id: crypto.randomUUID(), sourceOut: sp }, clip, { ...item.clip, id: crypto.randomUUID(), sourceIn: sp });
            continue;
          }
          if (at < (item.start + item.end) / 2) next.push(clip, item.clip);
          else next.push(item.clip, clip);
          continue;
        }
        next.push(item.clip);
      }
      if (!inserted) next.push(clip);
      commit({ clips: next }, extra);
    },

    /* ---------------------------- Video klipleri ---------------------------- */

    selectClip: (id) => {
      const s = get();
      if (s.selectedClipId === id && !s.selectedItem) return;
      set({ selectedClipId: id, selectedItem: null, ...(id ? { inspectorTab: 'edit' as const } : {}) });
    },

    splitAtCurrentTime: () => {
      const { clips, currentTime } = get();
      const minGap = Math.max(1 / get().projectFps(), 0.02);
      let changed = false;
      let rightId: string | null = null;
      const next: TimelineClip[] = [];
      for (const item of layoutClips(clips)) {
        const { clip, start, end } = item;
        if (!changed && currentTime > start + minGap && currentTime < end - minGap) {
          const sp = toSource(item, currentTime);
          rightId = crypto.randomUUID();
          // Solma, kesilen tarafa göre bölünür: giriş solması solda, çıkış solması sağda kalır.
          next.push({ ...clip, id: crypto.randomUUID(), sourceOut: sp, fadeOut: 0 }, { ...clip, id: rightId, sourceIn: sp, fadeIn: 0 });
          changed = true;
        } else next.push(clip);
      }
      if (!changed) return;
      // Bölme oynatma pozisyonunu değiştirmez: seek yok, oynatma takılmaz.
      commit({ clips: next }, { selectedClipId: rightId, selectedItem: null }, false);
    },

    removeClip: (id) => {
      const s = get();
      if (!s.clips.some((c) => c.id === id)) return;
      commit({ clips: s.clips.filter((c) => c.id !== id) }, { selectedClipId: s.selectedClipId === id ? null : s.selectedClipId });
    },

    removeSelection: () => {
      const s = get();
      if (s.selectedItem) s.removeItem(s.selectedItem);
      else if (s.selectedClipId) s.removeClip(s.selectedClipId);
    },

    moveClip: (id, toIndex) => {
      const clips = [...get().clips];
      const from = clips.findIndex((c) => c.id === id);
      if (from < 0) return;
      const target = clamp(toIndex, 0, clips.length - 1);
      if (target === from) return;
      const [clip] = clips.splice(from, 1);
      clips.splice(target, 0, clip);
      commit({ clips });
    },

    setClipProps: (id, patch) => {
      const p = sanitizePatch(patch);
      const s = get();
      const clip = s.clips.find((c) => c.id === id);
      if (!clip || (Object.keys(p) as (keyof ClipPatch)[]).every((k) => clip[k] === p[k])) return;
      set({ past: [...s.past, doc()].slice(-HISTORY_LIMIT), future: [] });
      applyPropPatch(id, p);
    },

    applyLookToAll: (filter) => {
      const s = get();
      if (s.clips.every((c) => c.filter === filter)) return;
      commit({ clips: s.clips.map((c) => ({ ...c, filter })) }, {}, !s.isPlaying);
    },

    beginEdit: (pause = true) =>
      set({
        editSnapshot: doc(),
        ...(pause ? { isPlaying: false, playRange: null, playRangeClip: null, shuttleRate: 1 } : {}),
      }),

    patchClipLive: (id, patch) => applyPropPatch(id, sanitizePatch(patch)),

    trimClip: (id, edge, sourceTime) => {
      const s = get();
      const clips = s.clips.map((c) => {
        if (c.id !== id) return c;
        const minSrc = MIN_CLIP_DURATION * c.speed;
        if (edge === 'start') return { ...c, sourceIn: clamp(sourceTime, 0, c.sourceOut - minSrc) };
        return { ...c, sourceOut: clamp(sourceTime, c.sourceIn + minSrc, c.mediaDuration) };
      });
      set({ clips, seekToken: s.seekToken + 1, currentTime: Math.min(s.currentTime, totalDuration(clips)) });
    },

    endEdit: () => {
      const s = get();
      const snap = s.editSnapshot;
      if (!snap) return;
      const changed = snap.clips !== s.clips || snap.texts !== s.texts || snap.audios !== s.audios;
      set({ editSnapshot: null, ...(changed ? { past: [...s.past, snap].slice(-HISTORY_LIMIT), future: [] } : {}) });
    },

    /* -------------------------- Metin & ses katmanları -------------------------- */

    selectItem: (ref) => set({ selectedItem: ref, ...(ref ? { selectedClipId: null, inspectorTab: 'edit' as const } : {}) }),

    addText: (style, text) => {
      const s = get();
      const preset = TEXT_STYLES.find((t) => t.id === style) ?? TEXT_STYLES[0];
      const total = totalDuration(s.clips);
      const start = total > 0 ? Math.min(s.currentTime, Math.max(0, total - 0.5)) : 0;
      const o: TextOverlay = {
        id: crypto.randomUUID(),
        text: text ?? (style === 'caption' ? 'Altyazı metni' : preset.name),
        start,
        duration: total > 0 ? Math.max(0.5, Math.min(3, total - start)) : 3,
        style,
        x: 0.5,
        y: preset.y,
        size: preset.size,
        color: preset.color,
      };
      commit({ texts: [...s.texts, o] }, { selectedItem: { kind: 'text', id: o.id }, selectedClipId: null, inspectorTab: 'edit' }, false);
    },

    updateText: (id, patch, live = false) => {
      const s = get();
      const p = { ...patch };
      if (p.start !== undefined) p.start = Math.max(0, p.start);
      if (p.duration !== undefined) p.duration = Math.max(0.1, p.duration);
      if (p.size !== undefined) p.size = clamp(p.size, 0.015, 0.25);
      if (p.x !== undefined) p.x = clamp(p.x, 0, 1);
      if (p.y !== undefined) p.y = clamp(p.y, 0, 1);
      const texts = s.texts.map((t) => (t.id === id ? { ...t, ...p } : t));
      if (live) set({ texts });
      else commit({ texts }, {}, false);
    },

    addAudio: (item) => {
      const s = get();
      const a: AudioItem = { ...item, id: crypto.randomUUID(), start: Math.max(0, item.start ?? s.currentTime), sourceIn: 0 };
      commit({ audios: [...s.audios, a] }, { selectedItem: { kind: 'audio', id: a.id }, selectedClipId: null, inspectorTab: 'edit' }, false);
    },

    updateAudio: (id, patch, live = false) => {
      const s = get();
      const audios = s.audios.map((a) => {
        if (a.id !== id) return a;
        const n = { ...a, ...patch };
        n.start = Math.max(0, n.start);
        n.sourceIn = clamp(n.sourceIn, 0, Math.max(0, n.mediaDuration - 0.05));
        n.duration = clamp(n.duration, 0.05, n.mediaDuration - n.sourceIn);
        n.volume = clamp(n.volume, 0, 1);
        return n;
      });
      if (live) set({ audios });
      else commit({ audios }, {}, false);
    },

    removeItem: (ref) => {
      const s = get();
      const extra = { selectedItem: s.selectedItem?.id === ref.id ? null : s.selectedItem };
      if (ref.kind === 'text') commit({ texts: s.texts.filter((t) => t.id !== ref.id) }, extra, false);
      else commit({ audios: s.audios.filter((a) => a.id !== ref.id) }, extra, false);
    },

    /* ------------------------------ Geçmiş ------------------------------ */

    undo: () => {
      const s = get();
      const prev = s.past[s.past.length - 1];
      if (!prev) return;
      set({
        past: s.past.slice(0, -1),
        future: [doc(), ...s.future],
        ...prev,
        isPlaying: false,
        playRange: null,
        currentTime: Math.min(s.currentTime, totalDuration(prev.clips)),
        seekToken: s.seekToken + 1,
        selectedClipId: prev.clips.some((c) => c.id === s.selectedClipId) ? s.selectedClipId : null,
      });
    },

    redo: () => {
      const s = get();
      const next = s.future[0];
      if (!next) return;
      set({
        past: [...s.past, doc()],
        future: s.future.slice(1),
        ...next,
        isPlaying: false,
        playRange: null,
        currentTime: Math.min(s.currentTime, totalDuration(next.clips)),
        seekToken: s.seekToken + 1,
        selectedClipId: next.clips.some((c) => c.id === s.selectedClipId) ? s.selectedClipId : null,
      });
    },

    loadDraft: (d) => {
      const s = get();
      set({
        projectName: d.projectName ?? s.projectName,
        aspect: d.aspect ?? s.aspect,
        fit: d.fit ?? s.fit,
        media: (d.media ?? []).map((m) => ({ ...m, markIn: m.markIn ?? null, markOut: m.markOut ?? null })),
        audioAssets: d.audioAssets ?? [],
        clips: (d.clips ?? []).map(normalizeClip),
        texts: d.texts ?? [],
        audios: d.audios ?? [],
        past: [],
        future: [],
        currentTime: 0,
        seekToken: s.seekToken + 1,
        sourceMediaId: d.media?.[0]?.id ?? null,
      });
    },
  };
});
