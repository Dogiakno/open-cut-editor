import { create } from 'zustand';
import { layoutClips, totalDuration } from '../utils/time';

/** Rust `probe_media` komutunun döndürdüğü veri. */
export interface MediaMetadata {
  file_path: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  has_audio: boolean;
}

/** Media Pool'daki ham medya. */
export interface MediaItem {
  id: string;
  name: string;
  filePath: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
}

export interface TimelineClip {
  id: string;
  mediaId: string;
  name: string;
  filePath: string;
  sourceIn: number;
  sourceOut: number;
  /** Kaynak dosyanın tam süresi (trim sınırı). */
  mediaDuration: number;
  fps: number;
  hasAudio: boolean;
}

const MIN_CLIP_DURATION = 0.1;
const HISTORY_LIMIT = 100;

interface ProjectState {
  projectName: string;
  media: MediaItem[];
  clips: TimelineClip[];
  selectedClipId: string | null;
  selectedMediaId: string | null;

  currentTime: number;
  isPlaying: boolean;
  /**
   * Her açık (explicit) seek isteğinde artar. Oynatma motoru yalnızca bu değer
   * değiştiğinde `<video>.currentTime` üzerine yazar.
   */
  seekToken: number;

  /** Timeline yakınlaştırma: saniye başına piksel. */
  zoom: number;

  past: TimelineClip[][];
  future: TimelineClip[][];
  /** Sürükleme (trim/taşıma) işlemi başladığındaki anlık görüntü. */
  editSnapshot: TimelineClip[] | null;

  // Oynatma
  /** Yalnızca oynatma motoru tarafından (rAF döngüsü) çağrılır; seek yapmaz. */
  setPlaybackTime: (time: number) => void;
  seek: (time: number) => void;
  stepFrames: (frames: number) => void;
  setIsPlaying: (playing: boolean) => void;
  togglePlay: () => void;
  projectFps: () => number;

  // Medya
  addMedia: (meta: MediaMetadata) => MediaItem;
  selectMedia: (id: string | null) => void;
  addMediaToTimeline: (mediaId: string) => void;

  // Timeline düzenleme
  selectClip: (id: string | null) => void;
  splitAtCurrentTime: () => void;
  removeClip: (id: string) => void;
  removeSelectedClip: () => void;
  moveClip: (id: string, toIndex: number) => void;
  beginEdit: () => void;
  trimClip: (id: string, edge: 'start' | 'end', sourceTime: number) => void;
  endEdit: () => void;
  undo: () => void;
  redo: () => void;

  setZoom: (zoom: number) => void;
  setProjectName: (name: string) => void;
}

const fileNameOf = (p: string) => p.split(/[\\/]/).pop() || 'Video';

