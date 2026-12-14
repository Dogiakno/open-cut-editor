/**
 * Kaynak monitörün klavye kısayolları tarafından sürülebilmesi için kayıt noktası.
 * SourceMonitor bileşeni mount olduğunda kendini buraya kaydeder.
 */
export interface SourceController {
  togglePlay: () => void;
  shuttle: (key: 'J' | 'K' | 'L') => void;
  step: (frames: number) => void;
  markIn: () => void;
  markOut: () => void;
  clearMarks: () => void;
  playInOut: () => void;
  insertAtPlayhead: () => void;
  appendToEnd: () => void;
}

export const sourceController: { current: SourceController | null } = { current: null };
