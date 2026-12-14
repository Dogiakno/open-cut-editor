import { AudioLines, SlidersHorizontal, Trash2, Type } from 'lucide-react';
import { useProjectStore } from '../store/useProjectStore';
import { TEXT_COLORS, TEXT_STYLES } from '../data/text';
import { formatShort } from '../utils/time';
import { ClipInspector, Slider } from './ClipInspector';
import { SourceMonitor } from './SourceMonitor';

/** Sağ panel: seçime göre değişen Düzenle sekmesi + Kaynak monitörü. */
export function Inspector() {
  const tab = useProjectStore((s) => s.inspectorTab);
  const setTab = useProjectStore((s) => s.setInspectorTab);
  const sel = useProjectStore((s) => s.selectedItem);
  const active = useProjectStore((s) => s.activePanel === 'source');

  return (
    <aside className={`panel inspector${active ? ' active' : ''}`} data-drop="source">
      <div className="panel-header tabs">
        <button className={`panel-tab${tab === 'edit' ? ' active' : ''}`} onClick={() => setTab('edit')}>
          Düzenle
        </button>
        <button className={`panel-tab${tab === 'source' ? ' active' : ''}`} onClick={() => setTab('source')}>
          Kaynak
        </button>
      </div>
      <div className="inspector-body">
        {tab === 'source' ? (
          <SourceMonitor />
        ) : sel?.kind === 'text' ? (
          <TextInspector id={sel.id} />
        ) : sel?.kind === 'audio' ? (
          <AudioInspector id={sel.id} />
        ) : (
          <ClipInspector />
        )}
      </div>
    </aside>
  );
}

function TextInspector({ id }: { id: string }) {
  const t = useProjectStore((s) => s.texts.find((x) => x.id === id));
  const st = useProjectStore.getState;
  if (!t) return null;
  const live = (apply: (v: number) => void) => ({
    onPointerDown: () => st().beginEdit(false),
    onPointerUp: () => st().endEdit(),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => apply(Number(e.target.value)),
  });

  return (
    <div className="insp-body">
      <div className="insp-title">
        <Type size={14} /> Metin
      </div>
      <textarea
        className="text-edit"
        value={t.text}
        rows={3}
        onFocus={() => st().beginEdit(false)}
        onBlur={() => st().endEdit()}
        onChange={(e) => st().updateText(id, { text: e.target.value }, true)}
        placeholder="Metni yaz…"
        aria-label="Metin"
      />

      <section className="fx-section">
        <div className="fx-title">Stil</div>
        <div className="preset-row">
          {TEXT_STYLES.map((p) => (
            <button key={p.id} className={`chip${t.style === p.id ? ' active' : ''}`} onClick={() => st().updateText(id, { style: p.id })}>
              {p.name}
            </button>
          ))}
        </div>
        <div className="swatches">
          {TEXT_COLORS.map((c) => (
            <button
              key={c}
              className={`swatch${t.color.toLowerCase() === c ? ' active' : ''}`}
              style={{ background: c }}
              onClick={() => st().updateText(id, { color: c })}
              aria-label={`Renk ${c}`}
            />
          ))}
          <label className="swatch custom" title="Özel renk">
            <input type="color" value={t.color} onChange={(e) => st().updateText(id, { color: e.target.value })} />
          </label>
        </div>
        <Slider label="Boyut" min={0.015} max={0.2} step={0.001} value={t.size} format={(v) => `${Math.round(v * 1000) / 10}%`}
          {...live((v) => st().updateText(id, { size: v }, true))} />
      </section>

      <section className="fx-section">
        <div className="fx-title">Konum & Zaman</div>
        <div className="preset-row">
          <button className="chip" onClick={() => st().updateText(id, { x: 0.5, y: 0.15 })}>Üst</button>
          <button className="chip" onClick={() => st().updateText(id, { x: 0.5, y: 0.5 })}>Orta</button>
          <button className="chip" onClick={() => st().updateText(id, { x: 0.5, y: 0.8 })}>Alt</button>
        </div>
        <Slider label="Başlangıç" min={0} max={Math.max(t.start + t.duration, useProjectStore.getState().clips.length ? 60 : 10)} step={0.05}
          value={t.start} format={formatShort} {...live((v) => st().updateText(id, { start: v }, true))} />
        <Slider label="Süre" min={0.2} max={20} step={0.05} value={t.duration} format={(v) => `${v.toFixed(1)} s`}
          {...live((v) => st().updateText(id, { duration: v }, true))} />
        <button className="btn ghost full" onClick={() => st().updateText(id, { start: st().currentTime })}>
          Playhead'den başlat
        </button>
      </section>

      <button className="btn danger full" onClick={() => st().removeItem({ kind: 'text', id })}>
        <Trash2 size={14} /> Metni sil
      </button>
    </div>
  );
}

function AudioInspector({ id }: { id: string }) {
  const a = useProjectStore((s) => s.audios.find((x) => x.id === id));
  const st = useProjectStore.getState;
  if (!a) return null;
  const live = (apply: (v: number) => void) => ({
    onPointerDown: () => st().beginEdit(false),
    onPointerUp: () => st().endEdit(),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => apply(Number(e.target.value)),
  });
  return (
    <div className="insp-body">
      <div className="insp-title" title={a.filePath}>
        <AudioLines size={14} /> {a.name}
        <span className="speed-pill">{a.kind === 'sfx' ? 'Efekt' : 'Müzik'}</span>
      </div>
      <section className="fx-section">
        <div className="fx-title">
          <SlidersHorizontal size={13} /> Ses
        </div>
        <Slider label="Seviye" min={0} max={1} step={0.01} value={a.volume} format={(v) => `${Math.round(v * 100)}%`}
          {...live((v) => st().updateAudio(id, { volume: v }, true))} />
        <Slider label="Başlangıç" min={0} max={Math.max(60, a.start + 10)} step={0.01} value={a.start} format={formatShort}
          {...live((v) => st().updateAudio(id, { start: v }, true))} />
        <Slider label="Süre" min={0.05} max={a.mediaDuration - a.sourceIn} step={0.01} value={a.duration} format={(v) => `${v.toFixed(2)} s`}
          {...live((v) => st().updateAudio(id, { duration: v }, true))} />
        <button className="btn ghost full" onClick={() => st().updateAudio(id, { start: st().currentTime })}>
          Playhead konumuna taşı
        </button>
      </section>
      <button className="btn danger full" onClick={() => st().removeItem({ kind: 'audio', id })}>
        <Trash2 size={14} /> Sesi sil
      </button>
    </div>
  );
}
