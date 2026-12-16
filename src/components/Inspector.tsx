import { useEffect, useState } from 'react';
import { Activity, AudioLines, Headphones, Layers, Scissors, SlidersHorizontal, Square, Trash2, Type, WandSparkles } from 'lucide-react';
import { useAnalysisStore } from '../store/useAnalysisStore';
import { invoke } from '@tauri-apps/api/core';
import { mediaSrc } from "../lib/media";
import { EQ_PRESETS, VOICE_FX, hasRenderOnlyFx, toExportAudio } from '../lib/audioFx';
import { toast } from '../store/useToastStore';
import { totalDuration } from '../utils/time';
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
        ) : sel?.kind === 'overlay' ? (
          <OverlayInspector id={sel.id} />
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
        <span className="speed-pill">{a.kind === 'sfx' ? 'Efekt' : a.kind === 'voice' ? 'Video sesi' : 'Müzik'}</span>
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
        <label className="check-row" title="Videoda konuşma/ses varken bu ses otomatik kısılır">
          <input type="checkbox" checked={a.duck} onChange={(e) => st().updateAudio(id, { duck: e.target.checked })} />
          Konuşmada otomatik kıs (ducking)
        </label>
      </section>
      <section className="fx-section">
        <div className="fx-title">
          <AudioLines size={13} /> Solma & konum
        </div>
        <Slider label="Giriş solması" min={0} max={Math.min(5, a.duration)} step={0.05} value={a.fadeIn} format={(v) => `${v.toFixed(2)} s`}
          {...live((v) => st().updateAudio(id, { fadeIn: v }, true))} />
        <Slider label="Çıkış solması" min={0} max={Math.min(5, a.duration)} step={0.05} value={a.fadeOut} format={(v) => `${v.toFixed(2)} s`}
          {...live((v) => st().updateAudio(id, { fadeOut: v }, true))} />
        <Slider label="Pan (sol/sağ)" min={-1} max={1} step={0.05} value={a.pan}
          format={(v) => (Math.abs(v) < 0.03 ? 'Orta' : `${v < 0 ? 'Sol' : 'Sağ'} ${Math.round(Math.abs(v) * 100)}`)}
          {...live((v) => st().updateAudio(id, { pan: Math.abs(v) < 0.03 ? 0 : v }, true))} />
      </section>

      <section className="fx-section">
        <div className="fx-title">
          <SlidersHorizontal size={13} /> Ekolayzer
        </div>
        <div className="preset-row">
          {EQ_PRESETS.map((p) => (
            <button key={p.name} className={`chip${a.eqLow === p.low && a.eqMid === p.mid && a.eqHigh === p.high ? ' active' : ''}`}
              onClick={() => st().updateAudio(id, { eqLow: p.low, eqMid: p.mid, eqHigh: p.high })}>
              {p.name}
            </button>
          ))}
        </div>
        <Slider label="Bas · 120 Hz" min={-12} max={12} step={0.5} value={a.eqLow} format={dB} {...live((v) => st().updateAudio(id, { eqLow: v }, true))} />
        <Slider label="Orta · 1.2 kHz" min={-12} max={12} step={0.5} value={a.eqMid} format={dB} {...live((v) => st().updateAudio(id, { eqMid: v }, true))} />
        <Slider label="Tiz · 8 kHz" min={-12} max={12} step={0.5} value={a.eqHigh} format={dB} {...live((v) => st().updateAudio(id, { eqHigh: v }, true))} />
      </section>

      <section className="fx-section">
        <div className="fx-title">
          <WandSparkles size={13} /> Ses efektleri
        </div>
        <div className="preset-row">
          {VOICE_FX.map((f) => (
            <button key={f.id} className={`chip${a.voiceFx === f.id ? ' active' : ''}`} onClick={() => st().updateAudio(id, { voiceFx: f.id })}>
              {f.name}
            </button>
          ))}
        </div>
        <Slider label="Perde" min={-12} max={12} step={1} value={a.pitch} format={(v) => (v === 0 ? '0' : `${v > 0 ? '+' : ''}${v} yarım ton`)}
          {...live((v) => st().updateAudio(id, { pitch: v }, true))} />
        <Slider label="Gürültü azaltma" min={0} max={1} step={0.05} value={a.denoise} format={(v) => (v === 0 ? 'Kapalı' : `${Math.round(v * 100)}%`)}
          {...live((v) => st().updateAudio(id, { denoise: v }, true))} />
        <label className="check-row" title="Sesli ve sessiz yerler arasındaki farkı azaltır (kompresör)">
          <input type="checkbox" checked={a.compress} onChange={(e) => st().updateAudio(id, { compress: e.target.checked })} />
          Sesi dengele (kompresör)
        </label>
        <PreviewFx id={id} />
      </section>

      {a.duration >= 3 && <BeatSync id={id} />}
      <button className="btn danger full" onClick={() => st().removeItem({ kind: 'audio', id })}>
        <Trash2 size={14} /> Sesi sil
      </button>
    </div>
  );
}

