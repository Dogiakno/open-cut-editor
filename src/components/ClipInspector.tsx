import { useEffect, useState } from 'react';
import { Blend, Eye, Gauge, Move, Palette, Repeat, Scissors, Sparkles, Trash2, Volume2, VolumeX, WandSparkles } from 'lucide-react';
import { MOTIONS, TRANSITIONS } from '../lib/visual';
import { useAnalysisStore } from '../store/useAnalysisStore';
import { toast } from '../store/useToastStore';
import { LOOKS } from '../data/looks';
import { MAX_SPEED, MIN_SPEED, useProjectStore } from '../store/useProjectStore';
import { clipDuration, formatSpeed, formatTimecode, layoutClips } from '../utils/time';

const SPEED_PRESETS = [0.25, 0.5, 0.75, 1, 1.5, 2, 4, 8];

function Row({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="insp-row">
      <span className="insp-label">{label}</span>
      <span className={`insp-value${mono ? ' mono' : ''}`} title={value}>
        {value}
      </span>
    </div>
  );
}

/** Yüzde girişi: yazarken değil, Enter/blur'da uygular. */
function SpeedInput({ value, onCommit }: { value: number; onCommit: (v: number) => void }) {
  const [text, setText] = useState(String(Math.round(value * 100)));
  useEffect(() => setText(String(Math.round(value * 100))), [value]);
  const commit = () => {
    const n = parseFloat(text.replace(',', '.'));
    if (Number.isFinite(n) && n > 0) onCommit(n / 100);
    else setText(String(Math.round(value * 100)));
  };
  return (
    <div className="num-input">
      <input
        id="speed-input"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            commit();
            e.currentTarget.blur();
          }
        }}
        inputMode="decimal"
        aria-label="Hız yüzdesi"
      />
      <span>%</span>
    </div>
  );
}

/** Hız kaydırıcısı logaritmik: 0.1× … 16×. */
const speedToSlider = (s: number) => (Math.log(s) - Math.log(MIN_SPEED)) / (Math.log(MAX_SPEED) - Math.log(MIN_SPEED));
const sliderToSpeed = (p: number) => {
  const raw = Math.exp(Math.log(MIN_SPEED) + p * (Math.log(MAX_SPEED) - Math.log(MIN_SPEED)));
  // 1×'e yakınsa yapıştır.
  return Math.abs(raw - 1) < 0.04 ? 1 : Math.round(raw * 100) / 100;
};

/** Etiketli kaydırıcı satırı. */
export function Slider(props: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  format: (v: number) => string;
  disabled?: boolean;
  onPointerDown?: () => void;
  onPointerUp?: () => void;
  onChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
}) {
  const { label, format, value, ...rest } = props;
  return (
    <label className="slider-row">
      <span className="slider-label">{label}</span>
      <input type="range" value={value} {...rest} aria-label={label} />
      <span className="slider-val mono">{format(value)}</span>
    </label>
  );
}

