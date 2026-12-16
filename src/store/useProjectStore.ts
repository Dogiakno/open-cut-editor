import { create } from 'zustand';
import { editPoints, layoutClips, toSource, totalDuration } from '../utils/time';
import type { AspectRatio, FitMode } from '../data/project';
import { TEXT_STYLES, type TextOverlay, type TextStyleId } from '../data/text';
import type { MotionKind, TransitionKind } from '../lib/visual';
import { useSettingsStore } from './useSettingsStore';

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
  /** Ken Burns hareketi ve şiddeti (0–0.5). */
  motion: MotionKind;
  motionAmount: number;
  /** Bu klipten SONRAKİ klibe kesmedeki geçiş ve toplam süresi (sn). */
  transition: TransitionKind;
  transitionDur: number;
  /** Renk sıcaklığı -1…1 ve vinyet 0…1. */
  temperature: number;
  vignette: number;
}

/** Ses izi (A2): ses efektleri ve müzik. Timeline'da serbest konumlanır. */
export interface AudioItem {
  id: string;
  name: string;
  /** voice = videodan ayrılmış ses. */
  kind: 'sfx' | 'music' | 'voice';
  filePath: string;
  start: number;
  sourceIn: number;
  duration: number;
  mediaDuration: number;
  volume: number;
  /** Ana izde ses (konuşma) varken otomatik kıs (ducking). */
  duck: boolean;
  /** Ses izi sırası: 0 = A2, 1 = A3 … */
  track: number;
  /** Detaylı ses ayarları (export'ta FFmpeg filtreleri). */
  fadeIn: number;
  fadeOut: number;
  /** Stereo konum -1 (sol) … 1 (sağ). */
  pan: number;
  /** 3 bant EQ, dB (-12…12): bas 120 Hz, orta 1.2 kHz, tiz 8 kHz. */
  eqLow: number;
  eqMid: number;
  eqHigh: number;
  /** Gürültü azaltma 0…1. */
  denoise: number;
  /** Perde, yarım ton (-12…12); hız değişmez. */
  pitch: number;
  /** Dinamik dengeleyici (kompresör). */
  compress: boolean;
  /** Ses efekti (CapCut'taki ses değiştiriciler gibi). */
  voiceFx: VoiceFx;
}

export type VoiceFx = 'none' | 'radio' | 'phone' | 'megaphone' | 'echo' | 'hall' | 'deep' | 'chipmunk';

/** Yeni ses öğesi için detaylı ayarların varsayılanları. */
export const AUDIO_DEFAULTS = {
  fadeIn: 0,
  fadeOut: 0,
  pan: 0,
  eqLow: 0,
  eqMid: 0,
  eqHigh: 0,
  denoise: 0,
  pitch: 0,
  compress: false,
  voiceFx: 'none' as VoiceFx,
};

export type { TextOverlay };
export type ClipPatch = Partial<
  Pick<
    TimelineClip,
    | 'speed'
    | 'volume'
    | 'filter'
    | 'brightness'
    | 'contrast'
    | 'saturation'
    | 'fadeIn'
    | 'fadeOut'
    | 'motion'
    | 'motionAmount'
    | 'transition'
    | 'transitionDur'
    | 'temperature'
    | 'vignette'
  >
>;

export type PanelId = 'source' | 'program' | 'timeline' | 'project';
export type LibraryTab = 'media' | 'audio' | 'effects' | 'text';
export type InspectorTab = 'edit' | 'source';
export type ItemRef = { kind: 'text' | 'audio' | 'overlay'; id: string };
/** Çoklu seçimdeki bir öğe: ana iz klibi veya serbest izlerden biri. */
export type SelRef = { kind: 'clip' | 'text' | 'audio' | 'overlay'; id: string };

/**
 * Video üstüne video (V2 katmanı / resim içinde resim). Ana izden bağımsız konumlanır;
 * tuval üzerinde merkez (x, y) ve genişlik oranı (scale) ile yerleşir, en-boy oranı korunur.
 */
export interface OverlayClip {
  id: string;
  mediaId: string;
  name: string;
  filePath: string;
  start: number;
  sourceIn: number;
  duration: number;
  mediaDuration: number;
  /** Kaynak videonun en/boy oranı (genişlik / yükseklik). */
  aspect: number;
  hasAudio: boolean;
  x: number;
  y: number;
  /** Tuval genişliğine oranla katman genişliği (0.1–1.5). */
  scale: number;
  opacity: number;
  volume: number;
  /** Video izi sırası: 0 = V2, 1 = V3 … (büyük olan üstte görünür). */
  track: number;
}

