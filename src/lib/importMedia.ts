import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { useProjectStore, type MediaMetadata } from '../store/useProjectStore';
import { toast } from '../store/useToastStore';

export const VIDEO_EXTENSIONS = ['mp4', 'mov', 'mkv', 'webm', 'm4v', 'avi'];
export const AUDIO_EXTENSIONS = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'opus'];
const ALL = [...VIDEO_EXTENSIONS, ...AUDIO_EXTENSIONS];

const ext = (p: string) => p.split('.').pop()?.toLowerCase() ?? '';

/** Dosyaları FFprobe ile okur: videolar Medya'ya, ses dosyaları Ses kütüphanesine eklenir. */
export async function importPaths(paths: string[]): Promise<void> {
  const files = paths.filter((p) => ALL.includes(ext(p)));
  const skipped = paths.length - files.length;
  let videos = 0;
  let audios = 0;
  for (const filePath of files) {
    try {
      const meta = await invoke<MediaMetadata>('probe_media', { filePath });
      const s = useProjectStore.getState();
      if (meta.has_video) {
        s.addMedia(meta);
        videos++;
      } else {
        s.addAudioAsset(meta);
        audios++;
      }
    } catch (err) {
      toast.error(`${filePath.split(/[\\/]/).pop()} okunamadı`, String(err));
    }
  }
  if (videos > 0) toast.success(`${videos} video içe aktarıldı`, 'Sürükle ya da + ile timeline\'a ekle');
  if (audios > 0) {
    toast.success(`${audios} ses dosyası eklendi`, 'Ses sekmesinde “Müziklerim” altında');
    useProjectStore.getState().setLibraryTab('audio');
  }
  if (skipped > 0) toast.info(`${skipped} dosya atlandı`, 'Desteklenmeyen dosya türü.');
}

export async function importMedia(kind: 'all' | 'audio' = 'all'): Promise<void> {
  const selected = await open({
    multiple: true,
    filters:
      kind === 'audio'
        ? [{ name: 'Ses', extensions: AUDIO_EXTENSIONS }]
        : [
            { name: 'Video ve Ses', extensions: ALL },
            { name: 'Video', extensions: VIDEO_EXTENSIONS },
            { name: 'Ses', extensions: AUDIO_EXTENSIONS },
          ],
  });
  if (!selected) return;
  await importPaths(Array.isArray(selected) ? selected : [selected]);
}