export function ClipInspector() {
  const clips = useProjectStore((s) => s.clips);
  const selectedClipId = useProjectStore((s) => s.selectedClipId);
  const media = useProjectStore((s) => s.media);
  const bypass = useProjectStore((s) => s.bypassSpeed);
  const s = useProjectStore.getState;

  const item = layoutClips(clips).find((c) => c.clip.id === selectedClipId);

  if (!item) {
    return <div className="insp-empty">Düzenlemek için timeline'da bir klip, metin veya ses seç.</div>;
  }

  const { clip, start, end } = item;
  const isLast = item.index === clips.length - 1;
  const fps = clip.fps;
  const src = media.find((m) => m.id === clip.mediaId);
  const srcDur = clip.sourceOut - clip.sourceIn;

  const liveSlider = (apply: (v: number) => void) => ({
    onPointerDown: () => s().beginEdit(false),
    onPointerUp: () => s().endEdit(),
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => apply(Number(e.target.value)),
  });

  return (
    <div className="insp-body">
      <div className="insp-title" title={clip.filePath}>
        {clip.name}
        {clip.speed !== 1 && <span className="speed-pill">{formatSpeed(clip.speed)}</span>}
      </div>

      <div className="insp-actions">
        <button className="btn ghost" onClick={() => s().playClip({ id: clip.id })} title="Klibi izle (/)">
          <Eye size={14} /> Klibi izle
        </button>
        <button className="btn ghost" onClick={() => s().playClip({ id: clip.id, around: true })} title="Çevresiyle izle (Shift+K)">
          <Repeat size={14} /> Çevresiyle
        </button>
      </div>

      <section className="fx-section">
        <div className="fx-title">
          <Gauge size={13} /> Hız / Süre
          <button
            className={`chip${bypass ? ' warn' : ''}`}
            onClick={() => s().toggleBypassSpeed()}
            title="Önizlemede hız efektini aç/kapat (\)"
          >
            {bypass ? 'A/B: Orijinal' : 'A/B'}
          </button>
        </div>
        <div className="fx-row">
          <input
            type="range"
            min={0}
            max={1}
            step={0.001}
            value={speedToSlider(clip.speed)}
            {...liveSlider((p) => s().patchClipLive(clip.id, { speed: sliderToSpeed(p) }))}
            aria-label="Hız"
          />
          <SpeedInput value={clip.speed} onCommit={(v) => s().setClipProps(clip.id, { speed: v })} />
        </div>
        <div className="preset-row">
          {SPEED_PRESETS.map((p) => (
            <button
              key={p}
              className={`chip${Math.abs(clip.speed - p) < 1e-3 ? ' active' : ''}`}
              onClick={() => s().setClipProps(clip.id, { speed: p })}
            >
              {formatSpeed(p)}
            </button>
          ))}
        </div>
        <Row label="Yeni süre" value={`${clipDuration(clip).toFixed(2)} s  (kaynak ${srcDur.toFixed(2)} s)`} mono />
      </section>

      <section className="fx-section">
        <div className="fx-title">
          {clip.volume === 0 ? <VolumeX size={13} /> : <Volume2 size={13} />} Ses
          {!clip.hasAudio && <span className="chip muted">ses izi yok</span>}
        </div>
        <div className="fx-row">
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(clip.volume * 100)}
            disabled={!clip.hasAudio}
            {...liveSlider((v) => s().patchClipLive(clip.id, { volume: v / 100 }))}
            aria-label="Ses seviyesi"
          />
          <span className="mono fx-val">{Math.round(clip.volume * 100)}%</span>
        </div>
      </section>

      <section className="fx-section">
        <div className="fx-title">
          <Palette size={13} /> Görünüm
          {(clip.filter !== 'none' || clip.brightness !== 0 || clip.contrast !== 1 || clip.saturation !== 1) && (
            <button
              className="chip"
              onClick={() => s().setClipProps(clip.id, { filter: 'none', brightness: 0, contrast: 1, saturation: 1 })}
              title="Görünümü sıfırla"
            >
              Sıfırla
            </button>
          )}
        </div>
        <div className="preset-row">
          {LOOKS.map((l) => (
            <button key={l.id} className={`chip${clip.filter === l.id ? ' active' : ''}`} onClick={() => s().setClipProps(clip.id, { filter: l.id })}>
              {l.name}
            </button>
          ))}
        </div>
        <Slider label="Parlaklık" min={-0.5} max={0.5} step={0.01} value={clip.brightness} format={(v) => `${v > 0 ? '+' : ''}${Math.round(v * 100)}`}
          {...liveSlider((v) => s().patchClipLive(clip.id, { brightness: v }))} />
        <Slider label="Kontrast" min={0.5} max={1.5} step={0.01} value={clip.contrast} format={(v) => `${Math.round(v * 100)}%`}
          {...liveSlider((v) => s().patchClipLive(clip.id, { contrast: v }))} />
        <Slider label="Doygunluk" min={0} max={2} step={0.01} value={clip.saturation} format={(v) => `${Math.round(v * 100)}%`}
          {...liveSlider((v) => s().patchClipLive(clip.id, { saturation: v }))} />
        <Slider label="Sıcaklık" min={-1} max={1} step={0.01} value={clip.temperature}
          format={(v) => (v === 0 ? '0' : `${v > 0 ? 'Sıcak' : 'Soğuk'} ${Math.round(Math.abs(v) * 100)}`)}
          {...liveSlider((v) => s().patchClipLive(clip.id, { temperature: Math.abs(v) < 0.03 ? 0 : v }))} />
        <Slider label="Vinyet" min={0} max={1} step={0.01} value={clip.vignette} format={(v) => `${Math.round(v * 100)}%`}
          {...liveSlider((v) => s().patchClipLive(clip.id, { vignette: v }))} />
      </section>

      <section className="fx-section">
        <div className="fx-title">
          <Move size={13} /> Hareket
        </div>
        <div className="preset-row">
          {MOTIONS.map((m) => (
            <button key={m.id} className={`chip${clip.motion === m.id ? ' active' : ''}`} title={m.hint}
              onClick={() => s().setClipProps(clip.id, { motion: m.id })}>
              {m.name}
            </button>
          ))}
        </div>
        {clip.motion !== 'none' && (
          <Slider label="Şiddet" min={0.03} max={0.5} step={0.01} value={clip.motionAmount} format={(v) => `${Math.round(v * 100)}%`}
            {...liveSlider((v) => s().patchClipLive(clip.id, { motionAmount: v }))} />
        )}
      </section>

      <section className="fx-section">
        <div className="fx-title">
          <Sparkles size={13} /> Sonraki klibe geçiş
        </div>
        {isLast ? (
          <p className="lib-note">Son klip — geçiş için ardına bir klip ekle.</p>
        ) : (
          <>
            <div className="preset-row">
              {TRANSITIONS.map((t) => (
                <button key={t.id} className={`chip${clip.transition === t.id ? ' active' : ''}`} title={t.hint}
                  onClick={() => s().setClipProps(clip.id, { transition: t.id })}>
                  {t.name}
                </button>
              ))}
            </div>
            {clip.transition !== 'none' && (
              <Slider label="Süre" min={0.1} max={2} step={0.05} value={clip.transitionDur} format={(v) => `${v.toFixed(2)} s`}
                {...liveSlider((v) => s().patchClipLive(clip.id, { transitionDur: v }))} />
            )}
          </>
        )}
      </section>

      <SmartTools clipId={clip.id} hasAudio={clip.hasAudio} filePath={clip.filePath} mediaDuration={clip.mediaDuration} />

      <section className="fx-section">
        <div className="fx-title">
          <Blend size={13} /> Solma (Fade)
        </div>
        <Slider label="Giriş" min={0} max={Math.min(3, clipDuration(clip))} step={0.05} value={clip.fadeIn} format={(v) => `${v.toFixed(2)} s`}
          {...liveSlider((v) => s().patchClipLive(clip.id, { fadeIn: v }))} />
        <Slider label="Çıkış" min={0} max={Math.min(3, clipDuration(clip))} step={0.05} value={clip.fadeOut} format={(v) => `${v.toFixed(2)} s`}
          {...liveSlider((v) => s().patchClipLive(clip.id, { fadeOut: v }))} />
      </section>

      <section className="fx-section">
        <div className="fx-title">Klip</div>
        <Row label="Kaynak giriş" value={`${clip.sourceIn.toFixed(3)} s`} mono />
        <Row label="Kaynak çıkış" value={`${clip.sourceOut.toFixed(3)} s`} mono />
        <Row label="Timeline" value={`${formatTimecode(start, fps)} → ${formatTimecode(end, fps)}`} mono />
      </section>

      <section className="fx-section">
        <div className="fx-title">Kaynak Medya</div>
        {src && <Row label="Çözünürlük" value={`${src.width}×${src.height}`} />}
        <Row label="Kare hızı" value={`${Math.round(fps * 1000) / 1000} fps`} />
        <Row label="Dosya" value={clip.filePath} />
      </section>

      <button className="btn danger full" onClick={() => s().removeClip(clip.id)}>
        <Trash2 size={14} /> Klibi sil
      </button>
    </div>
  );
}

