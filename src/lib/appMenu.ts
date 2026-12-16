import { Menu } from '@tauri-apps/api/menu';
import { openUrl } from '@tauri-apps/plugin-opener';
import { commandById, menuAccelerator, runCommand } from './commands';
import { useSettingsStore } from '../store/useSettingsStore';

const isTyping = () => {
  const el = document.activeElement as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
};

/** Menüden komut: metin alanındayken Geri al/İleri al metne uygulanır. */
function act(id: string) {
  if ((id === 'undo' || id === 'redo') && isTyping()) {
    document.execCommand(id);
    return;
  }
  runCommand(id, 'menu');
}

const item = (id: string, text?: string) => ({
  id,
  text: text ?? commandById.get(id)?.label ?? id,
  accelerator: menuAccelerator(id),
  action: () => act(id),
});
const sep = { item: 'Separator' as const };

/** Mac menü çubuğu (Open Cut · Dosya · Düzen · Klip · Oynatma · Görünüm · Pencere · Yardım). */
async function build() {
  const menu = await Menu.new({
    items: [
      {
        text: 'Open Cut',
        items: [
          { item: { About: { name: 'Open Cut', comments: 'Hızlı, sade video düzenleyici' } } },
          sep,
          item('settings', 'Ayarlar…'),
          sep,
          { item: 'Services' },
          sep,
          { item: 'Hide', text: 'Open Cut’ı gizle' },
          { item: 'HideOthers', text: 'Diğerlerini gizle' },
          { item: 'ShowAll', text: 'Tümünü göster' },
          sep,
          { item: 'Quit', text: 'Open Cut’tan çık' },
        ],
      },
      {
        text: 'Dosya',
        items: [item('import'), item('export'), sep, { item: 'CloseWindow', text: 'Pencereyi kapat' }],
      },
      {
        text: 'Düzen',
        items: [
          item('undo'),
          item('redo'),
          sep,
          { item: 'Cut', text: 'Kes' },
          { item: 'Copy', text: 'Kopyala' },
          { item: 'Paste', text: 'Yapıştır' },
          { item: 'SelectAll', text: 'Tümünü seç' },
          sep,
          item('duplicate'),
        ],
      },
      {
        text: 'Klip',
        items: [
          item('split'),
          item('delete'),
          item('detachAudio'),
          item('toLayer'),
          item('trimStart'),
          item('trimEnd'),
          sep,
          item('markIn'),
          item('markOut'),
          item('clearInOut'),
          sep,
          item('speed'),
          sep,
          item('addVideoTrack'),
          item('addAudioTrack'),
        ],
      },
      {
        text: 'Oynatma',
        items: [
          item('playPause'),
          item('playInOut'),
          item('playClip'),
          item('playAround'),
          sep,
          item('prevEdit'),
          item('nextEdit'),
          item('goStart'),
          item('goEnd'),
          sep,
          item('loop'),
          item('mute'),
          item('bypassSpeed'),
        ],
      },
      {
        text: 'Görünüm',
        items: [item('zoomIn'), item('zoomOut'), item('zoomFit'), sep, item('safeZones'), item('review'), sep, { item: 'Fullscreen', text: 'Tam ekran' }],
      },
      {
        text: 'Pencere',
        items: [{ item: 'Minimize', text: 'Küçült' }, { item: 'Maximize', text: 'Büyüt' }, sep, { item: 'BringAllToFront', text: 'Tümünü öne getir' }],
      },
      {
        text: 'Yardım',
        items: [
          item('help', 'Klavye kısayolları'),
          { id: 'web', text: 'Open Cut web sitesi', action: () => void openUrl('https://github.com/Dogiakno/open-cut-editor').catch(() => {}) },
        ],
      },
    ],
  });
  await menu.setAsAppMenu();
}

/** Menüyü kurar; kısayol şablonu değişince hızlandırıcılar güncellensin diye yeniden kurar. */
export function installAppMenu() {
  if (!('__TAURI_INTERNALS__' in window)) return () => {};
  let queued = false;
  const rebuild = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      build().catch((err) => console.warn('menü kurulamadı', err));
    });
  };
  rebuild();
  return useSettingsStore.subscribe((s, p) => {
    if (s.shortcutPreset !== p.shortcutPreset || s.customBindings !== p.customBindings) rebuild();
  });
}
