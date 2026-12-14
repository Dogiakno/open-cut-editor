import { useEffect } from 'react';
import { useProjectStore } from '../store/useProjectStore';
import { sourceController } from '../lib/sourceController';
import { useUiStore } from '../store/useUiStore';

/** Kısayol listesi — Yardım panelinde de gösterilir. */
export const SHORTCUTS: { group: string; items: [string, string][] }[] = [
  {
    group: 'Oynatma',
    items: [
      ['Space', 'Oynat / Durdur'],
      ['J / K / L', 'Geri / Durdur / İleri (tekrar bas: 2×, 4×, 8×)'],
      ['← / →', '1 kare geri / ileri (Shift: 10 kare)'],
      ['↑ / ↓', 'Önceki / sonraki kesme noktası'],
      ['Home / End', 'Başa / sona git'],
      ['⌘L', 'Döngü (loop) aç/kapat'],
    ],
  },
  {
    group: 'İzleme',
    items: [
      ['/', 'Seçili klibi izle'],
      ['Shift + K', 'Klibi çevresiyle izle (ön/son pay)'],
      ['Shift + Space', 'In → Out aralığını izle'],
      ['\\', 'Hız efektini aç/kapat (A/B karşılaştırma)'],
      ['⌘F', 'İzleme modu (tam ekran odak)'],
      ['Esc', 'İzleme modundan çık'],
    ],
  },
  {
    group: 'Kurgu',
    items: [
      ['I / O', 'In / Out işaretle'],
      ['⌥X', 'In / Out temizle'],
      ['B, ⌘B', 'Playhead konumunda kes'],
      ['⌫ / Delete', 'Seçili klibi sil (ripple)'],
      ['⌘R', 'Hız / süre ayarı'],
      [', (kaynak)', 'Kaynak klibi playhead\'e ekle'],
      ['. (kaynak)', 'Kaynak klibi sona ekle'],
      ['⌘Z / ⌘⇧Z', 'Geri al / İleri al'],
      ['⌘ + / ⌘ −', 'Timeline yakınlaştır / uzaklaştır'],
      ['? veya F1', 'Kısayolları göster'],
    ],
  },
];

const isTyping = (el: HTMLElement | null) =>
  !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);

export function useKeyboardShortcuts(enabled = true) {
  useEffect(() => {
    if (!enabled) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (isTyping(target)) {
        if (e.key === 'Escape') target?.blur();
        return;
      }

      const s = useProjectStore.getState();
      const ui = useUiStore.getState();
      const mod = e.metaKey || e.ctrlKey;
      const key = e.key.toLowerCase();
      const src = s.activePanel === 'source' && !s.reviewMode ? sourceController.current : null;

      const done = () => {
        e.preventDefault();
        // Odaktaki butonun keyup'ta ikinci kez tetiklenmesini engelle.
        if (target && target.tagName === 'BUTTON') target.blur();
      };

      // ---- Genel ----
      if (e.key === 'Escape') {
        if (ui.contextMenu) ui.closeContextMenu();
        else if (ui.helpOpen) ui.setHelpOpen(false);
        else if (s.reviewMode) s.setReviewMode(false);
        return done();
      }
      if (e.key === '?' || e.key === 'F1') {
        ui.setHelpOpen(!ui.helpOpen);
        return done();
      }
      if (mod && key === 'z') {
        if (e.shiftKey) s.redo();
        else s.undo();
        return done();
      }
      if (mod && key === 'y') return s.redo(), done();
      if (mod && (key === '=' || key === '+')) return s.setZoom(s.zoom * 1.25), done();
      if (mod && key === '-') return s.setZoom(s.zoom / 1.25), done();
      if (mod && key === 'l') return s.toggleLoop(), done();
      if (mod && key === 'f') return s.setReviewMode(!s.reviewMode), done();
      if (mod && key === 'r') {
        if (s.selectedClipId) {
          s.setInspectorTab('edit');
          window.setTimeout(() => document.getElementById('speed-input')?.focus(), 30);
        }
        return done();
      }

      // ---- Kaynak monitör bağlamı ----
      if (src && !mod) {
        switch (e.code) {
          case 'Space':
            if (e.shiftKey) src.playInOut();
            else src.togglePlay();
            return done();
          case 'KeyJ':
            return src.shuttle('J'), done();
          case 'KeyK':
            return src.shuttle('K'), done();
          case 'KeyL':
            return src.shuttle('L'), done();
          case 'KeyI':
            return src.markIn(), done();
          case 'KeyO':
            return src.markOut(), done();
          case 'KeyX':
            if (e.altKey) return src.clearMarks(), done();
            break;
          case 'ArrowLeft':
            return src.step(e.shiftKey ? -10 : -1), done();
          case 'ArrowRight':
            return src.step(e.shiftKey ? 10 : 1), done();
        }
        if (e.key === ',') return src.insertAtPlayhead(), done();
        if (e.key === '.') return src.appendToEnd(), done();
      }

      // ---- Program / timeline bağlamı ----
      if (mod && key === 'b') return s.splitAtCurrentTime(), done();
      if (mod) return;

      // Sembol tuşları: klavye düzeninden bağımsız olarak üretilen karaktere göre.
      if (e.key === '/') return s.playClip(), done();
      if (e.key === '\\') return s.toggleBypassSpeed(), done();

      switch (e.code) {
        case 'Space':
          if (e.shiftKey) s.playInOut();
          else s.togglePlay();
          return done();
        case 'KeyJ':
          return s.shuttle('J'), done();
        case 'KeyK':
          if (e.shiftKey) s.playClip({ around: true });
          else s.shuttle('K');
          return done();
        case 'KeyL':
          return s.shuttle('L'), done();
        case 'KeyI':
          return s.markIn(), done();
        case 'KeyO':
          return s.markOut(), done();
        case 'KeyX':
          if (e.altKey) return s.clearInOut(), done();
          return;
        case 'KeyB':
          return s.splitAtCurrentTime(), done();
        case 'Backspace':
        case 'Delete':
          return s.removeSelection(), done();
        case 'ArrowLeft':
          return s.stepFrames(e.shiftKey ? -10 : -1), done();
        case 'ArrowRight':
          return s.stepFrames(e.shiftKey ? 10 : 1), done();
        case 'ArrowUp':
          return s.goToEdit(-1), done();
        case 'ArrowDown':
          return s.goToEdit(1), done();
        case 'Home':
          s.setIsPlaying(false);
          s.seek(0);
          return done();
        case 'End':
          s.setIsPlaying(false);
          s.seek(Number.MAX_SAFE_INTEGER);
          return done();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled]);
}