export interface PlayRange {
  start: number;
  end: number;
}

/** Geri al / ileri al kapsamındaki belge. */
interface Doc {
  clips: TimelineClip[];
  texts: TextOverlay[];
  audios: AudioItem[];
  overlays: OverlayClip[];
  /** Kullanıcının açtığı boş izler dahil iz sayıları (en az 1). */
  videoTracks: number;
  audioTracks: number;
}

export const MIN_SPEED = 0.1;
export const MAX_SPEED = 16;
const MIN_CLIP_DURATION = 0.1;
const HISTORY_LIMIT = 100;

export interface ProjectState extends Doc {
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
  /** Toplu metin ekleme (SRT içe aktarma) — tek geri-al adımı. */
  addTexts: (items: Omit<TextOverlay, 'id'>[]) => void;
  /** V1'i verilen timeline zamanlarından böler (ritme göre kes) — tek geri-al adımı. */
  splitAtTimes: (times: number[]) => number;
  /** Klibin sessiz kısımlarını (kaynak saniyesi) çıkarır, konuşan parçalar kalır. */
  removeSilences: (clipId: string, silences: { start: number; end: number }[], pad?: number) => number;
  updateText: (id: string, patch: Partial<TextOverlay>, live?: boolean) => void;
  addAudio: (
    item: Pick<AudioItem, 'name' | 'kind' | 'filePath' | 'duration' | 'mediaDuration' | 'volume'> & { start?: number; duck?: boolean; track?: number },
  ) => void;
  updateAudio: (id: string, patch: Partial<AudioItem>, live?: boolean) => void;
  /** Toplu ses ekleme (otomatik SFX) — tek geri-al adımı; çakışanlar yeni ize geçer. */
  addAudios: (items: (Pick<AudioItem, 'name' | 'kind' | 'filePath' | 'duration' | 'mediaDuration' | 'volume' | 'start'>)[]) => number;
  /** Aralığı ayrı parçaya ayırıp ona hareket (punch-in zoom) verir. */
  punchIn: (start: number, end: number) => void;
  removeItem: (ref: ItemRef) => void;
  addOverlay: (mediaId: string, at?: number, track?: number) => void;
  /** Boş bir video/ses izi ekler. */
  addTrack: (kind: 'video' | 'audio') => void;
  /** İzi içindekilerle birlikte siler; üstteki izler bir aşağı kayar. */
  removeTrack: (kind: 'video' | 'audio', track: number) => void;
  updateOverlay: (id: string, patch: Partial<OverlayClip>, live?: boolean) => void;

  /** Çoklu seçim (Shift/⌘ ile). selectedClipId/selectedItem birincil öğedir (Inspector onu gösterir). */
  selection: SelRef[];
  /** Shift/⌘ tıklama: seçime ekle / seçimden çıkar. */
  toggleSelect: (ref: SelRef) => void;
  setSelection: (refs: SelRef[]) => void;
  selectAll: () => void;
  copySelection: () => number;
  cutSelection: () => number;
  /** Panodakileri playhead'e yapıştırır (ana iz klipleri playhead'deki kesmeye, diğerleri boş ize). */
  paste: () => number;
  duplicateSelection: () => number;
  /** Klibin sesini ayrı bir ses izine çıkarır, klibin kendi sesini kapatır. Hata mesajı ya da null. */
  detachAudio: (clipId: string) => string | null;
  /** Ana iz klibini video katmanına taşır (ripple). Hata mesajı ya da null. */
  clipToOverlay: (clipId: string, track: number, start: number) => string | null;
  /** Video katmanını ana ize, verilen zamana en yakın kesmeye taşır. */
  overlayToMain: (overlayId: string, at: number) => void;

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
    motion: 'none',
    motionAmount: 0.15,
    transition: 'none',
    transitionDur: 0.5,
    temperature: 0,
    vignette: 0,
    ...c,
  };
}

export const MAX_TRACKS = 12;

type ClipboardDoc = Pick<Doc, 'clips' | 'texts' | 'audios' | 'overlays'>;
/** Uygulama içi pano (kopyala / kes / yapıştır). */
let clipboard: ClipboardDoc | null = null;
export const hasClipboard = () => !!clipboard;

