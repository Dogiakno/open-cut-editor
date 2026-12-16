import { useProjectStore } from '../store/useProjectStore';
import { useUiStore } from '../store/useUiStore';
import { useSettingsStore, type ShortcutPreset } from '../store/useSettingsStore';
import { sourceController } from './sourceController';
import { importMedia } from './importMedia';
import { layoutClips, toSource, totalDuration } from '../utils/time';
import { toast } from '../store/useToastStore';

/**
 * Uygulamanın tüm komutları — klavye kısayolları, Mac menü çubuğu ve Ayarlar > Kısayollar
 * hepsi bu listeyi kullanır. Tuşlar "Mod+Shift+B" biçimindedir (Mod = ⌘ / Ctrl).
 */
export interface Command {
  id: string;
  label: string;
  group: 'Dosya' | 'Düzen' | 'Oynatma' | 'Kurgu' | 'Görünüm' | 'İzleme';
  run: () => void;
}

const st = useProjectStore.getState;
const ui = useUiStore.getState;
/** Kaynak monitörü etkinse oynatma komutları ona gider. */
const src = () => (st().activePanel === 'source' && !st().reviewMode ? sourceController.current : null);

function trimToPlayhead(edge: 'start' | 'end') {
  const s = st();
  const t = s.currentTime;
  const item = layoutClips(s.clips).find((l) => t > l.start + 0.01 && t < l.end - 0.01);
  if (!item) return;
  s.beginEdit(false);
  s.trimClip(item.clip.id, edge, toSource(item, t));
  s.endEdit();
  s.seek(edge === 'start' ? item.start : t);
}

function notify(n: number, what: string) {
  if (n > 0) toast.info(`${n} öğe ${what}`);
}

function detachSelected() {
  const s = st();
  const ids = s.selection.filter((r) => r.kind === 'clip').map((r) => r.id);
  if (ids.length === 0 && s.selectedClipId) ids.push(s.selectedClipId);
  if (ids.length === 0) return toast.info('Önce ana izde bir klip seç');
  let ok = 0;
  let err: string | null = null;
  for (const id of ids) {
    const e = st().detachAudio(id);
    if (e) err = e;
    else ok++;
  }
  if (ok) toast.success(ok > 1 ? `${ok} klibin sesi ayrıldı` : 'Ses ayrıldı', 'Ses artık kendi izinde: kesip taşıyabilirsin');
  else if (err) toast.info('Ses ayrılamadı', err);
}

function clipToLayer() {
  const s = st();
  const id = s.selectedClipId;
  if (!id) return toast.info('Önce ana izde bir klip seç');
  const item = layoutClips(s.clips).find((l) => l.clip.id === id);
  if (!item) return;
  const err = s.clipToOverlay(id, s.videoTracks, item.start);
  if (err) toast.info('Taşınamadı', err);
}

function zoomToFit() {
  const s = st();
  const total = totalDuration(s.clips);
  const w = document.querySelector('.timeline-scroll')?.clientWidth ?? 800;
  if (total > 0) s.setZoom((w - 40) / total);
}