export const useProjectStore = create<ProjectState>((set, get) => {
  /** Klip listesini geçmişe kaydederek değiştirir ve önizlemeyi yeniden senkronlar. */
  const commitClips = (next: TimelineClip[], extra: Partial<ProjectState> = {}) => {
    const s = get();
    const total = totalDuration(next);
    set({
      past: [...s.past, s.clips].slice(-HISTORY_LIMIT),
      future: [],
      clips: next,
      currentTime: Math.min(s.currentTime, total),
      seekToken: s.seekToken + 1,
      ...extra,
    });
  };

  return {
    projectName: 'Adsız Proje',
    media: [],
    clips: [],
    selectedClipId: null,
    selectedMediaId: null,
    currentTime: 0,
    isPlaying: false,
    seekToken: 0,
    zoom: 60,
    past: [],
    future: [],
    editSnapshot: null,

    setPlaybackTime: (time) => {
      if (time !== get().currentTime) set({ currentTime: time });
    },

    seek: (time) => {
      const s = get();
      const total = totalDuration(s.clips);
      set({ currentTime: Math.min(Math.max(0, time), total), seekToken: s.seekToken + 1 });
    },

    stepFrames: (frames) => {
      const s = get();
      const fps = s.projectFps();
      // Önce kare sınırına hizala, sonra adım at.
      const frame = Math.round(s.currentTime * fps) + frames;
      set({ isPlaying: false });
      get().seek(frame / fps);
    },

    setIsPlaying: (playing) => {
      if (playing && get().clips.length === 0) return;
      set({ isPlaying: playing });
    },
    togglePlay: () => get().setIsPlaying(!get().isPlaying),

    projectFps: () => get().clips[0]?.fps || get().media[0]?.fps || 30,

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
      };
      set((s) => ({ media: [...s.media, item], selectedMediaId: item.id }));
      return item;
    },

    selectMedia: (id) => set({ selectedMediaId: id }),

    addMediaToTimeline: (mediaId) => {
      const m = get().media.find((x) => x.id === mediaId);
      if (!m || m.duration <= 0) return;
      const clip: TimelineClip = {
        id: crypto.randomUUID(),
        mediaId: m.id,
        name: m.name,
        filePath: m.filePath,
        sourceIn: 0,
        sourceOut: m.duration,
        mediaDuration: m.duration,
        fps: m.fps,
        hasAudio: m.hasAudio,
      };
      commitClips([...get().clips, clip], { selectedClipId: clip.id });
    },

    selectClip: (id) => set({ selectedClipId: id }),

    splitAtCurrentTime: () => {
      const { clips, currentTime } = get();
      const fps = get().projectFps();
      const minGap = Math.max(1 / fps, 0.02);
      let changed = false;
      let rightId: string | null = null;
      const next: TimelineClip[] = [];

      for (const item of layoutClips(clips)) {
        const { clip, start, end } = item;
        if (!changed && currentTime > start + minGap && currentTime < end - minGap) {
          const splitPoint = clip.sourceIn + (currentTime - start);
          rightId = crypto.randomUUID();
          next.push({ ...clip, id: crypto.randomUUID(), sourceOut: splitPoint }, { ...clip, id: rightId, sourceIn: splitPoint });
          changed = true;
        } else {
          next.push(clip);
        }
      }
      if (!changed) return;
      // Bölme işlemi oynatma pozisyonunu değiştirmez: seek isteği göndermiyoruz,
      // böylece oynatma sırasında kesme yapılsa bile video takılmaz.
      const s = get();
      set({
        past: [...s.past, s.clips].slice(-HISTORY_LIMIT),
        future: [],
        clips: next,
        selectedClipId: rightId,
      });
    },

    removeClip: (id) => {
      const s = get();
      if (!s.clips.some((c) => c.id === id)) return;
      commitClips(
        s.clips.filter((c) => c.id !== id),
        { selectedClipId: s.selectedClipId === id ? null : s.selectedClipId },
      );
    },

    removeSelectedClip: () => {
      const id = get().selectedClipId;
      if (id) get().removeClip(id);
    },

    moveClip: (id, toIndex) => {
      const clips = [...get().clips];
      const from = clips.findIndex((c) => c.id === id);
      if (from < 0) return;
      const target = Math.max(0, Math.min(clips.length - 1, toIndex));
      if (target === from) return;
      const [clip] = clips.splice(from, 1);
      clips.splice(target, 0, clip);
      commitClips(clips);
    },

    beginEdit: () => set({ editSnapshot: get().clips, isPlaying: false }),

    trimClip: (id, edge, sourceTime) => {
      const s = get();
      const clips = s.clips.map((c) => {
        if (c.id !== id) return c;
        if (edge === 'start') {
          const v = Math.min(Math.max(0, sourceTime), c.sourceOut - MIN_CLIP_DURATION);
          return { ...c, sourceIn: v };
        }
        const v = Math.max(Math.min(c.mediaDuration, sourceTime), c.sourceIn + MIN_CLIP_DURATION);
        return { ...c, sourceOut: v };
      });
      // Canlı güncelleme: geçmişe yazma, endEdit'te tek adım olarak kaydedilir.
      set({ clips, seekToken: s.seekToken + 1, currentTime: Math.min(s.currentTime, totalDuration(clips)) });
    },

    endEdit: () => {
      const s = get();
      if (!s.editSnapshot) return;
      const changed = s.editSnapshot !== s.clips;
      set({
        editSnapshot: null,
        ...(changed ? { past: [...s.past, s.editSnapshot].slice(-HISTORY_LIMIT), future: [] } : {}),
      });
    },

    undo: () => {
      const s = get();
      const prev = s.past[s.past.length - 1];
      if (!prev) return;
      set({
        past: s.past.slice(0, -1),
        future: [s.clips, ...s.future],
        clips: prev,
        isPlaying: false,
        currentTime: Math.min(s.currentTime, totalDuration(prev)),
        seekToken: s.seekToken + 1,
        selectedClipId: prev.some((c) => c.id === s.selectedClipId) ? s.selectedClipId : null,
      });
    },

    redo: () => {
      const s = get();
      const next = s.future[0];
      if (!next) return;
      set({
        past: [...s.past, s.clips],
        future: s.future.slice(1),
        clips: next,
        isPlaying: false,
        currentTime: Math.min(s.currentTime, totalDuration(next)),
        seekToken: s.seekToken + 1,
        selectedClipId: next.some((c) => c.id === s.selectedClipId) ? s.selectedClipId : null,
      });
    },

    setZoom: (zoom) => set({ zoom: Math.min(400, Math.max(8, zoom)) }),
    setProjectName: (name) => set({ projectName: name }),
  };
});
