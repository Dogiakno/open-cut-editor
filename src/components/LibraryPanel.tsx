import { useEffect, useRef, useState } from 'react';
import { mediaSrc } from "../lib/media";
import { FileDown, FileUp, Film, FolderPlus, Layers, Music, Pause, Play, Plus, Search, Sparkles, Type, VolumeX } from 'lucide-react';
import { useProjectStore, type LibraryTab, type MediaItem } from '../store/useProjectStore';
import { useUiStore } from '../store/useUiStore';
import { importMedia } from '../lib/importMedia';
import { exportSrt, importSrt } from '../lib/captions';
import { formatShort } from '../utils/time';
import { SFX_CATEGORIES, SFX_LIBRARY, sfxPath, type SfxEntry } from '../data/sfx';
import { LOOKS, cssFilterFor } from '../data/looks';
import { TEXT_STYLES, drawText, type TextStyleId } from '../data/text';

const TABS: { id: LibraryTab; label: string; icon: typeof Film }[] = [
  { id: 'media', label: 'Medya', icon: Film },
  { id: 'audio', label: 'Ses', icon: Music },
  { id: 'effects', label: 'Efektler', icon: Sparkles },
  { id: 'text', label: 'Metin', icon: Type },
];

export function LibraryPanel() {
  const tab = useProjectStore((s) => s.libraryTab);
  const setTab = useProjectStore((s) => s.setLibraryTab);
  const active = useProjectStore((s) => s.activePanel === 'project');

  return (
    <aside className={`panel library${active ? ' active' : ''}`} onPointerDown={() => useProjectStore.getState().setActivePanel('project')}>
      <nav className="rail" aria-label="Kütüphane">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button key={id} className={`rail-btn${tab === id ? ' active' : ''}`} onClick={() => setTab(id)} title={label}>
            <Icon size={19} />
            <span>{label}</span>
          </button>
        ))}
      </nav>
      <div className="library-content">
        {tab === 'media' && <MediaTab />}
        {tab === 'audio' && <AudioTab />}
        {tab === 'effects' && <EffectsTab />}
        {tab === 'text' && <TextTab />}
      </div>
    </aside>
  );
}

/* ================================ Medya ================================ */

const DRAG_THRESHOLD = 5;

type DropTarget = { time: number | null; overSource: boolean; overlay: boolean; track?: number };

/** Bırakma hedefi: kaynak monitörü, V1 izi, V2 katman izi veya önizleme tuvali (= katman). */
function dropTargetAt(x: number, y: number): DropTarget {
  const el = document.elementFromPoint(x, y) as HTMLElement | null;
  if (el?.closest('[data-drop="source"]')) return { time: null, overSource: true, overlay: false };
  if (el?.closest('.program .monitor-frame')) return { time: useProjectStore.getState().currentTime, overSource: false, overlay: true };
  const content = el?.closest<HTMLElement>('.timeline-content');
  if (!content) return { time: null, overSource: false, overlay: false };
  const r = content.getBoundingClientRect();
  const time = Math.max(0, (x - r.left) / useProjectStore.getState().zoom);
  const lane = el?.closest<HTMLElement>('[data-lane="overlay"]');
  return { time, overSource: false, overlay: !!lane, track: lane ? Number(lane.dataset.track) : undefined };
}