/**
 * Akıllı araçlar — FilmCraft'ta da olmayan, kısa video üreticilerine özel:
 * konuşma aralarındaki sessizlikleri tek tıkla kesme (jump cut).
 */
function SmartTools({ clipId, hasAudio, filePath, mediaDuration }: { clipId: string; hasAudio: boolean; filePath: string; mediaDuration: number }) {
  const status = useAnalysisStore((st) => st.byFile[filePath]?.status);
  const [pad, setPad] = useState(0.08);
  const busy = status === 'loading';

  const run = async () => {
    try {
      const a = await useAnalysisStore.getState().analyze(filePath, mediaDuration);
      const n = useProjectStore.getState().removeSilences(clipId, a.silences, pad);
      if (n > 0) toast.success(`${n} sessiz bölüm kesildi`, 'Geri almak için ⌘Z');
      else toast.info('Kesilecek sessizlik bulunamadı', 'Klipte 0.35 sn’den uzun boşluk yok.');
    } catch (err) {
      toast.error('Ses analizi başarısız', String(err));
    }
  };

  return (
    <section className="fx-section smart">
      <div className="fx-title">
        <WandSparkles size={13} /> Akıllı araçlar
      </div>
      <button className="btn smart-btn full" onClick={run} disabled={!hasAudio || busy} title="Konuşma aralarındaki boşlukları otomatik kes">
        <Scissors size={14} /> {busy ? 'Ses analiz ediliyor…' : 'Sessizlikleri kes'}
      </button>
      <label className="slider-row">
        <span className="slider-label">Nefes payı</span>
        <input type="range" min={0} max={0.3} step={0.01} value={pad} onChange={(e) => setPad(Number(e.target.value))} aria-label="Nefes payı" />
        <span className="slider-val mono">{Math.round(pad * 1000)} ms</span>
      </label>
      {!hasAudio && <p className="lib-note">Bu klipte ses yok.</p>}
    </section>
  );
}