/** Konum hazırları: köşelerde "resim içinde resim", ortada ve tam genişlikte. */
const OVERLAY_PRESETS: { label: string; patch: { x: number; y: number; scale: number } }[] = [
  { label: 'Sol üst', patch: { x: 0.27, y: 0.18, scale: 0.42 } },
  { label: 'Sağ üst', patch: { x: 0.73, y: 0.18, scale: 0.42 } },
  { label: 'Orta', patch: { x: 0.5, y: 0.5, scale: 0.6 } },
  { label: 'Sol alt', patch: { x: 0.27, y: 0.8, scale: 0.42 } },
  { label: 'Sağ alt', patch: { x: 0.73, y: 0.8, scale: 0.42 } },
  { label: 'Tam genişlik', patch: { x: 0.5, y: 0.5, scale: 1 } },
];

function OverlayInspector({ id }: { id: string }) {
  const o = useProjectStore((s) => s.overlays.find((x) => x.id === id));
  const st = useProjectStore.getState;
  if (!o) return null;
  const live = (apply: (v: number) => void) => ({
    onPointerDown: () => st().beginEdit(false),
    onPointerUp: () => st().endEdit(),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => apply(Number(e.target.value)),
  });
  const up = (patch: Parameters<ReturnType<typeof st>['updateOverlay']>[1]) => st().updateOverlay(id, patch, true);

  return (
    <div className="insp-body">
      <div className="insp-title" title={o.filePath}>
        <Layers size={14} /> {o.name}
        <span className="speed-pill">V2</span>
      </div>

      <section className="fx-section">
        <div className="fx-title">Yerleşim</div>
        <div className="preset-row">
          {OVERLAY_PRESETS.map((p) => (
            <button key={p.label} className="chip" onClick={() => st().updateOverlay(id, p.patch)}>
              {p.label}
            </button>
          ))}
        </div>
        <Slider label="Boyut" min={0.08} max={1.5} step={0.01} value={o.scale} format={(v) => `${Math.round(v * 100)}%`}
          {...live((v) => up({ scale: v }))} />
        <Slider label="Opaklık" min={0} max={1} step={0.01} value={o.opacity} format={(v) => `${Math.round(v * 100)}%`}
          {...live((v) => up({ opacity: v }))} />
        <p className="lib-note">Önizlemede sürükleyerek taşı, köşedeki tutamaçla boyutlandır.</p>
      </section>

      <section className="fx-section">
        <div className="fx-title">
          <SlidersHorizontal size={13} /> Ses
        </div>
        {o.hasAudio ? (
          <Slider label="Seviye" min={0} max={1} step={0.01} value={o.volume} format={(v) => `${Math.round(v * 100)}%`}
            {...live((v) => up({ volume: v }))} />
        ) : (
          <p className="lib-note">Bu videoda ses yok.</p>
        )}
      </section>

      <section className="fx-section">
        <div className="fx-title">Zaman</div>
        <Slider label="Başlangıç" min={0} max={Math.max(60, o.start + 10)} step={0.01} value={o.start} format={formatShort}
          {...live((v) => up({ start: v }))} />
        <Slider label="Süre" min={0.1} max={o.mediaDuration - o.sourceIn} step={0.01} value={o.duration} format={(v) => `${v.toFixed(2)} s`}
          {...live((v) => up({ duration: v }))} />
        <button className="btn ghost full" onClick={() => st().updateOverlay(id, { start: st().currentTime })}>
          Playhead konumuna taşı
        </button>
      </section>

      <button className="btn danger full" onClick={() => st().removeItem({ kind: 'overlay', id })}>
        <Trash2 size={14} /> Katmanı sil
      </button>
    </div>
  );
}

const BEAT_STEPS = [1, 2, 4];

/**
 * Ritim senkronu — müziğin vuruşlarını bulur ve videoyu vuruşlardan keser.
 * Vuruşlar timeline'da ses öğesinin üstünde çizgi olarak görünür.
 */