/** Pointer tabanlı sürükleme (HTML5 DnD yerine — Tauri'nin dosya bırakma özelliğiyle çakışmaz). */
function startMediaDrag(e: React.PointerEvent, m: MediaItem) {
  if (e.button !== 0) return;
  const sx = e.clientX;
  const sy = e.clientY;
  let dragging = false;
  const ui = useUiStore.getState();
  const move = (ev: PointerEvent) => {
    if (!dragging && Math.hypot(ev.clientX - sx, ev.clientY - sy) < DRAG_THRESHOLD) return;
    dragging = true;
    document.body.classList.add('is-dragging');
    const t = dropTargetAt(ev.clientX, ev.clientY);
    ui.setMediaDrag({
      mediaId: m.id,
      name: m.name,
      x: ev.clientX,
      y: ev.clientY,
      dropTime: t.overlay ? null : t.time,
      overSource: t.overSource,
    });
  };
  const up = (ev: PointerEvent) => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    document.body.classList.remove('is-dragging');
    ui.setMediaDrag(null);
    if (!dragging) return;
    const t = dropTargetAt(ev.clientX, ev.clientY);
    const s = useProjectStore.getState();
    if (t.overSource) s.openInSource(m.id);
    else if (t.overlay && t.time !== null) s.addOverlay(m.id, t.time, t.track);
    else if (t.time !== null) s.addMediaToTimeline(m.id, { at: t.time, useMarks: true });
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

function MediaTab() {
  const media = useProjectStore((s) => s.media);
  const selectedMediaId = useProjectStore((s) => s.selectedMediaId);
  const st = useProjectStore.getState;
  const [query, setQuery] = useState('');
  const filtered = query ? media.filter((m) => m.name.toLocaleLowerCase('tr').includes(query.toLocaleLowerCase('tr'))) : media;

  return (
    <>
      <div className="lib-head">
        <h3>Medya</h3>
        <button className="btn ghost" onClick={() => void importMedia()}>
          <FolderPlus size={15} /> İçe aktar
        </button>
      </div>
      {media.length === 0 ? (
        <button className="empty-drop" onClick={() => void importMedia()}>
          <FolderPlus size={28} />
          <strong>Videolarını ekle</strong>
          <span>Tıkla veya dosyaları pencereye sürükle</span>
        </button>
      ) : (
        <>
          <div className="search">
            <Search size={13} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Medyada ara…" aria-label="Medya ara" />
          </div>
          <div className="media-grid">
            {filtered.map((m) => (
              <div
                key={m.id}
                className={`media-card${m.id === selectedMediaId ? ' selected' : ''}`}
                onPointerDown={(e) => {
                  st().selectMedia(m.id);
                  startMediaDrag(e, m);
                }}
                onDoubleClick={() => st().openInSource(m.id)}
                title={`${m.name}\n${m.width}×${m.height} · ${Math.round(m.fps * 100) / 100} fps\nÇift tıkla: kaynakta aç · Sürükle: timeline'a ekle`}
              >
                <div className="media-thumb">
                  <video src={`${mediaSrc(m.filePath)}#t=0.5`} preload="metadata" muted playsInline />
                  <span className="media-duration">{formatShort(m.duration)}</span>
                  {!m.hasAudio && (
                    <span className="media-badge" title="Ses yok">
                      <VolumeX size={10} />
                    </span>
                  )}
                  <button
                    className="card-add"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => st().addMediaToTimeline(m.id, { useMarks: true })}
                    title="Timeline sonuna ekle"
                  >
                    <Plus size={15} />
                  </button>
                  <button
                    className="card-add layer"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => st().addOverlay(m.id)}
                    title="Video üstüne katman olarak ekle (playhead konumuna)"
                  >
                    <Layers size={14} />
                  </button>
                </div>
                <div className="media-card-name">{m.name}</div>
                <div className="media-card-meta">
                  {m.width}×{m.height} · {Math.round(m.fps)} fps
                </div>
              </div>
            ))}
          </div>
          {filtered.length === 0 && <div className="lib-empty">“{query}” bulunamadı</div>}
        </>
      )}
    </>
  );
}

/* ================================= Ses ================================= */

/** Tek bir önizleme oynatıcısı: aynı anda tek ses çalar. */
function usePreviewPlayer() {
  const ref = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  useEffect(() => () => ref.current?.pause(), []);
  const toggle = async (id: string, path: string) => {
    if (!ref.current) {
      ref.current = new Audio();
      ref.current.onended = () => setPlaying(null);
    }
    const a = ref.current;
    if (playing === id) {
      a.pause();
      setPlaying(null);
      return;
    }
    a.src = mediaSrc(path);
    a.currentTime = 0;
    await a.play().catch(() => {});
    setPlaying(id);
  };
  return { playing, toggle };
}

function AudioTab() {
  const assets = useProjectStore((s) => s.audioAssets);
  const st = useProjectStore.getState;
  const { playing, toggle } = usePreviewPlayer();
  const [cat, setCat] = useState<string>('Tümü');

  const addSfx = async (e: SfxEntry) => {
    const filePath = await sfxPath(e);
    st().addAudio({ name: e.name, kind: 'sfx', filePath, duration: e.duration, mediaDuration: e.duration, volume: 0.8 });
  };

  const list = cat === 'Tümü' ? SFX_LIBRARY : SFX_LIBRARY.filter((s) => s.category === cat);

  return (
    <>
      <div className="lib-head">
        <h3>Ses</h3>
        <button className="btn ghost" onClick={() => void importMedia('audio')}>
          <FolderPlus size={15} /> Müzik ekle
        </button>
      </div>

      {assets.length > 0 && (
        <section className="lib-section">
          <h4>Müziklerim</h4>
          {assets.map((a) => (
            <div key={a.id} className="sound-row">
              <button className="sound-play" onClick={() => void toggle(a.id, a.filePath)} title="Dinle">
                {playing === a.id ? <Pause size={13} /> : <Play size={13} />}
              </button>
              <div className="sound-info">
                <span className="sound-name">{a.name}</span>
                <span className="sound-meta mono">{formatShort(a.duration)}</span>
              </div>
              <button
                className="btn icon ghost"
                title="Playhead konumuna ekle"
                onClick={() =>
                  st().addAudio({ name: a.name, kind: 'music', filePath: a.filePath, duration: a.duration, mediaDuration: a.duration, volume: 0.6 })
                }
              >
                <Plus size={15} />
              </button>
            </div>
          ))}
        </section>
      )}

      <section className="lib-section">
        <h4>Ses Efektleri</h4>
        <div className="chip-row">
          {['Tümü', ...SFX_CATEGORIES].map((c) => (
            <button key={c} className={`chip${cat === c ? ' active' : ''}`} onClick={() => setCat(c)}>
              {c}
            </button>
          ))}
        </div>
        {list.map((e) => (
          <div key={e.id} className="sound-row">
            <button
              className={`sound-play${playing === e.id ? ' on' : ''}`}
              onClick={() => void sfxPath(e).then((p) => toggle(e.id, p))}
              title="Dinle"
            >
              {playing === e.id ? <Pause size={13} /> : <Play size={13} />}
            </button>
            <div className="sound-info">
              <span className="sound-name">{e.name}</span>
              <span className="sound-meta">
                {e.category} · <span className="mono">{e.duration.toFixed(1)}s</span>
              </span>
            </div>
            <button className="btn icon ghost" title="Playhead konumuna ekle" onClick={() => void addSfx(e)}>
              <Plus size={15} />
            </button>
          </div>
        ))}
        <p className="lib-note">Tüm efektler uygulamayla birlikte üretilmiştir — telifsiz, istediğin yerde kullan.</p>
      </section>
    </>
  );
}

