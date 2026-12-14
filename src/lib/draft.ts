import { useEffect } from 'react';
import { useProjectStore, type DraftData } from '../store/useProjectStore';
import { toast } from '../store/useToastStore';

const KEY = 'opencut.draft.v1';

function snapshot(): DraftData {
  const s = useProjectStore.getState();
  return {
    projectName: s.projectName,
    aspect: s.aspect,
    fit: s.fit,
    media: s.media,
    audioAssets: s.audioAssets,
    clips: s.clips,
    texts: s.texts,
    audios: s.audios,
  };
}

/**
 * Taslağı otomatik kaydeder (Edits'teki "Taslaklar" gibi): uygulama kapansa bile
 * son düzenleme bir sonraki açılışta geri gelir. Medya dosyalarının kendisi değil,
 * yalnızca yolları ve düzenleme kararları saklanır.
 */
export function useDraftAutosave() {
  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const d = JSON.parse(raw) as Partial<DraftData>;
        if ((d.clips?.length ?? 0) > 0 || (d.media?.length ?? 0) > 0) {
          useProjectStore.getState().loadDraft(d);
          toast.info('Son taslak açıldı', d.projectName ?? '');
        }
      }
    } catch {
      localStorage.removeItem(KEY);
    }

    let timer = 0;
    const unsub = useProjectStore.subscribe((s, p) => {
      if (
        s.clips === p.clips &&
        s.texts === p.texts &&
        s.audios === p.audios &&
        s.media === p.media &&
        s.audioAssets === p.audioAssets &&
        s.aspect === p.aspect &&
        s.fit === p.fit &&
        s.projectName === p.projectName
      )
        return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        try {
          localStorage.setItem(KEY, JSON.stringify(snapshot()));
        } catch {
          /* kota dolu — sessizce geç */
        }
      }, 600);
    });
    return () => {
      unsub();
      window.clearTimeout(timer);
    };
  }, []);
}

export function clearDraft() {
  localStorage.removeItem(KEY);
}