export const COMMANDS: Command[] = [
  // Dosya
  { id: 'import', label: 'Medya içe aktar…', group: 'Dosya', run: () => void importMedia() },
  { id: 'export', label: 'Dışa aktar…', group: 'Dosya', run: () => st().clips.length > 0 && ui().setExportOpen(true) },
  { id: 'settings', label: 'Ayarlar…', group: 'Dosya', run: () => ui().setSettingsOpen(true) },
  // Düzen
  { id: 'undo', label: 'Geri al', group: 'Düzen', run: () => st().undo() },
  { id: 'redo', label: 'İleri al', group: 'Düzen', run: () => st().redo() },
  { id: 'split', label: 'Playhead konumunda kes', group: 'Kurgu', run: () => st().splitAtCurrentTime() },
  { id: 'copy', label: 'Seçileni kopyala', group: 'Düzen', run: () => notify(st().copySelection(), 'kopyalandı') },
  { id: 'cut', label: 'Seçileni kes (panoya)', group: 'Düzen', run: () => notify(st().cutSelection(), 'panoya kesildi') },
  { id: 'paste', label: 'Playhead\'e yapıştır', group: 'Düzen', run: () => notify(st().paste(), 'yapıştırıldı') },
  { id: 'duplicate', label: 'Çoğalt', group: 'Düzen', run: () => notify(st().duplicateSelection(), 'çoğaltıldı') },
  { id: 'selectAll', label: 'Tümünü seç', group: 'Düzen', run: () => st().selectAll() },
  { id: 'detachAudio', label: 'Videodan sesi ayır', group: 'Kurgu', run: detachSelected },
  { id: 'toLayer', label: 'Klibi üst ize (katmana) taşı', group: 'Kurgu', run: clipToLayer },
  { id: 'delete', label: 'Seçili öğeyi sil (ripple)', group: 'Kurgu', run: () => st().removeSelection() },
  { id: 'trimStart', label: 'Klibin başını playhead\'e kırp', group: 'Kurgu', run: () => trimToPlayhead('start') },
  { id: 'trimEnd', label: 'Klibin sonunu playhead\'e kırp', group: 'Kurgu', run: () => trimToPlayhead('end') },
  { id: 'markIn', label: 'In işaretle', group: 'Kurgu', run: () => (src() ? src()!.markIn() : st().markIn()) },
  { id: 'markOut', label: 'Out işaretle', group: 'Kurgu', run: () => (src() ? src()!.markOut() : st().markOut()) },
  { id: 'clearInOut', label: 'In / Out temizle', group: 'Kurgu', run: () => (src() ? src()!.clearMarks() : st().clearInOut()) },
  { id: 'insertSource', label: 'Kaynak klibi playhead\'e ekle', group: 'Kurgu', run: () => src()?.insertAtPlayhead() },
  { id: 'appendSource', label: 'Kaynak klibi sona ekle', group: 'Kurgu', run: () => src()?.appendToEnd() },
  {
    id: 'speed',
    label: 'Hız / süre…',
    group: 'Kurgu',
    run: () => {
      if (!st().selectedClipId) return;
      st().setInspectorTab('edit');
      window.setTimeout(() => document.getElementById('speed-input')?.focus(), 30);
    },
  },
  { id: 'addVideoTrack', label: 'Video izi ekle', group: 'Kurgu', run: () => st().addTrack('video') },
  { id: 'addAudioTrack', label: 'Ses izi ekle', group: 'Kurgu', run: () => st().addTrack('audio') },
  // Oynatma
  { id: 'playPause', label: 'Oynat / durdur', group: 'Oynatma', run: () => (src() ? src()!.togglePlay() : st().togglePlay()) },
  { id: 'playInOut', label: 'In → Out aralığını oynat', group: 'Oynatma', run: () => (src() ? src()!.playInOut() : st().playInOut()) },
  { id: 'shuttleBack', label: 'Geri oynat (J)', group: 'Oynatma', run: () => (src() ? src()!.shuttle('J') : st().shuttle('J')) },
  { id: 'shuttleStop', label: 'Durdur (K)', group: 'Oynatma', run: () => (src() ? src()!.shuttle('K') : st().shuttle('K')) },
  { id: 'shuttleFwd', label: 'İleri oynat (L)', group: 'Oynatma', run: () => (src() ? src()!.shuttle('L') : st().shuttle('L')) },
  { id: 'frameBack', label: '1 kare geri', group: 'Oynatma', run: () => (src() ? src()!.step(-1) : st().stepFrames(-1)) },
  { id: 'frameFwd', label: '1 kare ileri', group: 'Oynatma', run: () => (src() ? src()!.step(1) : st().stepFrames(1)) },
  { id: 'frameBack10', label: '10 kare geri', group: 'Oynatma', run: () => (src() ? src()!.step(-10) : st().stepFrames(-10)) },
  { id: 'frameFwd10', label: '10 kare ileri', group: 'Oynatma', run: () => (src() ? src()!.step(10) : st().stepFrames(10)) },
  { id: 'prevEdit', label: 'Önceki kesme noktası', group: 'Oynatma', run: () => st().goToEdit(-1) },
  { id: 'nextEdit', label: 'Sonraki kesme noktası', group: 'Oynatma', run: () => st().goToEdit(1) },
  { id: 'goStart', label: 'Başa git', group: 'Oynatma', run: () => (st().setIsPlaying(false), st().seek(0)) },
  { id: 'goEnd', label: 'Sona git', group: 'Oynatma', run: () => (st().setIsPlaying(false), st().seek(Number.MAX_SAFE_INTEGER)) },
  { id: 'loop', label: 'Döngü aç / kapat', group: 'Oynatma', run: () => st().toggleLoop() },
  { id: 'mute', label: 'Sesi kapat / aç', group: 'Oynatma', run: () => st().toggleAudioMuted() },
  // İzleme
  { id: 'playClip', label: 'Seçili klibi izle', group: 'İzleme', run: () => st().playClip() },
  { id: 'playAround', label: 'Klibi çevresiyle izle', group: 'İzleme', run: () => st().playClip({ around: true }) },
  { id: 'bypassSpeed', label: 'Hız efektini aç / kapat (A/B)', group: 'İzleme', run: () => st().toggleBypassSpeed() },
  { id: 'review', label: 'İzleme modu', group: 'İzleme', run: () => st().setReviewMode(!st().reviewMode) },
  // Görünüm
  { id: 'zoomIn', label: 'Timeline yakınlaştır', group: 'Görünüm', run: () => st().setZoom(st().zoom * 1.25) },
  { id: 'zoomOut', label: 'Timeline uzaklaştır', group: 'Görünüm', run: () => st().setZoom(st().zoom / 1.25) },
  { id: 'zoomFit', label: 'Timeline\'ı sığdır', group: 'Görünüm', run: zoomToFit },
  { id: 'safeZones', label: 'Güvenli alan rehberi', group: 'Görünüm', run: () => ui().toggleSafeZones() },
  { id: 'help', label: 'Klavye kısayolları', group: 'Görünüm', run: () => ui().setHelpOpen(!ui().helpOpen) },
];

