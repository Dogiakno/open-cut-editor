import { useEffect, type RefObject } from 'react';
import { convertFileSrc } from '@tauri-apps/api/core';
import { useProjectStore } from '../store/useProjectStore';
import { layoutClips, locateTime, totalDuration } from '../utils/time';

/**
 * Timeline oynatma motoru.
 *
 * Kurallar:
 *  - Oynatma sırasında `<video>.currentTime` üzerine ASLA yazılmaz; video kendi
 *    donanım hızlandırmalı oynatmasıyla akar.
 *  - Playhead, `requestAnimationFrame` döngüsünde `<video>.currentTime`
 *    okunarak güncellenir (tek yönlü: video → store).
 *  - `<video>.currentTime` yalnızca açık seek isteklerinde (`seekToken`
 *    değiştiğinde: timeline tıklama, scrub, kare adımı, düzenleme) veya bir
 *    sonraki klibe geçişte yazılır.
 *
 * React render döngüsünden tamamen bağımsızdır: store'a `subscribe` ile bağlanır.
 */
export function usePlaybackEngine(videoRef: RefObject<HTMLVideoElement | null>) {
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const store = useProjectStore;
    let rafId = 0;
    /** Şu anda <video>'ya yüklü olan klibin timeline indeksi. */
    let activeIndex = -1;
    /** Yeni kaynak yüklenirken rAF döngüsü zaman okumaz. */
    let loading = false;
    let loadToken = 0;
    let currentSrc = '';
    /** Video zaten seek ederken gelen istekleri birleştirir (scrub akıcılığı). */
    let pendingSeek: number | null = null;

    const frameDur = () => 1 / store.getState().projectFps();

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
      const src = convertFileSrc(loc.clip.filePath);

      const apply = () => {
        if (token !== loadToken) return; // daha yeni bir istek geldi
        loading = false;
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

    /** Bir sonraki klibe geçer; son klipse oynatmayı durdurur. */
    const advance = (): boolean => {
      const s = store.getState();
      const layout = layoutClips(s.clips);
      const cur = layout[activeIndex];
      const next = layout[activeIndex + 1];

      if (!next) {
        video.pause();
        store.setState({ isPlaying: false, currentTime: totalDuration(s.clips) });
        return false;
      }

      store.getState().setPlaybackTime(next.start);
      const contiguous =
        cur &&
        cur.clip.filePath === next.clip.filePath &&
        Math.abs(next.clip.sourceIn - cur.clip.sourceOut) < frameDur() / 2;

      if (contiguous && !video.ended) {
        // Aynı dosyanın kesintisiz devamı (ör. split): seek yok, video akmaya devam eder.
        activeIndex = next.index;
      } else {
        loadAt(next.start, true);
      }
      return true;
    };

    const tick = () => {
      rafId = 0;
      const s = store.getState();
      if (!s.isPlaying) return;

      if (!loading) {
        const layout = layoutClips(s.clips);
        const cur = layout[activeIndex];
        if (!cur) {
          store.getState().setIsPlaying(false);
          return;
        }
        const vt = video.currentTime;
        // Yarım kare tolerans: rAF ile sınırı en fazla bir ekran yenilemesi kadar aşarız.
        if (video.ended || vt >= cur.clip.sourceOut - frameDur() / 2) {
          if (!advance()) return;
        } else {
          const t = cur.start + Math.max(0, vt - cur.clip.sourceIn);
          s.setPlaybackTime(Math.min(t, cur.end));
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    const startLoop = () => {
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
      let t = s.currentTime;
      let loc = locateTime(s.clips, t, frameDur());
      // Klibin son yarım karesindeysek bir sonraki klipten başla: biten bir
      // <video> üzerinde play() çağrısı dosyayı baştan oynatır.
      if (loc && loc.local >= loc.clip.sourceOut - frameDur() / 2) {
        t = loc.end;
        loc = locateTime(s.clips, t, frameDur());
      }
      if (t >= total - frameDur() / 2) {
        t = 0;
        loc = locateTime(s.clips, 0, frameDur());
      }
      if (t !== s.currentTime) store.setState({ currentTime: t });
      const alreadyThere =
        loc &&
        !loading &&
        loc.index === activeIndex &&
        convertFileSrc(loc.clip.filePath) === currentSrc &&
        Math.abs(video.currentTime - loc.local) < frameDur();

      if (alreadyThere) {
        video.play().catch(() => store.getState().setIsPlaying(false));
      } else {
        loadAt(t, true);
      }
      startLoop();
    };

    const stopPlayback = () => {
      stopLoop();
      video.pause();
    };

    video.addEventListener('seeked', onSeeked);

    const unsubscribe = store.subscribe((state, prev) => {
      if (state.isPlaying !== prev.isPlaying) {
        if (state.isPlaying) startPlayback();
        else stopPlayback();
      }
      if (state.seekToken !== prev.seekToken) {
        // Açık seek: kullanıcı timeline'a tıkladı, scrub yaptı, kare adımı attı veya düzenleme yaptı.
        loadAt(state.currentTime, state.isPlaying);
        if (state.isPlaying) startLoop();
      }
    });

    // İlk durum
    loadAt(store.getState().currentTime, false);

    return () => {
      unsubscribe();
      stopLoop();
      video.removeEventListener('seeked', onSeeked);
      loadToken++;
      video.pause();
    };
  }, [videoRef]);
}
