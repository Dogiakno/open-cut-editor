import { useEffect, type RefObject } from 'react';
import { mediaSrc } from "../lib/media";
import { useProjectStore, type TimelineClip } from '../store/useProjectStore';
import { layoutClips, locateTime, toTimeline, totalDuration } from '../utils/time';
import { cssFilterFor } from '../data/looks';
import { audioFadeGain } from '../lib/audioFx';
import { temperatureGains, transitionsFor, visualAt, type Transitions } from '../lib/visual';

/** WebKit/Chromium'un desteklediği playbackRate aralığı. */
const MIN_RATE = 0.0625;
const MAX_RATE = 16;

/**
 * Program monitörü oynatma motoru.
 *
 * Kurallar:
 *  - İleri oynatmada `<video>.currentTime` üzerine ASLA yazılmaz; video kendi
 *    donanım hızlandırmalı oynatmasıyla akar. Klip hızı `playbackRate` ile uygulanır.
 *  - Playhead, `requestAnimationFrame` döngüsünde `<video>.currentTime`
 *    okunarak güncellenir (tek yönlü: video → store).
 *  - `<video>.currentTime` yalnızca açık seek isteklerinde (`seekToken`),
 *    başka bir dosyaya geçişte, döngü başına dönüşte ve geri shuttle (J) sırasında yazılır.
 *    (HTML video geri oynatamaz; J, birleştirilmiş seek'lerle yapılır.)
 */