/** Seçimin hâlâ var olan öğeleri; seçim boşsa birincil seçim. */
function liveSelection(s: ProjectState): SelRef[] {
  const exists = (r: SelRef) =>
    r.kind === 'clip'
      ? s.clips.some((c) => c.id === r.id)
      : r.kind === 'text'
        ? s.texts.some((t) => t.id === r.id)
        : r.kind === 'audio'
          ? s.audios.some((a) => a.id === r.id)
          : s.overlays.some((o) => o.id === r.id);
  const sel = s.selection.filter(exists);
  if (sel.length) return sel;
  if (s.selectedItem) return [s.selectedItem];
  if (s.selectedClipId) return [{ kind: 'clip', id: s.selectedClipId }];
  return [];
}

/** Video katmanlarını üst üste binme sırasına dizer: düşük iz altta, yüksek iz üstte. */
function stackOrder(list: OverlayClip[]): OverlayClip[] {
  return [...list].sort((a, b) => a.track - b.track);
}

/** [start, start+dur) aralığında boş olan en alttaki iz; hepsi doluysa yeni iz. */
function freeTrack(items: { track: number; start: number; duration: number }[], start: number, dur: number): number {
  const end = start + dur;
  for (let t = 0; ; t++) {
    const busy = items.some((x) => x.track === t && x.start < end - 1e-3 && x.start + x.duration > start + 1e-3);
    if (!busy) return t;
  }
}

/**
 * Klibi kaynak zamanı `sp`'de ikiye böler. Solma ve geçişler doğru tarafta kalır:
 * giriş solması solda, çıkış solması ve sonraki klibe geçiş sağda; aradaki yeni kesme düz kesmedir.
 */
function splitPieces(clip: TimelineClip, sp: number, rightId: string): [TimelineClip, TimelineClip] {
  return [
    { ...clip, id: crypto.randomUUID(), sourceOut: sp, fadeOut: 0, transition: 'none' },
    { ...clip, id: rightId, sourceIn: sp, fadeIn: 0 },
  ];
}