export const commandById = new Map(COMMANDS.map((c) => [c.id, c]));

/* ------------------------------- Şablonlar ------------------------------- */

type Bindings = Record<string, string[]>;

/** Open Cut'ın kendi düzeni (Premiere/FCP karışımı, önceki sürümlerle aynı). */
const OPENCUT: Bindings = {
  import: ['Mod+I'],
  export: ['Mod+E'],
  settings: ['Mod+,'],
  undo: ['Mod+Z'],
  redo: ['Mod+Shift+Z', 'Mod+Y'],
  split: ['B', 'Mod+B'],
  delete: ['Backspace', 'Delete'],
  copy: ['Mod+C'],
  cut: ['Mod+X'],
  paste: ['Mod+V'],
  duplicate: ['Mod+D'],
  selectAll: ['Mod+A'],
  detachAudio: ['Mod+Shift+D'],
  toLayer: ['Mod+Shift+L'],
  trimStart: ['Q'],
  trimEnd: ['W'],
  markIn: ['I'],
  markOut: ['O'],
  clearInOut: ['Alt+X'],
  insertSource: [','],
  appendSource: ['.'],
  speed: ['Mod+R'],
  playPause: ['Space'],
  playInOut: ['Shift+Space'],
  shuttleBack: ['J'],
  shuttleStop: ['K'],
  shuttleFwd: ['L'],
  frameBack: ['ArrowLeft'],
  frameFwd: ['ArrowRight'],
  frameBack10: ['Shift+ArrowLeft'],
  frameFwd10: ['Shift+ArrowRight'],
  prevEdit: ['ArrowUp'],
  nextEdit: ['ArrowDown'],
  goStart: ['Home'],
  goEnd: ['End'],
  loop: ['Mod+L'],
  playClip: ['/'],
  playAround: ['Shift+K'],
  bypassSpeed: ['\\'],
  review: ['Mod+F'],
  zoomIn: ['Mod+='],
  zoomOut: ['Mod+-'],
  zoomFit: ['Shift+Z'],
  safeZones: ['Shift+S'],
  help: ['Shift+?', 'F1'],
};

/** Yaygın kullanılan varsayılan kısayollara göre; uygulamada karşılığı olan komutlar eşlendi. */
export const PRESETS: Record<ShortcutPreset, { name: string; hint: string; bindings: Bindings }> = {
  opencut: { name: 'Open Cut', hint: 'Varsayılan düzen', bindings: OPENCUT },
  premiere: {
    name: 'Adobe Premiere Pro',
    hint: '⌘K kes, Q/W ripple kırp, ⇧⌫ ripple sil, \\ sığdır',
    bindings: {
      ...OPENCUT,
      export: ['Mod+M'],
      split: ['Mod+K'],
      delete: ['Shift+Backspace', 'Backspace', 'Delete'],
      zoomIn: ['='],
      zoomOut: ['-'],
      zoomFit: ['\\'],
      bypassSpeed: ['Mod+\\'],
      playClip: ['/'],
      clearInOut: ['Mod+Shift+X'],
      loop: ['Mod+L'],
    },
  },
  finalcut: {
    name: 'Final Cut Pro',
    hint: '⌘B kes, ⌥[ / ⌥] kırp, ⇧Z sığdır, ; / \' kesme noktaları',
    bindings: {
      ...OPENCUT,
      export: ['Mod+E'],
      split: ['Mod+B'],
      trimStart: ['Alt+['],
      trimEnd: ['Alt+]'],
      clearInOut: ['Alt+X'],
      prevEdit: [';', 'ArrowUp'],
      nextEdit: ["'", 'ArrowDown'],
      zoomIn: ['Mod+='],
      zoomOut: ['Mod+-'],
      zoomFit: ['Shift+Z'],
      speed: ['Mod+R'],
      loop: ['Mod+L'],
      playInOut: ['/', 'Shift+Space'],
      playClip: ['Shift+/'],
    },
  },
  resolve: {
    name: 'DaVinci Resolve',
    hint: '⌘B kes, ⇧[ / ⇧] kırp, ⇧Z sığdır, ⇧⌫ ripple sil',
    bindings: {
      ...OPENCUT,
      split: ['Mod+B', 'Mod+\\'],
      delete: ['Shift+Backspace', 'Backspace', 'Delete'],
      trimStart: ['Shift+['],
      trimEnd: ['Shift+]'],
      zoomIn: ['Mod+='],
      zoomOut: ['Mod+-'],
      zoomFit: ['Shift+Z'],
      frameBack10: ['Shift+ArrowLeft'],
      frameFwd10: ['Shift+ArrowRight'],
      bypassSpeed: ['D'],
      playClip: ['/'],
    },
  },
  capcut: {
    name: 'CapCut',
    hint: '⌘B kes, Q/W baş/son sil, ⌘= / ⌘- yakınlaştır',
    bindings: {
      ...OPENCUT,
      split: ['Mod+B'],
      trimStart: ['Q'],
      trimEnd: ['W'],
      zoomIn: ['Mod+='],
      zoomOut: ['Mod+-'],
      zoomFit: ['Shift+Z'],
    },
  },
};