export function usePlaybackEngine(videoRef: RefObject<HTMLVideoElement | null>) {
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const store = useProjectStore;
    let rafId = 0;
    let lastTs = 0;
    /** Şu anda <video>'ya yüklü olan klibin timeline indeksi. */
    let activeIndex = -1;
    let loading = false;
    let loadToken = 0;
    let currentSrc = '';
    let pendingSeek: number | null = null;

    const frameDur = () => 1 / store.getState().projectFps();

    /** Klibin hızını, shuttle hızını ve ses ayarlarını <video>'ya uygular. */
    const applyClipSettings = (clip: TimelineClip | undefined) => {
      const s = store.getState();
      if (!clip) return;
      const speed = s.bypassSpeed ? 1 : clip.speed;
      const shuttle = s.shuttleRate > 0 ? s.shuttleRate : 1;
      const rate = Math.min(MAX_RATE, Math.max(MIN_RATE, speed * shuttle));
      if (Math.abs(video.playbackRate - rate) > 1e-3) video.playbackRate = rate;
      // Ses perdesini koru (hızlandırılmış klip "sincap sesi" olmasın), export'taki atempo ile aynı.
      video.preservesPitch = true;
      const filter = cssFilterFor(clip);
      if (video.style.filter !== filter) video.style.filter = filter;
      applyFade(s.currentTime);
    };

    // Geçiş tablosu kliplere göre önbelleklenir (her karede yeniden hesaplanmaz).
    let trCacheClips: TimelineClip[] | null = null;
    let trCache: Transitions[] = [];
    const transitions = (clips: TimelineClip[]) => {
      if (clips !== trCacheClips) {
        trCacheClips = clips;
        trCache = transitionsFor(layoutClips(clips));
      }
      return trCache;
    };
    const frame = video.parentElement;
    const layer = (cls: string) => frame?.querySelector<HTMLElement>(`.${cls}`) ?? null;
    const setStyle = (el: HTMLElement | null, prop: 'opacity' | 'transform' | 'background' | 'display', v: string) => {
      if (el && el.style[prop] !== v) el.style[prop] = v;
    };

    /**
     * Kare başına görsel durum: solma, siyah/flaş geçişleri, Ken Burns + zoom geçişi, sıcaklık, vinyet.
     * Hepsi `src/lib/visual.ts` üzerinden export ile aynı eğrileri kullanır.
     */
    const applyFade = (t: number) => {
      const s = store.getState();
      const item = layoutClips(s.clips)[activeIndex];
      const tr = item ? transitions(s.clips)[activeIndex] : undefined;
      const v = item && tr ? visualAt(item, tr, t - item.start) : { opacity: 1, flash: 0, scale: 1, shiftX: 0 };

      setStyle(video, 'opacity', v.opacity.toFixed(3));
      const transform =
        v.scale !== 1 || v.shiftX !== 0 ? `translateX(${(v.shiftX * 100).toFixed(3)}%) scale(${v.scale.toFixed(4)})` : '';
      setStyle(video, 'transform', transform);
      setStyle(layer('flash-layer'), 'opacity', v.flash.toFixed(3));

      const c = item?.clip;
      const [r, g, b] = temperatureGains(c?.temperature ?? 0);
      setStyle(layer('grade-temp'), 'display', c && c.temperature !== 0 ? 'block' : 'none');
      setStyle(layer('grade-temp'), 'background', `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`);
      const vig = c?.vignette ?? 0;
      setStyle(layer('grade-vig'), 'display', vig > 0 ? 'block' : 'none');
      setStyle(
        layer('grade-vig'),
        'background',
        `radial-gradient(ellipse at center, rgba(0,0,0,0) ${Math.round(70 - vig * 35)}%, rgba(0,0,0,${(vig * 0.85).toFixed(3)}) 100%)`,
      );

      // Ses yalnızca kullanıcı solmalarını izler (geçişler sesi kesmez; export'ta da öyle).
      let k = 1;
      if (item) {
        const { fadeIn, fadeOut } = item.clip;
        if (fadeIn > 0) k = Math.min(k, (t - item.start) / fadeIn);
        if (fadeOut > 0) k = Math.min(k, (item.end - t) / fadeOut);
        k = Math.max(0, Math.min(1, k));
      }
      const base = !item || s.audioMuted || s.shuttleRate < 0 ? 0 : item.clip.volume;
      const vol = base * k;
      if (Math.abs(video.volume - vol) > 1e-3) video.volume = vol;
    };

    const mainHasVoice = () => {
      const c = activeClip();
      return !!c && c.hasAudio && c.volume > 0 && !store.getState().audioMuted;
    };

    /* ---- A2 ses izi (efektler & müzik): her öğe için bir <audio> ---- */
    const laneEls = new Map<string, HTMLAudioElement>();
    const syncAudioLane = (forceRestart = false) => {
      const s = store.getState();
      const t = s.currentTime;
      const forward = s.isPlaying && s.shuttleRate === 1 && !s.audioMuted;
      const alive = new Set<string>();
      for (const a of s.audios) {
        alive.add(a.id);
        let el = laneEls.get(a.id);
        const src = mediaSrc(a.filePath);
        if (!el) {
          el = new Audio();
          el.preload = 'auto';
          laneEls.set(a.id, el);
        }
        if (el.dataset.src !== src) {
          el.dataset.src = src;
          el.src = src;
        }
        const active = forward && t >= a.start && t < a.start + a.duration;
        if (active) {
          // Ducking önizlemesi: ana izde sesli klip varken müzik kısılır (export'ta yan zincir sıkıştırma).
          const fade = audioFadeGain(a, t - a.start);
          const vol = (a.duck && mainHasVoice() ? a.volume * 0.4 : a.volume) * fade;
          if (Math.abs(el.volume - vol) > 1e-3) el.volume = vol;
          if (el.paused || forceRestart) {
            el.currentTime = a.sourceIn + (t - a.start);
            el.play().catch(() => {});
          }
        } else if (!el.paused) {
          el.pause();
        }
      }
      for (const [id, el] of laneEls) {
        if (!alive.has(id)) {
          el.pause();
          laneEls.delete(id);
        }
      }
    };

    const activeClip = () => store.getState().clips[activeIndex];

    const doSeek = (local: number) => {
      if (video.seeking) {
        pendingSeek = local;
        return;
      }
      pendingSeek = null;
      video.currentTime = local;
    };

    const onSeeked = () => {
      if (pendingSeek !== null) {
        const t = pendingSeek;
        pendingSeek = null;
        video.currentTime = t;
      }
    };

    /** Verilen timeline zamanındaki klibi yükler ve oraya seek eder. */
    const loadAt = (time: number, autoplay: boolean) => {
      const { clips } = store.getState();
      const loc = locateTime(clips, time, frameDur());
      const token = ++loadToken;

      if (!loc) {
        activeIndex = -1;
        loading = false;
        video.pause();
        if (currentSrc) {
          currentSrc = '';
          video.removeAttribute('src');
          video.load();
        }
        return;
      }

      activeIndex = loc.index;
      const src = mediaSrc(loc.clip.filePath);

      const apply = () => {
        if (token !== loadToken) return;
        loading = false;
        applyClipSettings(loc.clip);
        doSeek(loc.local);
        if (autoplay) {
          video.play().catch(() => store.getState().setIsPlaying(false));
        } else if (!video.paused) {
          video.pause();
        }
      };

      if (src !== currentSrc) {
        currentSrc = src;
        loading = true;
        pendingSeek = null;
        video.src = src;
        video.addEventListener('loadedmetadata', apply, { once: true });
      } else if (video.readyState >= HTMLMediaElement.HAVE_METADATA) {
        apply();
      } else {
        loading = true;
        video.addEventListener('loadedmetadata', apply, { once: true });
      }
    };

    /** Oynatmayı durdurur ve playhead'i tam olarak `t`'ye koyar. */
    const stopAt = (t: number) => {
      video.pause();
      store.setState({ isPlaying: false, playRange: null, shuttleRate: 1 });
      store.getState().seek(t);
    };

    /** Aralığın veya timeline'ın sonuna gelindi: döngü varsa başa sar, yoksa dur. */
    const reachEnd = (end: number): boolean => {
      const s = store.getState();
      if (s.loop) {
        const start = s.playRange?.start ?? 0;
        s.setPlaybackTime(start);
        loadAt(start, true);
        return true;
      }
      stopAt(end);
      return false;
    };

    /** Bir sonraki klibe geçer; son klipse sona ulaşıldı sayılır. */
    const advance = (): boolean => {
      const s = store.getState();
      const layout = layoutClips(s.clips);
      const cur = layout[activeIndex];
      const next = layout[activeIndex + 1];

      if (!next) return reachEnd(totalDuration(s.clips));

      s.setPlaybackTime(next.start);
      const contiguous =
        cur &&
        cur.clip.filePath === next.clip.filePath &&
        Math.abs(next.clip.sourceIn - cur.clip.sourceOut) < frameDur() / 2;

      activeIndex = next.index;
      if (contiguous && !video.ended) {
        // Aynı dosyanın kesintisiz devamı (ör. split): seek yok, yalnızca hız/ses güncellenir.
        applyClipSettings(next.clip);
      } else {
        loadAt(next.start, true);
      }
      return true;
    };

    const tickForward = (): boolean => {
      const s = store.getState();
      if (loading) return true;
      const layout = layoutClips(s.clips);
      const cur = layout[activeIndex];
      if (!cur) {
        s.setIsPlaying(false);
        return false;
      }
      const vt = video.currentTime;
      const t = Math.min(toTimeline(cur, vt), cur.end);

      if (s.playRange && t >= s.playRange.end - 1e-4) return reachEnd(s.playRange.end);

      // Yarım (timeline) kare tolerans: sınırı en fazla bir ekran yenilemesi kadar aşarız.
      if (video.ended || vt >= cur.clip.sourceOut - (frameDur() * cur.clip.speed) / 2) return advance();

      s.setPlaybackTime(t);
      return true;
    };

    const tickReverse = (dt: number): boolean => {
      const s = store.getState();
      const bound = s.playRange?.start ?? 0;
      const t = s.currentTime - dt * Math.abs(s.shuttleRate);
      if (t <= bound) {
        stopAt(bound);
        return false;
      }
      s.setPlaybackTime(t);
      const loc = locateTime(s.clips, t, frameDur());
      if (loc && loc.index === activeIndex && !loading) doSeek(loc.local);
      else loadAt(t, false);
      return true;
    };

    const tick = (ts: number) => {
      rafId = 0;
      const s = store.getState();
      if (!s.isPlaying) return;
      const dt = lastTs ? Math.min(0.25, (ts - lastTs) / 1000) : 0;
      lastTs = ts;
      const keepGoing = s.shuttleRate < 0 ? tickReverse(dt) : tickForward();
      if (keepGoing && store.getState().isPlaying) rafId = requestAnimationFrame(tick);
    };

    const startLoop = () => {
      lastTs = 0;
      if (!rafId) rafId = requestAnimationFrame(tick);
    };
    const stopLoop = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
    };

    const startPlayback = () => {
      const s = store.getState();
      const total = totalDuration(s.clips);
      if (total <= 0) {
        store.setState({ isPlaying: false });
        return;
      }

      if (s.shuttleRate < 0) {
        video.pause();
        applyClipSettings(activeClip());
        startLoop();
        return;
      }

      let t = s.currentTime;
      let loc = locateTime(s.clips, t, frameDur());
      // Klibin son yarım karesindeysek bir sonraki klipten başla: biten bir
      // <video> üzerinde play() çağrısı dosyayı baştan oynatır.
      if (loc && loc.local >= loc.clip.sourceOut - (frameDur() * loc.clip.speed) / 2) {
        t = loc.end;
        loc = locateTime(s.clips, t, frameDur());
      }
      const end = s.playRange?.end ?? total;
      if (t >= end - frameDur() / 2) {
        t = s.playRange?.start ?? 0;
        loc = locateTime(s.clips, t, frameDur());
      }
      if (t !== s.currentTime) store.setState({ currentTime: t });

      const alreadyThere =
        loc &&
        !loading &&
        loc.index === activeIndex &&
        mediaSrc(loc.clip.filePath) === currentSrc &&
        Math.abs(video.currentTime - loc.local) < frameDur();

      if (alreadyThere) {
        applyClipSettings(loc!.clip);
        video.play().catch(() => store.getState().setIsPlaying(false));
      } else {
        loadAt(t, true);
      }
      startLoop();
    };

    const stopPlayback = () => {
      stopLoop();
      video.pause();
      applyClipSettings(activeClip());
    };

    video.addEventListener('seeked', onSeeked);

    const unsubscribe = store.subscribe((state, prev) => {
      if (state.currentTime !== prev.currentTime) applyFade(state.currentTime);
      if (
        state.currentTime !== prev.currentTime ||
        state.isPlaying !== prev.isPlaying ||
        state.audios !== prev.audios ||
        state.shuttleRate !== prev.shuttleRate ||
        state.audioMuted !== prev.audioMuted
      ) {
        syncAudioLane(state.seekToken !== prev.seekToken);
      }
      if (state.isPlaying !== prev.isPlaying) {
        if (state.isPlaying) startPlayback();
        else stopPlayback();
        return; // startPlayback currentTime'ı zaten işler.
      }

      if (state.seekToken !== prev.seekToken) {
        // Açık seek: tıklama, scrub, kare adımı, düzenleme, "klibi izle".
        const playForward = state.isPlaying && state.shuttleRate > 0;
        loadAt(state.currentTime, playForward);
        if (state.isPlaying) startLoop();
      }

      if (state.isPlaying && state.shuttleRate !== prev.shuttleRate) {
        const wasReverse = prev.shuttleRate < 0;
        const isReverse = state.shuttleRate < 0;
        if (isReverse && !wasReverse) {
          video.pause();
          applyClipSettings(activeClip());
          lastTs = 0;
        } else if (!isReverse && wasReverse) {
          startPlayback();
        } else {
          applyClipSettings(activeClip());
        }
      }

      if (
        state.bypassSpeed !== prev.bypassSpeed ||
        state.audioMuted !== prev.audioMuted ||
        state.clips !== prev.clips
      ) {
        applyClipSettings(activeClip());
      }
    });

    loadAt(store.getState().currentTime, false);

    return () => {
      unsubscribe();
      stopLoop();
      for (const el of laneEls.values()) el.pause();
      laneEls.clear();
      video.removeEventListener('seeked', onSeeked);
      loadToken++;
      video.pause();
    };
  }, [videoRef]);
}
