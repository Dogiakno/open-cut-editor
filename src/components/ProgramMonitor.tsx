import { useRef, type RefObject } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  Braces,
  ChevronFirst,
  ChevronLast,
  Eye,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  ScanEye,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useProjectStore } from '../store/useProjectStore';
import { ASPECTS, aspectValue } from '../data/project';
import { TextLayer } from './TextLayer';
import { OverlayLayer, overlayPointerDown } from './OverlayLayer';
import { useUiStore } from '../store/useUiStore';
import { formatSpeed, formatTimecode, layoutClips, totalDuration } from '../utils/time';

interface Props {
  videoRef: RefObject<HTMLVideoElement | null>;
}

/** Her karede yeniden çizilen küçük parçalar ayrı bileşenlerde tutulur. */
function CurrentTimecode() {
  const currentTime = useProjectStore((s) => s.currentTime);
  const fps = useProjectStore((s) => s.projectFps());
  return <span className="tc-current">{formatTimecode(currentTime, fps)}</span>;
}

/** Video üzerindeki bilgi katmanı: aktif klip, hız, shuttle, döngü, A/B. */
function ProgramHud() {
  const clipInfo = useProjectStore((s) => {
    const l = layoutClips(s.clips).find((x) => s.currentTime >= x.start - 1e-6 && s.currentTime < x.end - 1e-6);
    return l ? `${l.clip.id}|${l.clip.name}|${l.clip.speed}` : '';
  });
  const isPlaying = useProjectStore((s) => s.isPlaying);
  const shuttle = useProjectStore((s) => s.shuttleRate);
  const loop = useProjectStore((s) => s.loop);
  const bypass = useProjectStore((s) => s.bypassSpeed);
  const ranged = useProjectStore((s) => s.playRange !== null);
  const [, name, speedStr] = clipInfo.split('|');
  const speed = Number(speedStr || 1);

  return (
    <>
      {name && (
        <div className="hud tl">
          {name}
          {speed !== 1 && <span className={`speed-pill${bypass ? ' off' : ''}`}>{formatSpeed(speed)}</span>}
        </div>
      )}
      <div className="hud tr">
        {bypass && <span className="hud-tag warn">A/B · ORİJİNAL HIZ</span>}
        {ranged && isPlaying && <span className="hud-tag">ARALIK</span>}
        {loop && <span className="hud-tag accent">LOOP</span>}
        {isPlaying && shuttle !== 1 && (
          <span className="hud-tag shuttle">{shuttle < 0 ? `◀◀ ${-shuttle}×` : `▶▶ ${shuttle}×`}</span>
        )}
      </div>
    </>
  );
}

/**
 * Güvenli alan rehberi (9:16). Reels / TikTok / Shorts'ta başlık, kullanıcı adı, açıklama ve
 * yan butonların kapattığı tipik bölgeler. Metin ve yüzleri bu alanların dışında tut.
 */
function SafeZones() {
  return (
    <div className="safe-zones" aria-hidden>
      <div className="sz top">Üst bar</div>
      <div className="sz bottom">Açıklama · kullanıcı adı · müzik</div>
      <div className="sz right">Beğen · yorum · paylaş</div>
    </div>
  );
}

/** Program monitör altındaki mini timeline: klipler, In/Out, izleme aralığı, playhead. */
function ProgramScrubBar() {
  const clips = useProjectStore((s) => s.clips);
  const currentTime = useProjectStore((s) => s.currentTime);
  const inPoint = useProjectStore((s) => s.inPoint);
  const outPoint = useProjectStore((s) => s.outPoint);
  const playRange = useProjectStore((s) => s.playRange);
  const selectedClipId = useProjectStore((s) => s.selectedClipId);
  const ref = useRef<HTMLDivElement | null>(null);
  const total = totalDuration(clips);
  const pct = (t: number) => `${total > 0 ? (t / total) * 100 : 0}%`;

  const timeAt = (x: number) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return 0;
    return Math.max(0, Math.min(1, (x - r.left) / r.width)) * total;
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || total <= 0) return;
    const s = useProjectStore.getState();
    s.setIsPlaying(false);
    s.seek(timeAt(e.clientX));
    const move = (ev: PointerEvent) => useProjectStore.getState().seek(timeAt(ev.clientX));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  return (
    <div className="scrub-bar program" ref={ref} onPointerDown={onPointerDown}>
      {layoutClips(clips).map(({ clip, start, end }) => (
        <div
          key={clip.id}
          className={`scrub-clip${clip.id === selectedClipId ? ' selected' : ''}${clip.speed !== 1 ? ' fx' : ''}`}
          style={{ left: pct(start), width: pct(end - start) }}
        />
      ))}
      {(inPoint !== null || outPoint !== null) && (
        <div className="scrub-range" style={{ left: pct(inPoint ?? 0), width: pct((outPoint ?? total) - (inPoint ?? 0)) }} />
      )}
      {playRange && (
        <div className="scrub-play-range" style={{ left: pct(playRange.start), width: pct(playRange.end - playRange.start) }} />
      )}
      <div className="scrub-head" style={{ left: pct(currentTime) }} />
    </div>
  );
}

