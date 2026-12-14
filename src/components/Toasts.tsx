import { CircleCheck, Info, TriangleAlert, X } from 'lucide-react';
import { useToastStore } from '../store/useToastStore';

const ICONS = { info: Info, success: CircleCheck, error: TriangleAlert };

export function Toasts() {
  const toasts = useToastStore((s) => s.toasts);
  const dismiss = useToastStore((s) => s.dismiss);

  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => {
        const Icon = ICONS[t.kind];
        return (
          <div key={t.id} className={`toast ${t.kind}`}>
            <Icon size={16} className="toast-icon" />
            <div className="toast-text">
              <strong>{t.title}</strong>
              {t.message && <span>{t.message}</span>}
            </div>
            <button className="btn icon ghost" onClick={() => dismiss(t.id)} title="Kapat">
              <X size={14} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
