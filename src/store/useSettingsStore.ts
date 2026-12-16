import { create } from 'zustand';
import type { AspectRatio } from '../data/project';

export type ShortcutPreset = 'opencut' | 'premiere' | 'finalcut' | 'resolve' | 'capcut';

export interface Settings {
  /** Seçili kısayol şablonu ve kullanıcının üzerine yazdıkları (komut id → tuş listesi). */
  shortcutPreset: ShortcutPreset;
  customBindings: Record<string, string[]>;
  /** Yeni proje için varsayılan en-boy oranı. */
  defaultAspect: AspectRatio;
  /** Dışa aktarmada -14 LUFS varsayılan olarak açık mı. */
  normalizeAudio: boolean;
  /** Yeni eklenen müzik konuşmada otomatik kısılsın mı. */
  duckMusic: boolean;
  /** Timeline'da dalga formları. */
  showWaveforms: boolean;
  /** Taslağı otomatik kaydet. */
  autosave: boolean;
  /** Tempo radarı (sıkıcı bölge ısı haritası) timeline'da. */
  pacingRadar: boolean;
}

const KEY = 'opencut.settings.v1';

const DEFAULTS: Settings = {
  shortcutPreset: 'opencut',
  customBindings: {},
  defaultAspect: '9:16',
  normalizeAudio: true,
  duckMusic: true,
  showWaveforms: true,
  autosave: true,
  pacingRadar: true,
};

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...DEFAULTS, ...(JSON.parse(raw) as Partial<Settings>) };
  } catch {
    /* bozuk ayar: varsayılanlar */
  }
  return DEFAULTS;
}

interface SettingsState extends Settings {
  set: (patch: Partial<Settings>) => void;
  setBinding: (commandId: string, keys: string[] | null) => void;
  reset: () => void;
}

/** Uygulama ayarları (projeden bağımsız, cihazda kalıcı). */
export const useSettingsStore = create<SettingsState>((set, get) => ({
  ...load(),
  set: (patch) => set(patch),
  setBinding: (commandId, keys) => {
    const customBindings = { ...get().customBindings };
    if (keys === null) delete customBindings[commandId];
    else customBindings[commandId] = keys;
    set({ customBindings });
  },
  reset: () => set({ ...DEFAULTS }),
}));

useSettingsStore.subscribe((s) => {
  const { set: _a, setBinding: _b, reset: _c, ...data } = s;
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    /* depolama dolu */
  }
});