/* =============================== Efektler =============================== */

function EffectsTab() {
  const clip = useProjectStore((s) => s.clips.find((c) => c.id === s.selectedClipId) ?? null);
  const hasClips = useProjectStore((s) => s.clips.length > 0);
  const st = useProjectStore.getState;
  const thumbSrc = clip ? `${mediaSrc(clip.filePath)}#t=${(clip.sourceIn + 0.3).toFixed(2)}` : null;

  return (
    <>
      <div className="lib-head">
        <h3>Filtreler</h3>
        {clip && clip.filter !== 'none' && hasClips && (
          <button className="btn ghost" onClick={() => st().applyLookToAll(clip.filter)} title="Bu filtreyi tüm kliplere uygula">
            Tümüne uygula
          </button>
        )}
      </div>
      {!clip && <div className="lib-hint">Filtre uygulamak için timeline'da bir klip seç.</div>}
      <div className={`look-grid${clip ? '' : ' disabled'}`}>
        {LOOKS.map((l) => (
          <button
            key={l.id}
            className={`look-card${clip?.filter === l.id ? ' active' : ''}`}
            disabled={!clip}
            onClick={() => clip && st().setClipProps(clip.id, { filter: l.id })}
          >
            <div className="look-thumb">
              {thumbSrc ? (
                <video src={thumbSrc} preload="metadata" muted playsInline style={{ filter: cssFilterFor({ filter: l.id, brightness: 0, contrast: 1, saturation: 1 }) }} />
              ) : (
                <div className="look-sample" style={{ filter: l.css }} />
              )}
            </div>
            <span>{l.name}</span>
          </button>
        ))}
      </div>
      <p className="lib-note">Parlaklık, kontrast, doygunluk ve solma ayarları sağdaki Düzenle panelinde.</p>
    </>
  );
}

/* ================================ Metin ================================ */

function TextStylePreview({ style }: { style: TextStyleId }) {
  const ref = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    const W = 150;
    const H = 84;
    c.width = W * dpr;
    c.height = H * dpr;
    const ctx = c.getContext('2d')!;
    ctx.scale(dpr, dpr);
    const preset = TEXT_STYLES.find((t) => t.id === style)!;
    drawText(ctx, { id: 'p', text: preset.name, start: 0, duration: 1, style, x: 0.5, y: 0.5, size: 0.26, color: preset.color }, W, H);
  }, [style]);
  return <canvas ref={ref} style={{ width: 150, height: 84 }} />;
}

function TextTab() {
  const hasClips = useProjectStore((s) => s.clips.length > 0);
  const st = useProjectStore.getState;
  return (
    <>
      <div className="lib-head">
        <h3>Metin</h3>
      </div>
      <div className="srt-row">
        <button className="btn ghost" onClick={() => void importSrt()} title="SRT / WebVTT altyazılarını Altyazı stilinde metinlere çevir">
          <FileUp size={14} /> Altyazı içe aktar
        </button>
        <button className="btn ghost" onClick={() => void exportSrt()} title="Altyazı stilindeki metinleri .srt olarak kaydet">
          <FileDown size={14} /> SRT dışa aktar
        </button>
      </div>
      {!hasClips && <div className="lib-hint">Metin eklemeden önce timeline'a bir video ekle.</div>}
      <div className="text-grid">
        {TEXT_STYLES.map((t) => (
          <button key={t.id} className="text-card" disabled={!hasClips} onClick={() => st().addText(t.id)} title={`${t.name} metni ekle`}>
            <TextStylePreview style={t.id} />
          </button>
        ))}
      </div>
      <p className="lib-note">Metin playhead konumuna eklenir. Önizlemede sürükleyerek taşı, sağ panelden düzenle.</p>
    </>
  );
}