export const useProjectStore = create<ProjectState>((set, get) => {
  const doc = (): Doc => {
    const s = get();
    return { clips: s.clips, texts: s.texts, audios: s.audios, overlays: s.overlays, videoTracks: s.videoTracks, audioTracks: s.audioTracks };
  };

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

  /** Panodaki belgeyi `at` zamanına yerleştirir (tek geri-al adımı). */
  const pasteDoc = (doc: ClipboardDoc, at: number): number => {
    const s = get();
    const n = doc.clips.length + doc.texts.length + doc.audios.length + doc.overlays.length;
    if (n === 0) return 0;
    const sel: SelRef[] = [];
    // Ana iz: playhead'deki klibin ortasına göre önüne/arkasına eklenir (ripple).
    let clips = s.clips;
    if (doc.clips.length) {
      const fresh = doc.clips.map((c) => ({ ...c, id: crypto.randomUUID() }));
      const idx = layoutClips(s.clips).filter((l) => (l.start + l.end) / 2 < at - 1e-6).length;
      clips = [...s.clips];
      clips.splice(idx, 0, ...fresh);
      fresh.forEach((c) => sel.push({ kind: 'clip', id: c.id }));
    }
    // Serbest öğeler: aralarındaki zaman farkı korunur, en erkeni `at`'a gelir.
    const starts = [...doc.texts.map((t) => t.start), ...doc.audios.map((a) => a.start), ...doc.overlays.map((o) => o.start)];
    const shift = starts.length ? at - Math.min(...starts) : 0;
    const texts = [...s.texts];
    for (const t of doc.texts) {
      const x = { ...t, id: crypto.randomUUID(), start: Math.max(0, t.start + shift) };
      texts.push(x);
      sel.push({ kind: 'text', id: x.id });
    }
    const audios = [...s.audios];
    for (const a of doc.audios) {
      const start = Math.max(0, a.start + shift);
      const x = { ...a, id: crypto.randomUUID(), start, track: freeTrack(audios, start, a.duration) };
      audios.push(x);
      sel.push({ kind: 'audio', id: x.id });
    }
    const overlays = [...s.overlays];
    for (const o of doc.overlays) {
      const start = Math.max(0, o.start + shift);
      const x = { ...o, id: crypto.randomUUID(), start, track: freeTrack(overlays, start, o.duration) };
      overlays.push(x);
      sel.push({ kind: 'overlay', id: x.id });
    }
    const primary = sel[sel.length - 1];
    commit(
      {
        clips,
        texts,
        audios,
        overlays: stackOrder(overlays),
        videoTracks: Math.max(s.videoTracks, ...overlays.map((o) => o.track + 1)),
        audioTracks: Math.max(s.audioTracks, ...audios.map((a) => a.track + 1)),
      },
      {
        selection: sel,
        selectedClipId: primary?.kind === 'clip' ? primary.id : null,
        selectedItem: primary && primary.kind !== 'clip' ? (primary as ItemRef) : null,
      },
      doc.clips.length > 0,
    );
    return n;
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
    if (p.motionAmount !== undefined) p.motionAmount = clamp(p.motionAmount, 0, 0.5);
    if (p.transitionDur !== undefined) p.transitionDur = clamp(p.transitionDur, 0.1, 2);
    if (p.temperature !== undefined) p.temperature = clamp(p.temperature, -1, 1);
    if (p.vignette !== undefined) p.vignette = clamp(p.vignette, 0, 1);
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
    aspect: useSettingsStore.getState().defaultAspect,
    fit: 'fill',
    media: [],
    audioAssets: [],
    clips: [],
    texts: [],
    audios: [],
    overlays: [],
    selection: [],
    videoTracks: 1,
    audioTracks: 1,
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
      if (s.selectedClipId === id && !s.selectedItem && s.selection.length <= 1) return;
      set({
        selectedClipId: id,
        selectedItem: null,
        selection: id ? [{ kind: 'clip', id }] : [],
        ...(id ? { inspectorTab: 'edit' as const } : {}),
      });
    },

    splitAtCurrentTime: () => {
      // CapCut gibi: seçili serbest öğeler (katman, ses, metin) playhead altındaysa onları böl.
      {
        const s = get();
        const t = s.currentTime;
        const ids = new Set(liveSelection(s).filter((r) => r.kind !== 'clip').map((r) => r.id));
        const under = (x: { id: string; start: number; duration: number }) => ids.has(x.id) && t > x.start + 0.05 && t < x.start + x.duration - 0.05;
        const hits = [...s.texts, ...s.audios, ...s.overlays].filter(under);
        if (hits.length) {
          const sel: SelRef[] = [];
          const cutText = s.texts.flatMap((x) => {
            if (!under(x)) return [x];
            const r = { ...x, id: crypto.randomUUID(), start: t, duration: x.start + x.duration - t };
            sel.push({ kind: 'text', id: r.id });
            return [{ ...x, duration: t - x.start }, r];
          });
          const cutAudio = s.audios.flatMap((x) => {
            if (!under(x)) return [x];
            const d = t - x.start;
            const r = { ...x, id: crypto.randomUUID(), start: t, sourceIn: x.sourceIn + d, duration: x.duration - d, fadeIn: 0 };
            sel.push({ kind: 'audio', id: r.id });
            return [{ ...x, duration: d, fadeOut: 0 }, r];
          });
          const cutOver = s.overlays.flatMap((x) => {
            if (!under(x)) return [x];
            const d = t - x.start;
            const r = { ...x, id: crypto.randomUUID(), start: t, sourceIn: x.sourceIn + d, duration: x.duration - d };
            sel.push({ kind: 'overlay', id: r.id });
            return [{ ...x, duration: d }, r];
          });
          const primary = sel[sel.length - 1] as ItemRef;
          commit({ texts: cutText, audios: cutAudio, overlays: stackOrder(cutOver) }, { selection: sel, selectedItem: primary, selectedClipId: null }, false);
          return;
        }
      }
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
          next.push(...splitPieces(clip, sp, rightId));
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
      const sel = liveSelection(s);
      if (sel.length <= 1) {
        if (s.selectedItem) s.removeItem(s.selectedItem);
        else if (s.selectedClipId) s.removeClip(s.selectedClipId);
        return;
      }
      const ids = new Set(sel.map((r) => r.id));
      commit(
        {
          clips: s.clips.filter((c) => !ids.has(c.id)),
          texts: s.texts.filter((t) => !ids.has(t.id)),
          audios: s.audios.filter((a) => !ids.has(a.id)),
          overlays: s.overlays.filter((o) => !ids.has(o.id)),
        },
        { selection: [], selectedClipId: null, selectedItem: null },
      );
    },

    toggleSelect: (ref) => {
      const s = get();
      const cur = liveSelection(s);
      const has = cur.some((r) => r.id === ref.id);
      const selection = has ? cur.filter((r) => r.id !== ref.id) : [...cur, ref];
      const primary = has ? selection[selection.length - 1] : ref;
      set({
        selection,
        selectedClipId: primary?.kind === 'clip' ? primary.id : null,
        selectedItem: primary && primary.kind !== 'clip' ? (primary as ItemRef) : null,
        inspectorTab: 'edit',
      });
    },

    setSelection: (refs) => {
      const primary = refs[refs.length - 1];
      set({
        selection: refs,
        selectedClipId: primary?.kind === 'clip' ? primary.id : null,
        selectedItem: primary && primary.kind !== 'clip' ? (primary as ItemRef) : null,
      });
    },

    selectAll: () => {
      const s = get();
      get().setSelection([
        ...s.clips.map((c) => ({ kind: 'clip' as const, id: c.id })),
        ...s.overlays.map((o) => ({ kind: 'overlay' as const, id: o.id })),
        ...s.texts.map((t) => ({ kind: 'text' as const, id: t.id })),
        ...s.audios.map((a) => ({ kind: 'audio' as const, id: a.id })),
      ]);
    },

    copySelection: () => {
      const s = get();
      const ids = new Set(liveSelection(s).map((r) => r.id));
      if (ids.size === 0) return 0;
      clipboard = {
        clips: s.clips.filter((c) => ids.has(c.id)),
        texts: s.texts.filter((t) => ids.has(t.id)),
        audios: s.audios.filter((a) => ids.has(a.id)),
        overlays: s.overlays.filter((o) => ids.has(o.id)),
      };
      return ids.size;
    },

    cutSelection: () => {
      const n = get().copySelection();
      if (n > 0) get().removeSelection();
      return n;
    },

    paste: () => {
      if (!clipboard) return 0;
      return pasteDoc(clipboard, get().currentTime);
    },

    duplicateSelection: () => {
      const s = get();
      const ids = new Set(liveSelection(s).map((r) => r.id));
      if (ids.size === 0) return 0;
      const doc: ClipboardDoc = {
        clips: s.clips.filter((c) => ids.has(c.id)),
        texts: s.texts.filter((t) => ids.has(t.id)),
        audios: s.audios.filter((a) => ids.has(a.id)),
        overlays: s.overlays.filter((o) => ids.has(o.id)),
      };
      // Kopyalar orijinallerin hemen arkasına gelir.
      const layout = layoutClips(s.clips);
      const ends = [
        ...layout.filter((l) => ids.has(l.clip.id)).map((l) => l.end),
        ...doc.texts.map((t) => t.start + t.duration),
        ...doc.audios.map((a) => a.start + a.duration),
        ...doc.overlays.map((o) => o.start + o.duration),
      ];
      return pasteDoc(doc, Math.max(0, ...ends));
    },

    detachAudio: (clipId) => {
      const s = get();
      const item = layoutClips(s.clips).find((l) => l.clip.id === clipId);
      if (!item) return 'Klip bulunamadı';
      const c = item.clip;
      if (!c.hasAudio) return 'Bu klipte ses yok';
      if (c.volume === 0) return 'Klibin sesi zaten kapalı (ayrılmış olabilir)';
      if (Math.abs(c.speed - 1) > 1e-3) return 'Hızı değiştirilmiş klibin sesi ayrılamaz; önce hızı 1× yap';
      const dur = c.sourceOut - c.sourceIn;
      const track = freeTrack(s.audios, item.start, dur);
      const a: AudioItem = {
        ...AUDIO_DEFAULTS,
        id: crypto.randomUUID(),
        name: `${c.name} (ses)`,
        kind: 'voice',
        filePath: c.filePath,
        start: item.start,
        sourceIn: c.sourceIn,
        duration: dur,
        mediaDuration: c.mediaDuration,
        volume: c.volume,
        duck: false,
        track,
        fadeIn: c.fadeIn,
        fadeOut: c.fadeOut,
      };
      commit(
        { clips: s.clips.map((x) => (x.id === clipId ? { ...x, volume: 0 } : x)), audios: [...s.audios, a], audioTracks: Math.max(s.audioTracks, track + 1) },
        { selectedItem: { kind: 'audio', id: a.id }, selectedClipId: null, selection: [{ kind: 'audio', id: a.id }] },
        false,
      );
      return null;
    },

    clipToOverlay: (clipId, track, start) => {
      const s = get();
      const c = s.clips.find((x) => x.id === clipId);
      if (!c) return 'Klip bulunamadı';
      if (Math.abs(c.speed - 1) > 1e-3) return 'Hızı değiştirilmiş klip katmana taşınamaz; önce hızı 1× yap';
      const m = s.media.find((x) => x.id === c.mediaId);
      const o: OverlayClip = {
        id: crypto.randomUUID(),
        mediaId: c.mediaId,
        name: c.name,
        filePath: c.filePath,
        start: Math.max(0, start),
        sourceIn: c.sourceIn,
        duration: c.sourceOut - c.sourceIn,
        mediaDuration: c.mediaDuration,
        aspect: m && m.width > 0 && m.height > 0 ? m.width / m.height : 16 / 9,
        hasAudio: c.hasAudio,
        // CapCut gibi: üst ize çıkan klip tam kadraj kalır, kullanıcı küçültür.
        x: 0.5,
        y: 0.5,
        scale: 1,
        opacity: 1,
        volume: c.hasAudio ? c.volume : 0,
        track: Math.max(0, track),
      };
      commit(
        { clips: s.clips.filter((x) => x.id !== clipId), overlays: stackOrder([...s.overlays, o]), videoTracks: Math.max(s.videoTracks, o.track + 1) },
        { selectedClipId: null, selectedItem: { kind: 'overlay', id: o.id }, selection: [{ kind: 'overlay', id: o.id }] },
      );
      return null;
    },

    overlayToMain: (overlayId, at) => {
      const s = get();
      const o = s.overlays.find((x) => x.id === overlayId);
      if (!o) return;
      const m = s.media.find((x) => x.id === o.mediaId);
      const clip = normalizeClip({
        id: crypto.randomUUID(),
        mediaId: o.mediaId,
        name: o.name,
        filePath: o.filePath,
        sourceIn: o.sourceIn,
        sourceOut: o.sourceIn + o.duration,
        mediaDuration: o.mediaDuration,
        fps: m?.fps ?? s.projectFps(),
        hasAudio: o.hasAudio,
        volume: o.hasAudio ? o.volume : 1,
      });
      const layout = layoutClips(s.clips);
      const idx = layout.filter((l) => (l.start + l.end) / 2 < at).length;
      const clips = [...s.clips];
      clips.splice(idx, 0, clip);
      commit(
        { clips, overlays: s.overlays.filter((x) => x.id !== overlayId) },
        { selectedClipId: clip.id, selectedItem: null, selection: [{ kind: 'clip', id: clip.id }] },
      );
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
      const changed =
        snap.clips !== s.clips || snap.texts !== s.texts || snap.audios !== s.audios || snap.overlays !== s.overlays;
      set({ editSnapshot: null, ...(changed ? { past: [...s.past, snap].slice(-HISTORY_LIMIT), future: [] } : {}) });
    },

    /* -------------------------- Metin & ses katmanları -------------------------- */

    selectItem: (ref) =>
      set({ selectedItem: ref, selection: ref ? [ref] : [], ...(ref ? { selectedClipId: null, inspectorTab: 'edit' as const } : {}) }),

    addTexts: (items) => {
      if (items.length === 0) return;
      const s = get();
      const texts = [...s.texts, ...items.map((t) => ({ ...t, id: crypto.randomUUID() }))];
      commit({ texts }, {}, false);
    },

    splitAtTimes: (times) => {
      const s = get();
      const minGap = Math.max(1 / s.projectFps(), 0.05);
      const sorted = [...new Set(times.map((t) => Math.round(t * 1000) / 1000))].sort((a, b) => a - b);
      let cuts = 0;
      const next: TimelineClip[] = [];
      for (const item of layoutClips(s.clips)) {
        let rest = item.clip;
        let restStart = item.start;
        for (const t of sorted) {
          if (t <= restStart + minGap || t >= item.end - minGap) continue;
          const sp = rest.sourceIn + (t - restStart) * rest.speed;
          const [left, right] = splitPieces(rest, sp, crypto.randomUUID());
          next.push(left);
          rest = right;
          restStart = t;
          cuts++;
        }
        next.push(rest);
      }
      if (cuts > 0) commit({ clips: next }, {}, !s.isPlaying);
      return cuts;
    },

    removeSilences: (clipId, silences, pad = 0.08) => {
      const s = get();
      const clip = s.clips.find((c) => c.id === clipId);
      if (!clip) return 0;
      // Kaynak aralığına düşen boşluklar, iki yanından `pad` kadar konuşma payı bırakılarak.
      const gaps = silences
        .map((g) => ({ start: Math.max(clip.sourceIn, g.start + pad), end: Math.min(clip.sourceOut, g.end - pad) }))
        .filter((g) => g.end - g.start >= 0.1)
        .sort((a, b) => a.start - b.start);
      if (gaps.length === 0) return 0;
      const pieces: TimelineClip[] = [];
      let cursor = clip.sourceIn;
      gaps.forEach((g) => {
        if (g.start - cursor >= MIN_CLIP_DURATION) {
          pieces.push({ ...clip, id: crypto.randomUUID(), sourceIn: cursor, sourceOut: g.start, fadeIn: 0, fadeOut: 0, transition: 'none' });
        }
        cursor = Math.max(cursor, g.end);
      });
      if (clip.sourceOut - cursor >= MIN_CLIP_DURATION) {
        pieces.push({ ...clip, id: crypto.randomUUID(), sourceIn: cursor, sourceOut: clip.sourceOut, fadeIn: 0, fadeOut: 0 });
      }
      if (pieces.length === 0) return 0;
      // İlk/son parça orijinal solmaları ve sonraki klibe geçişi korur.
      pieces[0] = { ...pieces[0], fadeIn: clip.fadeIn };
      const last = pieces.length - 1;
      pieces[last] = { ...pieces[last], fadeOut: clip.fadeOut, transition: clip.transition };
      const clips = s.clips.flatMap((c) => (c.id === clipId ? pieces : [c]));
      commit({ clips }, { selectedClipId: pieces[0].id, selectedItem: null });
      return gaps.length;
    },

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
      const start = Math.max(0, item.start ?? s.currentTime);
      const track = item.track ?? freeTrack(s.audios, start, item.duration);
      const a: AudioItem = {
        ...AUDIO_DEFAULTS,
        ...item,
        id: crypto.randomUUID(),
        start,
        sourceIn: 0,
        duck: item.duck ?? (item.kind === 'music' && useSettingsStore.getState().duckMusic),
        track,
      };
      commit(
        { audios: [...s.audios, a], audioTracks: Math.max(s.audioTracks, track + 1) },
        { selectedItem: { kind: 'audio', id: a.id }, selectedClipId: null, inspectorTab: 'edit' },
        false,
      );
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
        n.track = Math.max(0, Math.round(n.track));
        n.fadeIn = clamp(n.fadeIn, 0, n.duration);
        n.fadeOut = clamp(n.fadeOut, 0, n.duration);
        n.pan = clamp(n.pan, -1, 1);
        n.eqLow = clamp(n.eqLow, -12, 12);
        n.eqMid = clamp(n.eqMid, -12, 12);
        n.eqHigh = clamp(n.eqHigh, -12, 12);
        n.denoise = clamp(n.denoise, 0, 1);
        n.pitch = clamp(Math.round(n.pitch), -12, 12);
        return n;
      });
      const audioTracks = Math.max(s.audioTracks, ...audios.map((a) => a.track + 1));
      if (live) set({ audios, audioTracks });
      else commit({ audios, audioTracks }, {}, false);
    },

    addAudios: (items) => {
      if (items.length === 0) return 0;
      const s = get();
      const audios = [...s.audios];
      for (const it of items) {
        const track = freeTrack(audios, it.start, it.duration);
        audios.push({ ...AUDIO_DEFAULTS, ...it, id: crypto.randomUUID(), sourceIn: 0, duck: false, track });
      }
      commit({ audios, audioTracks: Math.max(s.audioTracks, ...audios.map((a) => a.track + 1)) }, {}, false);
      return items.length;
    },

    punchIn: (start, end) => {
      const s = get();
      const minGap = 0.1;
      // Bölgeyi kesip ortadaki parçaya yavaş bir yakınlaşma ver (tek geri-al adımı).
      const next: TimelineClip[] = [];
      let targetId: string | null = null;
      for (const item of layoutClips(s.clips)) {
        if (item.end <= start + minGap || item.start >= end - minGap) {
          next.push(item.clip);
          continue;
        }
        let rest = item.clip;
        let restStart = item.start;
        if (start > item.start + minGap) {
          const [l, r] = splitPieces(rest, rest.sourceIn + (start - restStart) * rest.speed, crypto.randomUUID());
          next.push(l);
          rest = r;
          restStart = start;
        }
        if (end < item.end - minGap) {
          const [l, r] = splitPieces(rest, rest.sourceIn + (end - restStart) * rest.speed, crypto.randomUUID());
          const zoomed = { ...l, motion: 'zoomIn' as const, motionAmount: 0.12 };
          next.push(zoomed, r);
          targetId ??= zoomed.id;
        } else {
          const zoomed = { ...rest, motion: 'zoomIn' as const, motionAmount: 0.12 };
          next.push(zoomed);
          targetId ??= zoomed.id;
        }
      }
      if (targetId) commit({ clips: next }, { selectedClipId: targetId, selectedItem: null }, !s.isPlaying);
    },

    removeItem: (ref) => {
      const s = get();
      const extra = { selectedItem: s.selectedItem?.id === ref.id ? null : s.selectedItem };
      if (ref.kind === 'text') commit({ texts: s.texts.filter((t) => t.id !== ref.id) }, extra, false);
      else if (ref.kind === 'overlay') commit({ overlays: s.overlays.filter((o) => o.id !== ref.id) }, extra, false);
      else commit({ audios: s.audios.filter((a) => a.id !== ref.id) }, extra, false);
    },

    addOverlay: (mediaId, at, track) => {
      const s = get();
      const m = s.media.find((x) => x.id === mediaId);
      if (!m || m.duration <= 0) return;
      let sIn = m.markIn ?? 0;
      let sOut = m.markOut ?? m.duration;
      if (sOut - sIn < MIN_CLIP_DURATION) {
        sIn = 0;
        sOut = m.duration;
      }
      const total = totalDuration(s.clips);
      let start = Math.max(0, at ?? s.currentTime);
      if (total > 0 && start >= total - 0.05) start = Math.max(0, total - Math.min(sOut - sIn, total));
      const o: OverlayClip = {
        id: crypto.randomUUID(),
        mediaId: m.id,
        name: m.name,
        filePath: m.filePath,
        start,
        sourceIn: sIn,
        duration: sOut - sIn,
        mediaDuration: m.duration,
        aspect: m.width > 0 && m.height > 0 ? m.width / m.height : 16 / 9,
        hasAudio: m.hasAudio,
        x: 0.5,
        y: 0.5,
        scale: 0.6,
        opacity: 1,
        volume: m.hasAudio ? 1 : 0,
        track: 0,
      };
      o.track = track ?? freeTrack(s.overlays, start, o.duration);
      commit({ overlays: stackOrder([...s.overlays, o]), videoTracks: Math.max(s.videoTracks, o.track + 1) }, { selectedItem: { kind: 'overlay', id: o.id }, selectedClipId: null, inspectorTab: 'edit' }, false);
    },

    updateOverlay: (id, patch, live = false) => {
      const s = get();
      const overlays = s.overlays.map((o) => {
        if (o.id !== id) return o;
        const n = { ...o, ...patch };
        n.start = Math.max(0, n.start);
        n.sourceIn = clamp(n.sourceIn, 0, Math.max(0, n.mediaDuration - MIN_CLIP_DURATION));
        n.duration = clamp(n.duration, MIN_CLIP_DURATION, n.mediaDuration - n.sourceIn);
        n.x = clamp(n.x, -0.5, 1.5);
        n.y = clamp(n.y, -0.5, 1.5);
        n.scale = clamp(n.scale, 0.08, 1.5);
        n.opacity = clamp(n.opacity, 0, 1);
        n.volume = clamp(n.volume, 0, 1);
        n.track = Math.max(0, Math.round(n.track));
        return n;
      });
      const sorted = stackOrder(overlays);
      const videoTracks = Math.max(s.videoTracks, ...sorted.map((o) => o.track + 1));
      if (live) set({ overlays: sorted, videoTracks });
      else commit({ overlays: sorted, videoTracks }, {}, false);
    },

    addTrack: (kind) => {
      const s = get();
      if (kind === 'video') commit({ videoTracks: Math.min(MAX_TRACKS, s.videoTracks + 1) }, {}, false);
      else commit({ audioTracks: Math.min(MAX_TRACKS, s.audioTracks + 1) }, {}, false);
    },

    removeTrack: (kind, track) => {
      const s = get();
      const shift = <T extends { track: number }>(items: T[]) =>
        items.filter((x) => x.track !== track).map((x) => (x.track > track ? { ...x, track: x.track - 1 } : x));
      const extra = { selectedItem: null };
      if (kind === 'video') {
        const overlays = shift(s.overlays);
        commit({ overlays, videoTracks: Math.max(1, s.videoTracks - 1, ...overlays.map((o) => o.track + 1)) }, extra, false);
      } else {
        const audios = shift(s.audios);
        commit({ audios, audioTracks: Math.max(1, s.audioTracks - 1, ...audios.map((a) => a.track + 1)) }, extra, false);
      }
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
        audios: (d.audios ?? []).map((a) => ({ ...AUDIO_DEFAULTS, ...a, duck: a.duck ?? a.kind === 'music', track: a.track ?? 0 })),
        overlays: stackOrder((d.overlays ?? []).map((o) => ({ ...o, track: o.track ?? 0 }))),
        videoTracks: Math.max(1, d.videoTracks ?? 1, ...(d.overlays ?? []).map((o) => (o.track ?? 0) + 1)),
        audioTracks: Math.max(1, d.audioTracks ?? 1, ...(d.audios ?? []).map((a) => (a.track ?? 0) + 1)),
        past: [],
        future: [],
        currentTime: 0,
        seekToken: s.seekToken + 1,
        sourceMediaId: d.media?.[0]?.id ?? null,
      });
    },
  };
});