function BeatSync({ id }: { id: string }) {
  const a = useProjectStore((s) => s.audios.find((x) => x.id === id))!;
  const entry = useAnalysisStore((s) => s.byFile[a.filePath]);
  const [step, setStep] = useState(2);

  useEffect(() => {
    if (!entry) void useAnalysisStore.getState().analyze(a.filePath, a.mediaDuration).catch(() => {});
  }, [entry, a.filePath, a.mediaDuration]);

  const data = entry?.status === 'ready' ? entry.data : null;
  const beats = data ? data.beats.filter((b) => b >= a.sourceIn && b < a.sourceIn + a.duration).map((b) => a.start + b - a.sourceIn) : [];

  const cut = () => {
    const s = useProjectStore.getState();
    const end = totalDuration(s.clips);
    const times = beats.filter((_, i) => i % step === 0).filter((t) => t > 0 && t < end);
    const n = s.splitAtTimes(times);
    if (n > 0) toast.success(`Video ${n} yerden ritme göre kesildi`, 'Fazla parçaları sil veya sırala · ⌘Z geri alır');
    else toast.info('Kesilecek yer yok', 'Müzik, videonun bulunduğu aralıkla çakışmıyor.');
  };

  return (
    <section className="fx-section smart">
      <div className="fx-title">
        <Activity size={13} /> Ritim senkronu
      </div>
      {!entry || entry.status === 'loading' ? (
        <p className="lib-note">Müzik analiz ediliyor…</p>
      ) : entry.status === 'error' ? (
        <p className="lib-note">Analiz başarısız: {entry.error}</p>
      ) : data && data.bpm > 0 ? (
        <>
          <div className="beat-info">
            <strong className="mono">{data.bpm} BPM</strong>
            <span>{beats.length} vuruş bu bölümde</span>
          </div>
          <div className="preset-row">
            {BEAT_STEPS.map((n) => (
              <button key={n} className={`chip${step === n ? ' active' : ''}`} onClick={() => setStep(n)}>
                {n === 1 ? 'Her vuruş' : `${n} vuruşta bir`}
              </button>
            ))}
          </div>
          <button className="btn smart-btn full" onClick={cut} disabled={beats.length === 0}>
            <Scissors size={14} /> Videoyu ritme göre kes
          </button>
        </>
      ) : (
        <p className="lib-note">Belirgin bir ritim bulunamadı.</p>
      )}
    </section>
  );
}

const dB = (v: number) => (v === 0 ? '0 dB' : `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`);

let previewEl: HTMLAudioElement | null = null;

/**
 * "Efektli dinle": EQ, efekt, perde, gürültü azaltma gibi ayarlar FFmpeg ile işlenip
 * playhead'den itibaren 10 saniye çalınır — dışa aktarmada duyulacak sesin aynısı.
 */
function PreviewFx({ id }: { id: string }) {
  const a = useProjectStore((s) => s.audios.find((x) => x.id === id))!;
  const [state, setState] = useState<'idle' | 'busy' | 'playing'>('idle');

  useEffect(() => () => previewEl?.pause(), []);

  const stop = () => {
    previewEl?.pause();
    setState('idle');
  };

  const play = async () => {
    const s = useProjectStore.getState();
    s.setIsPlaying(false);
    previewEl?.pause();
    setState('busy');
    try {
      const local = s.currentTime >= a.start && s.currentTime < a.start + a.duration ? s.currentTime - a.start : 0;
      const path = await invoke<string>('preview_audio', { audio: toExportAudio(a), offset: local, length: 10 });
      previewEl = new Audio(`${mediaSrc(path)}?t=${Date.now()}`);
      previewEl.onended = () => setState('idle');
      await previewEl.play();
      setState('playing');
    } catch (err) {
      setState('idle');
      toast.error('Önizleme hazırlanamadı', String(err));
    }
  };

  return (
    <>
      <button className="btn smart-btn full" onClick={state === 'playing' ? stop : () => void play()} disabled={state === 'busy'}>
        {state === 'playing' ? <Square size={13} /> : <Headphones size={14} />}
        {state === 'busy' ? 'Hazırlanıyor…' : state === 'playing' ? 'Durdur' : 'Efektli dinle (10 sn)'}
      </button>
      {hasRenderOnlyFx(a) && (
        <p className="lib-note">Normal oynatmada EQ ve efektler duyulmaz; "Efektli dinle" ve dışa aktarma bunları uygular.</p>
      )}
    </>
  );
}
