import { useEffect, useRef, useState } from 'react';
import type { ImmichShare, PhotoSource, Wallpaper } from './types';
import { wallpapers } from './wallpapers';
import {
  fetchAlbumAssetIds,
  fetchAssetObjectUrl,
  IMMICH_REFRESH_MS,
  readImmichCache,
  saveImmichCache,
} from './immich';

export interface SlideshowBackground {
  // A value ready for background-image: a local wallpaper path or a blob: URL.
  url: string;
  // True when Immich was the chosen source but the app fell back to wallpapers.
  immichFailed: boolean;
}

const wallpaperUrl = (id: Wallpaper): string => {
  const image = (wallpapers.find((w) => w.id === id) ?? wallpapers[0]).image;
  return `./wallpapers/${image}`;
};

// Drives the Home background. With the slideshow off it just tracks the chosen
// wallpaper. With it on it rotates over the bundled wallpapers, or over a
// user-pointed Immich album (fetched as blobs so the CSP img-src stays tight),
// falling back to the wallpapers whenever Immich cannot be reached.
export function useSlideshow(
  slideshow: boolean,
  slideshowSeconds: number,
  photoSource: PhotoSource,
  immichShare: ImmichShare | null,
  wallpaper: Wallpaper,
): SlideshowBackground {
  const staticUrl = wallpaperUrl(wallpaper);
  const [state, setState] = useState<SlideshowBackground>({
    url: staticUrl,
    immichFailed: false,
  });
  const objectUrlRef = useRef<string | null>(null);

  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;
    const revoke = () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
    const show = (url: string, immichFailed = false) => {
      if (!disposed) setState({ url, immichFailed });
    };
    const intervalMs = Math.max(5, slideshowSeconds) * 1000;

    const cleanup = () => {
      disposed = true;
      clearTimeout(timer);
      controller?.abort();
      revoke();
    };

    if (!slideshow) {
      revoke();
      show(staticUrl);
      return cleanup;
    }

    // Wallpaper rotation — the default source and the Immich fallback.
    const runWallpapers = (failed: boolean) => {
      revoke();
      const urls = wallpapers.map((w) => `./wallpapers/${w.image}`);
      let index = Math.floor(Math.random() * urls.length);
      show(urls[index], failed);
      if (urls.length < 2) return;
      const tick = () => {
        index = (index + 1) % urls.length;
        show(urls[index], failed);
        timer = setTimeout(tick, intervalMs);
      };
      timer = setTimeout(tick, intervalMs);
    };

    if (photoSource !== 'immich' || !immichShare) {
      runWallpapers(false);
      return cleanup;
    }

    const share = immichShare;
    let ids: string[] = [];
    let index = 0;

    const showCurrent = async () => {
      if (disposed || document.hidden) return;
      controller?.abort();
      controller = new AbortController();
      try {
        const url = await fetchAssetObjectUrl(share, ids[index], controller.signal);
        if (disposed) {
          URL.revokeObjectURL(url);
          return;
        }
        revoke();
        objectUrlRef.current = url;
        show(url, false);
      } catch {
        if (!disposed) runWallpapers(true);
      }
    };

    const start = async () => {
      const cached = readImmichCache(share);
      try {
        if (cached && Date.now() - cached.updatedAt < IMMICH_REFRESH_MS) {
          ids = cached.ids;
        } else {
          controller = new AbortController();
          ids = await fetchAlbumAssetIds(share, controller.signal);
          saveImmichCache(share, ids);
        }
      } catch {
        if (cached) ids = cached.ids;
      }
      if (disposed) return;
      if (!ids.length) {
        runWallpapers(true);
        return;
      }
      index = Math.floor(Math.random() * ids.length);
      await showCurrent();
      if (ids.length < 2) return;
      const tick = async () => {
        index = (index + 1) % ids.length;
        await showCurrent();
        timer = setTimeout(() => void tick(), intervalMs);
      };
      timer = setTimeout(() => void tick(), intervalMs);
    };
    void start();
    return cleanup;
  }, [slideshow, slideshowSeconds, photoSource, immichShare, wallpaper, staticUrl]);

  return state;
}
