import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, Film, X } from 'lucide-react';
import { useUiStore } from '../store/useUiStore';
import { SHORTCUTS } from '../hooks/useKeyboardShortcuts';

/** Sağ tık menüsü. */
export function ContextMenu() {
  const menu = useUiStore((s) => s.contextMenu);
  const close = useUiStore((s) => s.closeContextMenu);
  const ref = useRef<HTMLDivElement | null>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });

  // Ekran dışına taşmasın.
  useLayoutEffect(() => {
    if (!menu || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    setPos({
      x: Math.min(menu.x, window.innerWidth - r.width - 6),
      y: Math.min(menu.y, window.innerHeight - r.height - 6),
    });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('blur', close);
    };
  }, [menu, close]);

  if (!menu) return null;

  return (
    <div className="context-menu" ref={ref} style={{ left: pos.x, top: pos.y }} role="menu">
      {menu.items.map((it, i) =>
        it.separator ? (
          <div key={i} className="cm-sep" />
        ) : (
          <button
            key={i}
            className="cm-item"
            role="menuitem"
            disabled={it.disabled}
            onClick={() => {
              close();
              it.onSelect?.();
            }}
          >
            <span className="cm-check">{it.checked && <Check size={12} />}</span>
            <span className="cm-label">{it.label}</span>
            {it.shortcut && <span className="cm-shortcut">{it.shortcut}</span>}
          </button>
        ),
      )}
    </div>
  );
}

/** Klavye kısayolları penceresi. */
export function ShortcutsHelp() {
  const open = useUiStore((s) => s.helpOpen);
  const setOpen = useUiStore((s) => s.setHelpOpen);
  if (!open) return null;
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && setOpen(false)}>
      <div className="modal wide" role="dialog" aria-modal="true" aria-label="Klavye kısayolları">
        <div className="modal-header">
          <h2>Klavye Kısayolları</h2>
          <button className="btn icon ghost" onClick={() => setOpen(false)} title="Kapat">
            <X size={16} />
          </button>
        </div>
        <div className="modal-body shortcuts">
          {SHORTCUTS.map((g) => (
            <div key={g.group} className="sc-group">
              <h3>{g.group}</h3>
              {g.items.map(([k, d]) => (
                <div key={k} className="sc-row">
                  <kbd>{k}</kbd>
                  <span>{d}</span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Proje panelinden sürüklenen medyanın imleç yanındaki etiketi. */
export function DragGhost() {
  const drag = useUiStore((s) => s.mediaDrag);
  if (!drag) return null;
  const hint = drag.overSource ? 'Kaynakta aç' : drag.dropTime !== null ? 'Timeline\'a bırak' : '';
  return (
    <div className="drag-ghost" style={{ transform: `translate(${drag.x + 14}px, ${drag.y + 10}px)` }}>
      <Film size={13} />
      <span>{drag.name}</span>
      {hint && <em>{hint}</em>}
    </div>
  );
}
