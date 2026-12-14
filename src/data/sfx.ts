import { resolveResource } from '@tauri-apps/api/path';
import manifest from './sfx-manifest.json';

/** Uygulamayla gelen, prosedürel üretilmiş (telifsiz) ses efektleri. */
export interface SfxEntry {
  id: string;
  name: string;
  category: string;
  duration: number;
  file: string;
}

export const SFX_LIBRARY: SfxEntry[] = manifest;
export const SFX_CATEGORIES = [...new Set(SFX_LIBRARY.map((s) => s.category))];

const cache = new Map<string, string>();

/** Paketlenmiş ses dosyasının mutlak yolu (önizleme ve export aynı dosyayı kullanır). */
export async function sfxPath(entry: SfxEntry): Promise<string> {
  const hit = cache.get(entry.id);
  if (hit) return hit;
  let p: string;
  try {
    p = await resolveResource(`resources/sfx/${entry.file}`);
  } catch {
    // Tauri dışında (tarayıcıda geliştirme): Vite üzerinden sun.
    p = `/sfx-dev/${entry.file}`;
  }
  cache.set(entry.id, p);
  return p;
}
