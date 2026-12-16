import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';

/** Rust `analysis::AudioAnalysis` (dosyanın başına göre saniyeler). */
export interface AudioAnalysis {
  duration: number;
  /** 0–1 tepe zarfı, saniyede `WAVEFORM_RATE` nokta. */
  waveform: number[];
  silences: { start: number; end: number }[];
  beats: number[];
  bpm: number;
}

export const WAVEFORM_RATE = 50;

type Entry = { status: 'loading' } | { status: 'ready'; data: AudioAnalysis } | { status: 'error'; error: string };

interface AnalysisState {
  byFile: Record<string, Entry>;
  /** Dosyanın tamamını analiz eder (önbellekli). Aynı dosya için eşzamanlı çağrılar birleşir. */
  analyze: (filePath: string, duration: number) => Promise<AudioAnalysis>;
}

const pending = new Map<string, Promise<AudioAnalysis>>();

/** Dalga formu, sessizlik ve ritim analizi önbelleği. Geçmişe (undo) girmez, taslağa yazılmaz. */
export const useAnalysisStore = create<AnalysisState>((set, get) => ({
  byFile: {},
  analyze: (filePath, duration) => {
    const e = get().byFile[filePath];
    if (e?.status === 'ready') return Promise.resolve(e.data);
    const inflight = pending.get(filePath);
    if (inflight) return inflight;
    set((s) => ({ byFile: { ...s.byFile, [filePath]: { status: 'loading' } } }));
    const p = invoke<AudioAnalysis>('analyze_audio', { filePath, start: 0, end: Math.max(0.1, duration) })
      .then((data) => {
        set((s) => ({ byFile: { ...s.byFile, [filePath]: { status: 'ready', data } } }));
        return data;
      })
      .catch((err) => {
        set((s) => ({ byFile: { ...s.byFile, [filePath]: { status: 'error', error: String(err) } } }));
        throw err;
      })
      .finally(() => pending.delete(filePath));
    pending.set(filePath, p);
    return p;
  },
}));

export const analysisOf = (filePath: string) => {
  const e = useAnalysisStore.getState().byFile[filePath];
  return e?.status === 'ready' ? e.data : null;
};
