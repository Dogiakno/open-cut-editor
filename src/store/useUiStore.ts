import { create } from 'zustand';

export interface ContextMenuItem {
  label?: string;
  shortcut?: string;
  onSelect?: () => void;
  disabled?: boolean;
  checked?: boolean;
  separator?: boolean;
}

export interface ContextMenuState {
  x: number;
  y: number;
  items: ContextMenuItem[];
}

/** Proje panelinden timeline'a/kaynak monitöre sürüklenen medya. */
export interface MediaDrag {
  mediaId: string;
  name: string;
  x: number;
  y: number;
  /** Timeline üzerindeyse bırakılacak zaman. */
  dropTime: number | null;
  overSource: boolean;
}

interface UiState {
  contextMenu: ContextMenuState | null;
  openContextMenu: (x: number, y: number, items: ContextMenuItem[]) => void;
  closeContextMenu: () => void;
  helpOpen: boolean;
  exportOpen: boolean;
  setExportOpen: (open: boolean) => void;
  /** Ayarlar'da yeni kısayol yakalanırken genel kısayollar susar. */
  capturingKey: boolean;
  setCapturingKey: (on: boolean) => void;
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  setHelpOpen: (open: boolean) => void;
  mediaDrag: MediaDrag | null;
  setMediaDrag: (d: MediaDrag | null) => void;
  safeZones: boolean;
  toggleSafeZones: () => void;
}

export const useUiStore = create<UiState>((set) => ({
  contextMenu: null,
  openContextMenu: (x, y, items) => set({ contextMenu: { x, y, items } }),
  closeContextMenu: () => set({ contextMenu: null }),
  helpOpen: false,
  exportOpen: false,
  setExportOpen: (open) => set({ exportOpen: open }),
  capturingKey: false,
  setCapturingKey: (on) => set({ capturingKey: on }),
  settingsOpen: false,
  setSettingsOpen: (open) => set({ settingsOpen: open }),
  setHelpOpen: (open) => set({ helpOpen: open }),
  mediaDrag: null,
  setMediaDrag: (d) => set({ mediaDrag: d }),
  safeZones: false,
  toggleSafeZones: () => set((s) => ({ safeZones: !s.safeZones })),
}));
