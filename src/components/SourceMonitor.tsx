import { useCallback, useEffect, useRef, useState } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { ArrowDownToLine, Braces, ListEnd, Pause, Play } from 'lucide-react';
import { useProjectStore } from '../store/useProjectStore';
import { sourceController } from '../lib/sourceController';
import { formatShort, formatTimecode } from '../utils/time';

/**
 * Kaynak monitör (Premiere "Source Monitor"): ham medyayı izle, In/Out işaretle,
 * timeline'a ekle. Kendi <video> elemanı ve kendi oynatma döngüsü vardır.
 */
export function SourceMonitor() {
  const media = useProjectStore((s) => s.media.find((m) => m.id === s.sourceMediaId) ?? null);
  const setMarks = useProjectStore((s) => s.setMediaMarks);
  const addToTimeline = useProjectStore((s) => s.addMediaToTimeline);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const stateRef = useRef({ rate: 1, playing: false, rangeEnd: null as number | null, raf: 0, last: 0 });

  const fps = media?.fps ?? 30;
  const duration = media?.duration ?? 0;
  const markIn = media?.markIn ?? null;
  const markOut = media?.markOut ?? null;

  const stopLoop = () => {
    cancelAnimationFrame(stateRef.current.raf);
    stateRef.current.raf = 0;
  };

  const stop = useCallback(() => {
    const v = videoRef.current;
    stopLoop();
    v?.pause();
    stateRef.current.playing = false;
    stateRef.current.rate = 1;
    stateRef.current.rangeEnd = null;
    setPlaying(false);
    setRate(1);
    if (v) setTime(v.currentTime);
  }, []);

  /** rAF: ileri oynatmada yalnızca okur; geri shuttle'da seek eder. */
  const loop = useCallback((ts: number) => {
    const v = videoRef.current;
    const st = stateRef.current;
    if (!v || !st.playing) return;
    const dt = st.last ? Math.min(0.25, (ts - st.last) / 1000) : 0;
    st.last = ts;
    if (st.rate < 0) {
      const t = v.currentTime + st.rate * dt;
      if (t <= 0) {
        v.currentTime = 0;
        stop();
        return;
      }
      if (!v.seeking) v.currentTime = t;
      setTime(t);
    } else {
      setTime(v.currentTime);
      if (st.rangeEnd !== null && v.currentTime >= st.rangeEnd) {
        v.currentTime = st.rangeEnd;
        stop();
        return;
      }
      if (v.ended) {
        stop();
        return;
      }
    }
    st.raf = requestAnimationFrame(loop);
  }, [stop]);

  const start = useCallback(
    (r: number, rangeEnd: number | null = null) => {
      const v = videoRef.current;
      if (!v || !media) return;
      const st = stateRef.current;
      st.rate = r;
      st.playing = true;
      st.rangeEnd = rangeEnd;
      st.last = 0;
      setRate(r);
      setPlaying(true);
      if (r > 0) {
        if (v.currentTime >= duration - 0.05) v.currentTime = 0;
        v.playbackRate = Math.min(16, r);
        v.play().catch(() => stop());
      } else {
        v.pause();
      }
      if (!st.raf) st.raf = requestAnimationFrame(loop);
    },
    [media, duration, loop, stop],
  );

  const seek = (t: number) => {
    const v = videoRef.current;
    if (!v) return;
    const c = Math.max(0, Math.min(duration, t));
    v.currentTime = c;
    setTime(c);
  };

  // Kaynak değişince sıfırla.
  useEffect(() => {
    stop();
    setTime(media?.markIn ?? 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media?.id]);

  useEffect(() => () => stopLoop(), []);

  // Klavye denetleyicisini kaydet.
  useEffect(() => {
    if (!media) {
      sourceController.current = null;
      return;
    }
    const v = () => videoRef.current;
    sourceController.current = {
      togglePlay: () => (stateRef.current.playing ? stop() : start(1)),
      shuttle: (key) => {
        const st = stateRef.current;
        if (key === 'K') return stop();
        const dir = key === 'L' ? 1 : -1;
        const r = !st.playing || Math.sign(st.rate) !== dir ? dir : Math.max(-8, Math.min(8, st.rate * 2));
        start(r);
      },
      step: (frames) => {
        stop();
        const cur = v()?.currentTime ?? 0;
        seek((Math.round(cur * fps) + frames) / fps);
      },
      markIn: () => {
        const t = v()?.currentTime ?? 0;
        setMarks(media.id, t, markOut !== null && markOut <= t ? null : markOut);
      },
      markOut: () => {
        const t = v()?.currentTime ?? 0;
        setMarks(media.id, markIn !== null && markIn >= t ? null : markIn, t);
      },
      clearMarks: () => setMarks(media.id, null, null),
      playInOut: () => {
        stop();
        seek(markIn ?? 0);
        start(1, markOut ?? null);
      },
      insertAtPlayhead: () => {
        const s = useProjectStore.getState();
        addToTimeline(media.id, { at: s.currentTime, split: true, useMarks: true });
      },
      appendToEnd: () => addToTimeline(media.id, { useMarks: true }),
    };
    return () => {
      sourceController.current = null;
    };
  });

  const timeAtX = (clientX: number) => {
    const r = barRef.current?.getBoundingClientRect();
    if (!r || duration <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * duration;
  };

  const onBarPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !media) return;
    stop();
    seek(timeAtX(e.clientX));
    const move = (ev: PointerEvent) => seek(timeAtX(ev.clientX));
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const pct = (t: number) => `${duration > 0 ? (t / duration) * 100 : 0}%`;
  const ctl = sourceController;

  if (!media) {
    return (
      <div className="monitor-empty-state">
        <p>Kaynak monitör boş.</p>
        <span>Proje panelinde bir medyaya çift tıklayın veya buraya sürükleyin.</span>
      </div>
    );
  }

  const inOutDur = (markOut ?? duration) - (markIn ?? 0);

  return (
    <div className="source-monitor">
      <div className="monitor-stage">
        <div className="monitor-frame">
          <video
            ref={videoRef}
            src={convertFileSrc(media.filePath)}
            preload="auto"
            playsInline
            onClick={() => ctl.current?.togglePlay()}
            onLoadedMetadata={(e) => {
              e.currentTarget.currentTime = media.markIn ?? 0;
            }}
          />
          <div className="hud tl">{media.name}</div>
          {playing && rate !== 1 && <div className="hud tr shuttle">{rate < 0 ? `◀◀ ${-rate}×` : `▶▶ ${rate}×`}</div>}
        </div>
      </div>

      <div className="scrub-bar" ref={barRef} onPointerDown={onBarPointerDown}>
        {(markIn !== null || markOut !== null) && (
          <div className="scrub-range" style={{ left: pct(markIn ?? 0), width: pct(inOutDur) }} />
        )}
        <div className="scrub-head" style={{ left: pct(time) }} />
      </div>

      <div className="transport compact">
        <div className="timecode">
          <span className="tc-current">{formatTimecode(time, fps)}</span>
        </div>
        <div className="transport-buttons">
          <button className="btn icon ghost" title="In işaretle (I)" onClick={() => ctl.current?.markIn()}>
            <span className="mark-glyph">{'{'}</span>
          </button>
          <button className="btn icon ghost" title="Out işaretle (O)" onClick={() => ctl.current?.markOut()}>
            <span className="mark-glyph">{'}'}</span>
          </button>
          <button className="btn ghost frame-btn" title="1 kare geri (←)" onClick={() => ctl.current?.step(-1)}>
            −1f
          </button>
          <button className="btn play-btn" title="Oynat / Durdur (Space)" onClick={() => ctl.current?.togglePlay()}>
            {playing ? <Pause size={18} /> : <Play size={18} />}
          </button>
          <button className="btn ghost frame-btn" title="1 kare ileri (→)" onClick={() => ctl.current?.step(1)}>
            +1f
          </button>
          <button className="btn icon ghost" title="In → Out izle (Shift+Space)" onClick={() => ctl.current?.playInOut()}>
            <Braces size={15} />
          </button>
        </div>
        <div className="transport-right">
          <span className="inout-dur mono" title="In–Out süresi">
            {formatShort(inOutDur)}
          </span>
          <button className="btn icon ghost" title="Playhead'e ekle (,)" onClick={() => ctl.current?.insertAtPlayhead()}>
            <ArrowDownToLine size={15} />
          </button>
          <button className="btn icon ghost" title="Timeline sonuna ekle (.)" onClick={() => ctl.current?.appendToEnd()}>
            <ListEnd size={15} />
          </button>
        </div>
      </div>
    </div>
  );
}
