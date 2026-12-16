import { convertFileSrc, invoke } from '@tauri-apps/api/core';

/**
 * URLs for local media files.
 *
 * Media is streamed from the app's own loopback HTTP server instead of the
 * `asset://` protocol: on macOS the asset protocol crashes the app when a
 * <video> cancels a range request mid-flight, which happens on every seek.
 * Falls back to `convertFileSrc` if the server is unavailable.
 */
let base: string | null = null;

export async function initMediaServer(): Promise<void> {
  try {
    base = (await invoke<string | null>('media_base')) ?? null;
  } catch {
    base = null;
  }
}

export function mediaSrc(path: string): string {
  if (!base) return convertFileSrc(path);
  return base + path.split('/').map(encodeURIComponent).join('/').replace(/^\//, '');
}
