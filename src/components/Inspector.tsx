import { Gauge, Trash2, Volume2 } from 'lucide-react';
import { useProjectStore } from '../store/useProjectStore';
import { clipDuration, formatTimecode, layoutClips } from '../utils/time';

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

export function Inspector() {
  const clips = useProjectStore((s) => s.clips);
  const selectedClipId = useProjectStore((s) => s.selectedClipId);
  const media = useProjectStore((s) => s.media);
  const removeClip = useProjectStore((s) => s.removeClip);

  const item = layoutClips(clips).find((c) => c.clip.id === selectedClipId);

  if (!item) {
    return (
      <aside className="panel inspector">
        <div className="panel-header">
          <span>Inspector</span>
        </div>
        <div className="insp-empty">Özelliklerini görmek için timeline'da bir klip seçin.</div>
      </aside>
    );
  }

  const { clip, start, end } = item;
  const fps = clip.fps;
  const src = media.find((m) => m.id === clip.mediaId);

  return (
    <aside className="panel inspector">
      <div className="panel-header">
        <span>Inspector</span>
      </div>

      <div className="insp-body">
        <div className="insp-title" title={clip.filePath}>
          {clip.name}
        </div>

        <div className="insp-section">
          <div className="insp-section-title">Klip</div>
          <Row label="Kaynak giriş" value={`${clip.sourceIn.toFixed(3)} s`} mono />
          <Row label="Kaynak çıkış" value={`${clip.sourceOut.toFixed(3)} s`} mono />
          <Row label="Süre" value={`${clipDuration(clip).toFixed(3)} s`} mono />
          <Row label="Timeline başlangıç" value={formatTimecode(start, fps)} mono />
          <Row label="Timeline bitiş" value={formatTimecode(end, fps)} mono />
        </div>

        <div className="insp-section">
          <div className="insp-section-title">Kaynak Medya</div>
          {src && <Row label="Çözünürlük" value={`${src.width}×${src.height}`} />}
          <Row label="Kare hızı" value={`${Math.round(fps * 1000) / 1000} fps`} />
          <Row label="Kaynak süresi" value={`${clip.mediaDuration.toFixed(2)} s`} />
          <Row label="Ses" value={clip.hasAudio ? 'Var' : 'Yok (sessiz)'} />
          <Row label="Dosya" value={clip.filePath} />
        </div>

        <div className="insp-section">
          <div className="insp-section-title">
            Hız &amp; Ses <span className="soon">yakında</span>
          </div>
          <label className="insp-control">
            <span>
              <Gauge size={13} /> Hız
            </span>
            <input type="range" min={25} max={400} defaultValue={100} disabled />
            <span className="mono">100%</span>
          </label>
          <label className="insp-control">
            <span>
              <Volume2 size={13} /> Ses
            </span>
            <input type="range" min={0} max={200} defaultValue={100} disabled />
            <span className="mono">0 dB</span>
          </label>
        </div>

        <button className="btn danger full" onClick={() => removeClip(clip.id)}>
          <Trash2 size={14} /> Klibi sil
        </button>
      </div>
    </aside>
  );
}
