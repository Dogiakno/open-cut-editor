import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { useProjectStore, type MediaMetadata } from '../store/useProjectStore';
import { toast } from '../store/useToastStore';

export const VIDEO_EXTENSIONS = ['mp4', 'mov', 'mkv', 'webm', 'm4v', 'avi'];

/** Dosya seçme diyaloğunu açar, seçilen videoları FFprobe ile okuyup Media Pool'a ekler. */
export async function importMedia(): Promise<void> {
  const selected = await open({
    multiple: true,
    filters: [{ name: 'Video', extensions: VIDEO_EXTENSIONS }],
  });
  if (!selected) return;

  const paths = Array.isArray(selected) ? selected : [selected];
  let ok = 0;
  for (const filePath of paths) {
    try {
      const meta = await invoke<MediaMetadata>('probe_media', { filePath });
      useProjectStore.getState().addMedia(meta);
      ok++;
    } catch (err) {
      const name = filePath.split(/[\\/]/).pop();
      toast.error(`${name} okunamadı`, String(err));
    }
  }
  if (ok > 0) toast.success(`${ok} medya içe aktarıldı`, 'Timeline\'a eklemek için + butonunu kullanın.');
}