/** İzleme modunda klip şeridi: tıkla → o klibi döngüde izle. */
function ReviewClipStrip() {
  const clips = useProjectStore((s) => s.clips);
  const selectedClipId = useProjectStore((s) => s.selectedClipId);
  const fps = useProjectStore((s) => s.projectFps());
  const roll = useProjectStore((s) => s.roll);
  const setRoll = useProjectStore((s) => s.setRoll);
  const playClip = useProjectStore((s) => s.playClip);

  return (
    <div className="review-strip">
      <div className="review-strip-head">
        <span>Klipler</span>
        <label className="roll-select" title="Çevresiyle izle: klibin öncesinden ve sonrasından eklenecek süre">
          Ön/son pay
          <select value={roll} onChange={(e) => setRoll(Number(e.target.value))}>
            {[0.5, 1, 2, 3, 5].map((v) => (
              <option key={v} value={v}>
                {v} sn
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="review-cards">
        {layoutClips(clips).map(({ clip, start, end, index }) => (
          <div key={clip.id} className={`review-card${clip.id === selectedClipId ? ' selected' : ''}`}>
            <button className="review-card-main" onClick={() => playClip({ id: clip.id })} title="Bu klibi izle">
              <span className="review-idx">{index + 1}</span>
              <span className="review-name">{clip.name}</span>
              <span className="review-meta mono">
                {formatTimecode(end - start, fps)}
                {clip.speed !== 1 && <span className="speed-pill">{formatSpeed(clip.speed)}</span>}
              </span>
            </button>
            <button className="btn icon ghost" title="Çevresiyle izle" onClick={() => playClip({ id: clip.id, around: true })}>
              <Repeat1 size={14} />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

async function toggleFullscreen() {
  try {
    const w = getCurrentWindow();
    await w.setFullscreen(!(await w.isFullscreen()));
  } catch {
    /* tarayıcıda çalışırken yok */
  }
}

export function ProgramMonitor({ videoRef }: Props) {
  const isPlaying = useProjectStore((s) => s.isPlaying);
  const hasClips = useProjectStore((s) => s.clips.length > 0);
  const total = useProjectStore((s) => totalDuration(s.clips));
  const fps = useProjectStore((s) => s.projectFps());
  const loop = useProjectStore((s) => s.loop);
  const bypass = useProjectStore((s) => s.bypassSpeed);
  const review = useProjectStore((s) => s.reviewMode);
  const active = useProjectStore((s) => s.activePanel === 'program');
  const aspect = useProjectStore((s) => s.aspect);
  const fit = useProjectStore((s) => s.fit);
  const safeZones = useUiStore((s) => s.safeZones);
  const st = useProjectStore.getState;

  const exitReview = () => {
    st().setReviewMode(false);
    void getCurrentWindow()
      .isFullscreen()
      .then((fs) => (fs ? getCurrentWindow().setFullscreen(false) : undefined))
      .catch(() => {});
  };

  return (
    <section
      className={`panel monitor program${review ? ' review' : ''}${active ? ' active' : ''}`}
      onPointerDown={() => st().setActivePanel('program')}
    >
      <div className="panel-header">
        <span className="panel-tab active">{review ? 'İzleme Modu' : 'Önizleme'}</span>
        {review ? (
          <div className="review-head-actions">
            <button className="btn ghost" onClick={toggleFullscreen} title="Tam ekran">
              <Maximize2 size={14} /> Tam ekran
            </button>
            <button className="btn ghost" onClick={exitReview} title="Çık (Esc)">
              <X size={14} /> Kapat
            </button>
          </div>
        ) : (
          <div className="format-bar">
            <div className="seg" role="radiogroup" aria-label="En boy oranı">
              {ASPECTS.map((a) => (
                <button
                  key={a.id}
                  role="radio"
                  aria-checked={aspect === a.id}
                  className={aspect === a.id ? 'on' : ''}
                  title={a.hint}
                  onClick={() => st().setAspect(a.id)}
                >
                  {a.label}
                </button>
              ))}
            </div>
            <button
              className={`seg-toggle${safeZones ? ' on' : ''}`}
              onClick={() => useUiStore.getState().toggleSafeZones()}
              disabled={aspect !== '9:16'}
              title="Güvenli alan: Reels / TikTok / Shorts arayüzünün videoyu kapattığı bölgeler"
            >
              <ShieldCheck size={13} /> Güvenli alan
            </button>
            <div className="seg" role="radiogroup" aria-label="Sığdırma">
              <button className={fit === 'fill' ? 'on' : ''} onClick={() => st().setFit('fill')} title="Kırparak tuvali doldur">
                Doldur
              </button>
              <button className={fit === 'fit' ? 'on' : ''} onClick={() => st().setFit('fit')} title="Tamamı görünsün (siyah bantlar)">
                Sığdır
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="review-body">
        <div className="review-main">
          <div className="monitor-stage">
            <div className="monitor-frame" style={{ '--ar': aspectValue(aspect) } as React.CSSProperties}>
              <video ref={videoRef} playsInline preload="auto" style={{ objectFit: fit === 'fill' ? 'cover' : 'contain' }} />
              {/* Motor tarafından kare başına güncellenen derecelendirme / geçiş katmanları */}
              <div className="grade-temp" />
              <div className="grade-vig" />
              <div className="flash-layer" />
              <OverlayLayer />
              <TextLayer onMiss={overlayPointerDown} />
              {safeZones && aspect === '9:16' && <SafeZones />}
              <ProgramHud />
              {!hasClips && (
                <div className="monitor-empty">
                  <p>Başlamak için Medya'dan bir video ekle.</p>
                </div>
              )}
            </div>
          </div>

          <ProgramScrubBar />

          <div className="transport">
            <div className="timecode">
              <CurrentTimecode />
              <span className="tc-sep">/</span>
              <span className="tc-total">{formatTimecode(total, fps)}</span>
            </div>

            <div className="transport-buttons">
              <button className="btn icon ghost" title="In işaretle (I)" disabled={!hasClips} onClick={() => st().markIn()}>
                <span className="mark-glyph">{'{'}</span>
              </button>
              <button className="btn icon ghost" title="Out işaretle (O)" disabled={!hasClips} onClick={() => st().markOut()}>
                <span className="mark-glyph">{'}'}</span>
              </button>
              <button className="btn icon ghost" title="Önceki kesme (↑)" disabled={!hasClips} onClick={() => st().goToEdit(-1)}>
                <ChevronFirst size={16} />
              </button>
              <button className="btn ghost frame-btn" title="1 kare geri (←)" disabled={!hasClips} onClick={() => st().stepFrames(-1)}>
                −1f
              </button>
              <button className="btn play-btn" title="Oynat / Durdur (Space)" disabled={!hasClips} onClick={() => st().togglePlay()}>
                {isPlaying ? <Pause size={18} /> : <Play size={18} />}
              </button>
              <button className="btn ghost frame-btn" title="1 kare ileri (→)" disabled={!hasClips} onClick={() => st().stepFrames(1)}>
                +1f
              </button>
              <button className="btn icon ghost" title="Sonraki kesme (↓)" disabled={!hasClips} onClick={() => st().goToEdit(1)}>
                <ChevronLast size={16} />
              </button>
              <button className="btn icon ghost" title="In → Out izle (Shift+Space)" disabled={!hasClips} onClick={() => st().playInOut()}>
                <Braces size={15} />
              </button>
              <button
                className={`btn icon ghost toggle${loop ? ' on' : ''}`}
                title="Döngü (⌘L)"
                onClick={() => st().toggleLoop()}
              >
                <Repeat size={15} />
              </button>
            </div>

            <div className="transport-right">
              <button className="btn ghost" title="Seçili klibi izle (/)" disabled={!hasClips} onClick={() => st().playClip()}>
                <Eye size={14} /> Klibi izle
              </button>
              <button
                className={`btn ghost toggle${bypass ? ' on warn' : ''}`}
                title="Hız efektini kapat/aç — orijinal ile karşılaştır (\)"
                onClick={() => st().toggleBypassSpeed()}
              >
                A/B
              </button>
              {review ? (
                <button className="btn icon ghost" title="İzleme modundan çık (Esc)" onClick={exitReview}>
                  <Minimize2 size={15} />
                </button>
              ) : (
                <button className="btn icon ghost" title="İzleme modu (⌘F)" disabled={!hasClips} onClick={() => st().setReviewMode(true)}>
                  <ScanEye size={15} />
                </button>
              )}
            </div>
          </div>
        </div>

        {review && <ReviewClipStrip />}
      </div>
    </section>
  );
}