/** Geçerli tuş eşlemesi: şablon + kullanıcı değişiklikleri. */
export function currentBindings(): Bindings {
  const s = useSettingsStore.getState();
  return { ...PRESETS[s.shortcutPreset].bindings, ...s.customBindings };
}

/* --------------------------- Tuş biçimi yardımcıları --------------------------- */

const NAMED = new Set([
  'Space', 'Enter', 'Escape', 'Tab', 'Backspace', 'Delete', 'Home', 'End', 'PageUp', 'PageDown',
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
]);

/** Klavye olayını "Mod+Shift+B" biçimine çevirir; yalnız değiştirici tuşsa null. */
export function comboFromEvent(e: KeyboardEvent): string | null {
  if (['Meta', 'Control', 'Shift', 'Alt'].includes(e.key)) return null;
  let key: string;
  if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
  else if (NAMED.has(e.code)) key = e.code;
  else if (/^F\d{1,2}$/.test(e.key)) key = e.key;
  else if (e.code === 'Equal' || e.key === '+' || e.key === '=') key = '=';
  else if (e.code === 'Minus' || e.key === '-') key = '-';
  else if (e.code === 'BracketLeft') key = '[';
  else if (e.code === 'BracketRight') key = ']';
  else key = e.key.length === 1 ? e.key : e.code;
  // Sembol karakteri zaten Shift'i içeriyorsa (ör. "?") yine de Shift yazılır: tutarlı eşleşme için.
  const parts: string[] = [];
  if (e.metaKey || e.ctrlKey) parts.push('Mod');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(key);
  return parts.join('+');
}

const GLYPH: Record<string, string> = {
  Mod: '⌘', Alt: '⌥', Shift: '⇧', Space: 'Space', Backspace: '⌫', Delete: '⌦', Enter: '↩', Escape: 'Esc',
  ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Home: 'Home', End: 'End', Tab: '⇥',
};

/** "Mod+Shift+B" → "⌘⇧B" */
export function prettyCombo(combo: string): string {
  return combo
    .split('+')
    .map((p, i, a) => (i === a.length - 1 && p === '' ? '+' : GLYPH[p] ?? p))
    .join('');
}

/** Metin kutularında da çalışması gereken yerel düzen kısayolları (menüde yerel öğelere bırakılır). */
const NATIVE_EDIT = new Set(['Mod+C', 'Mod+X', 'Mod+V', 'Mod+A']);

/** Tauri menü hızlandırıcısı (yalnız ⌘ içeren tuşlar: düz tuşlar metin alanlarında yazmayı engellerdi). */
export function menuAccelerator(id: string): string | undefined {
  const combo = currentBindings()[id]?.find((c) => c.startsWith('Mod+') && !NATIVE_EDIT.has(c));
  if (!combo) return undefined;
  return combo
    .replace('Mod', 'CmdOrCtrl')
    .replace(/\+=$/, '+Plus')
    .replace(/\+-$/, '+Minus');
}

let last = { id: '', at: 0, from: '' };
/**
 * Komutu çalıştırır. Menü hızlandırıcısı ve klavye kancası aynı tuşa birlikte tepki verirse
 * (farklı kaynaktan, çok kısa arayla) ikinci çağrı yok sayılır; basılı tutulan tuş tekrarı etkilenmez.
 */
export function runCommand(id: string, from: 'key' | 'menu' | 'ui' = 'ui') {
  const now = performance.now();
  if (last.id === id && last.from !== from && now - last.at < 150) return;
  last = { id, at: now, from };
  commandById.get(id)?.run();
}
