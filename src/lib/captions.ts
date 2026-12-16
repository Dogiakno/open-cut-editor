import { invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';
import { useProjectStore } from '../store/useProjectStore';
import { toast } from '../store/useToastStore';
import { TEXT_STYLES } from '../data/text';
import { parseSubtitles, toSrt } from './subtitles';

/** SRT/VTT dosyasını "Altyazı" stilinde metin katmanlarına çevirir (tek geri-al adımı). */
export async function importSrt() {
  const path = await open({ multiple: false, filters: [{ name: 'Altyazı', extensions: ['srt', 'vtt'] }] });
  if (!path || Array.isArray(path)) return;
  try {
    const src = await invoke<string>('read_subtitle', { path });
    const cues = parseSubtitles(src);
    if (cues.length === 0) return toast.info('Altyazı bulunamadı', 'Dosya boş ya da biçimi tanınmadı.');
    const preset = TEXT_STYLES.find((t) => t.id === 'caption')!;
    useProjectStore.getState().addTexts(
      cues.map((c) => ({
        text: c.text,
        start: c.start,
        duration: c.end - c.start,
        style: 'caption',
        x: 0.5,
        y: preset.y,
        size: preset.size,
        color: preset.color,
      })),
    );
    toast.success(`${cues.length} altyazı eklendi`, 'Metin izinde düzenleyebilirsin');
  } catch (err) {
    toast.error('Altyazı okunamadı', String(err));
  }
}

/** "Altyazı" stilindeki metinleri (yoksa tüm metinleri) SRT olarak kaydeder. */
export async function exportSrt() {
  const s = useProjectStore.getState();
  const caps = s.texts.filter((t) => t.style === 'caption');
  const list = caps.length > 0 ? caps : s.texts;
  if (list.length === 0) return toast.info('Dışa aktarılacak metin yok');
  const path = await save({ defaultPath: `${s.projectName || 'altyazi'}.srt`, filters: [{ name: 'SRT', extensions: ['srt'] }] });
  if (!path) return;
  try {
    await invoke('write_subtitle', { path, contents: toSrt(list.map((t) => ({ start: t.start, end: t.start + t.duration, text: t.text }))) });
    toast.success(`${list.length} altyazı kaydedildi`, path);
  } catch (err) {
    toast.error('SRT kaydedilemedi', String(err));
  }
}
