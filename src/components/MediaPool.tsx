import { convertFileSrc } from '@tauri-apps/api/core';
import { Film, FolderPlus, Plus, VolumeX } from 'lucide-react';
import { useProjectStore } from '../store/useProjectStore';
import { importMedia } from '../lib/importMedia';
import { formatShort } from '../utils/time';

export function MediaPool() {
  const media = useProjectStore((s) => s.media);
  const selectedMediaId = useProjectStore((s) => s.selectedMediaId);
  const selectMedia = useProjectStore((s) => s.selectMedia);
  const addMediaToTimeline = useProjectStore((s) => s.addMediaToTimeline);

  return (
    <aside className="panel media-pool">
      <div className="panel-header">
        <span>Media Pool</span>
        <span className="panel-count">{media.length}</span>
      </div>

      {media.length === 0 ? (
        <button className="empty-drop" onClick={() => void importMedia()}>
          <FolderPlus size={26} />
          <strong>Medya içe aktar</strong>
          <span>MP4, MOV, MKV, WEBM</span>
        </button>
      ) : (
        <ul className="media-list">
          {media.map((m) => (
            <li
              key={m.id}
              className={`media-item${m.id === selectedMediaId ? ' selected' : ''}`}
              onClick={() => selectMedia(m.id)}
              onDoubleClick={() => addMediaToTimeline(m.id)}
              title={`${m.filePath}\nÇift tıkla: timeline'a ekle`}
            >
              <div className="media-thumb">
                <video src={`${convertFileSrc(m.filePath)}#t=0.5`} preload="metadata" muted playsInline />
                <span className="media-duration">{formatShort(m.duration)}</span>
              </div>
              <div className="media-info">
                <div className="media-name">
                  <Film size={12} />
                  <span>{m.name}</span>
                </div>
                <div className="media-meta">
                  <span>
                    {m.width}×{m.height}
                  </span>
                  <span>{Number.isInteger(m.fps) ? m.fps : m.fps.toFixed(2)} fps</span>
                  {!m.hasAudio && (
                    <span className="muted-badge" title="Ses kanalı yok">
                      <VolumeX size={11} />
                    </span>
                  )}
                </div>
              </div>
              <button
                className="btn icon add-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  addMediaToTimeline(m.id);
                }}
                title="Timeline'a ekle"
              >
                <Plus size={15} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
