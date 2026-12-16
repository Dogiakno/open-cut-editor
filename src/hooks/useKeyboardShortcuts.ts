import { useEffect } from 'react';
import { useUiStore } from '../store/useUiStore';
import { useProjectStore } from '../store/useProjectStore';
import { comboFromEvent, currentBindings, runCommand } from '../lib/commands';

const isTyping = (el: HTMLElement | null) =>
  !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);

/** Tuş → komut tablosu (şablon + kullanıcı değişiklikleri), her tuşta güncel okunur. */
function lookup(combo: string): string | null {
  for (const [id, keys] of Object.entries(currentBindings())) if (keys.includes(combo)) return id;
  return null;
}

export function useKeyboardShortcuts(enabled = true) {
  useEffect(() => {
    if (!enabled) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const ui = useUiStore.getState();
      // Ayarlar'da tuş yakalanıyorsa kısayollar devre dışı.
      if (ui.capturingKey) return;
      if (isTyping(target)) {
        if (e.key === 'Escape') target?.blur();
        return;
      }
      if (e.key === 'Escape') {
        const s = useProjectStore.getState();
        if (ui.contextMenu) ui.closeContextMenu();
        else if (ui.settingsOpen) ui.setSettingsOpen(false);
        else if (ui.helpOpen) ui.setHelpOpen(false);
        else if (s.reviewMode) s.setReviewMode(false);
        e.preventDefault();
        return;
      }
      const combo = comboFromEvent(e);
      if (!combo) return;
      const id = lookup(combo);
      if (!id) return;
      e.preventDefault();
      // Odaktaki butonun keyup'ta ikinci kez tetiklenmesini engelle.
      if (target && target.tagName === 'BUTTON') target.blur();
      runCommand(id, 'key');
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}
