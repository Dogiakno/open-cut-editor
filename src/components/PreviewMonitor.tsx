import type { RefObject } from 'react';
import { Pause, Play, Scissors, SkipBack, SkipForward } from 'lucide-react';
import { useProjectStore } from '../store/useProjectStore';
import { formatTimecode, totalDuration } from '../utils/time';

interface Props {
  videoRef: RefObject<HTMLVideoElement | null>;
}

/** Yalnızca bu küçük bileşen her karede yeniden çizilir. */
function CurrentTimecode() {
  const currentTime = useProjectStore((s) => s.currentTime);
  const fps = useProjectStore((s) => s.projectFps());
  return <span className="tc-current">{formatTimecode(currentTime, fps)}</span>;
}

export function PreviewMonitor({ videoRef }: Props) {
  const isPlaying = useProjectStore((s) => s.isPlaying);
  const hasClips = useProjectStore((s) => s.clips.length > 0);
  const total = useProjectStore((s) => totalDuration(s.clips));
  const fps = useProjectStore((s) => s.projectFps());
  const togglePlay = useProjectStore((s) => s.togglePlay);
  const stepFrames = useProjectStore((s) => s.stepFrames);
  const seek = useProjectStore((s) => s.seek);
  const setIsPlaying = useProjectStore((s) => s.setIsPlaying);
  const split = useProjectStore((s) => s.splitAtCurrentTime);

  return (
    <section className="panel monitor">
      <div className="panel-header">
        <span>Timeline Önizleme</span>
        <span className="panel-sub">{Math.round(fps * 100) / 100} fps</span>
      </div>

      <div className="monitor-stage">
        <div className="monitor-frame">
          <video ref={videoRef} playsInline preload="auto" onClick={togglePlay} />
          {!hasClips && (
            <div className="monitor-empty">
              <p>Önizleme için Media Pool'dan timeline'a klip ekleyin.</p>
            </div>
          )}
        </div>
      </div>

      <div className="transport">
        <div className="timecode">
          <CurrentTimecode />
          <span className="tc-sep">/</span>
          <span className="tc-total">{formatTimecode(total, fps)}</span>
        </div>

        <div className="transport-buttons">
          <button
            className="btn icon ghost"
            title="Başa git (Home)"
            disabled={!hasClips}
            onClick={() => {
              setIsPlaying(false);
              seek(0);
            }}
          >
            <SkipBack size={16} />
          </button>
          <button className="btn ghost frame-btn" title="1 kare geri (←)" disabled={!hasClips} onClick={() => stepFrames(-1)}>
            −1f
          </button>
          <button className="btn play-btn" title="Oynat / Durdur (Space)" disabled={!hasClips} onClick={togglePlay}>
            {isPlaying ? <Pause size={18} /> : <Play size={18} />}
          </button>
          <button className="btn ghost frame-btn" title="1 kare ileri (→)" disabled={!hasClips} onClick={() => stepFrames(1)}>
            +1f
          </button>
          <button
            className="btn icon ghost"
            title="Sona git (End)"
            disabled={!hasClips}
            onClick={() => {
              setIsPlaying(false);
              seek(total);
            }}
          >
            <SkipForward size={16} />
          </button>
        </div>

        <div className="transport-right">
          <button className="btn ghost" title="Playhead konumunda kes (B)" disabled={!hasClips} onClick={split}>
            <Scissors size={14} /> Kes
          </button>
        </div>
      </div>
    </section>
  );
}
