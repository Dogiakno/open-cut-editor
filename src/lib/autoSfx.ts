import { SFX_LIBRARY, sfxPath } from '../data/sfx';
import { useProjectStore } from '../store/useProjectStore';
import { layoutClips } from '../utils/time';

/**
 * Otomatik ses efektleri: geçişlere whoosh, video katmanı girişlerine kaydırma,
 * metin girişlerine "pop" yerleştirir. Aynı yerde zaten aynı efekt varsa tekrar eklemez.
 */
export async function autoSfx(): Promise<number> {
  const s = useProjectStore.getState();
  const entry = (id: string) => SFX_LIBRARY.find((e) => e.id === id)!;
  const plan: { id: string; at: number; vol: number }[] = [];
  const layout = layoutClips(s.clips);
  layout.slice(0, -1).forEach((l) => {
    if (l.clip.transition !== 'none') plan.push({ id: 'whoosh', at: l.end - 0.4, vol: 0.5 });
  });
  for (const o of s.overlays) plan.push({ id: 'swipe', at: o.start - 0.1, vol: 0.45 });
  for (const t of s.texts) plan.push({ id: 'pop', at: t.start, vol: 0.5 });

  const items = [];
  for (const p of plan) {
    const e = entry(p.id);
    if (!e) continue;
    const filePath = await sfxPath(e);
    const at = Math.max(0, p.at);
    const dup = s.audios.some((a) => a.filePath === filePath && Math.abs(a.start - at) < 0.2);
    if (dup) continue;
    items.push({ name: e.name, kind: 'sfx' as const, filePath, duration: e.duration, mediaDuration: e.duration, volume: p.vol, start: at });
  }
  return useProjectStore.getState().addAudios(items);
}
