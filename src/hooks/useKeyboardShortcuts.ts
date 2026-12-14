import { useEffect } from 'react';
import { useProjectStore } from '../store/useProjectStore';

/**
 * Global klavye kısayolları:
 *  Space          Oynat / Durdur
 *  B, Cmd/Ctrl+B  Playhead konumunda kes
 *  Backspace/Del  Seçili klibi sil
 *  ← / →          1 kare geri / ileri (Shift ile 10 kare)
 *  Home / End     Başa / sona git
 *  Cmd/Ctrl+Z     Geri al,  Cmd/Ctrl+Shift+Z veya Cmd/Ctrl+Y  İleri al
 *  Cmd/Ctrl + = / -  Timeline yakınlaştır / uzaklaştır
 */
export function useKeyboardShortcuts(enabled = true) {
  useEffect(() => {
    if (!enabled) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)
      ) {
        return;
      }

      const s = useProjectStore.getState();
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();

      if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) s.redo();
        else s.undo();
        return;
      }
      if (mod && key === 'y') {
        e.preventDefault();
        s.redo();
        return;
      }
      if (mod && (key === '=' || key === '+')) {
        e.preventDefault();
        s.setZoom(s.zoom * 1.25);
        return;
      }
      if (mod && key === '-') {
        e.preventDefault();
        s.setZoom(s.zoom / 1.25);
        return;
      }

      switch (e.code) {
        case 'Space':
          e.preventDefault();
          // Odaktaki butonun keyup'ta ikinci kez tetiklenmesini engelle.
          if (target && target.tagName === 'BUTTON') target.blur();
          s.togglePlay();
          return;
        case 'KeyB':
          e.preventDefault();
          s.splitAtCurrentTime();
          return;
        case 'Backspace':
        case 'Delete':
          e.preventDefault();
          s.removeSelectedClip();
          return;
        case 'ArrowLeft':
          e.preventDefault();
          s.stepFrames(e.shiftKey ? -10 : -1);
          return;
        case 'ArrowRight':
          e.preventDefault();
          s.stepFrames(e.shiftKey ? 10 : 1);
          return;
        case 'Home':
          e.preventDefault();
          s.setIsPlaying(false);
          s.seek(0);
          return;
        case 'End':
          e.preventDefault();
          s.setIsPlaying(false);
          s.seek(Number.MAX_SAFE_INTEGER);
          return;
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}
