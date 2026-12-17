import type { ImmichShare } from './types';

export const IMMICH_CACHE_KEY = 'luma.immich.v1';
// How long a fetched album listing is trusted before refetching, and the hard
// cap past which a stale listing is dropped entirely.
export const IMMICH_REFRESH_MS = 30 * 60 * 1000;
const MAX_CACHE_AGE_MS = 24 * 60 * 60 * 1000;
// A TV background never needs a huge album; cap what we hold and rotate through.
export const MAX_ASSETS = 200;

const KEY = /^[A-Za-z0-9_-]{4,200}$/;
const ASSET_ID = /^[A-Za-z0-9-]{10,64}$/;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

// Normalise a pasted Immich share link (…/share/<key>, …/s/<key>, or any URL
// carrying ?key=) into a validated { origin, key }, or null when unusable.
export function parseShareUrl(input: string): ImmichShare | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const fromPath = url.pathname.match(/\/(?:share|s)\/([A-Za-z0-9_-]{4,200})/);
  const key = fromPath?.[1] ?? url.searchParams.get('key') ?? '';
  if (!KEY.test(key)) return null;
  return { origin: url.origin, key };
}

// Validate a stored share value (object or pasted string) on load.
export function parseShare(value: unknown): ImmichShare | null {
  if (typeof value === 'string') return parseShareUrl(value);
  if (!record(value) || typeof value.origin !== 'string' || typeof value.key !== 'string')
    return null;
  try {
    const origin = new URL(value.origin).origin;
    if (!origin.startsWith('http') || !KEY.test(value.key)) return null;
    return { origin, key: value.key };
  } catch {
    return null;
  }
}

export const albumUrl = (share: ImmichShare): string =>
  `${share.origin}/api/shared-links/me?key=${encodeURIComponent(share.key)}`;

// `preview` is a downscaled copy (good for a TV background); `original` would be
// full resolution. The key authorises the read for this shared album only.
export const assetImageUrl = (share: ImmichShare, id: string): string =>
  `${share.origin}/api/assets/${encodeURIComponent(id)}/thumbnail?size=preview&key=${encodeURIComponent(share.key)}`;

async function request(url: string, signal?: AbortSignal): Promise<Response> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  else signal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, 8000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });
    if (!response.ok) throw new Error('Immich is unreachable.');
    return response;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', abort);
  }
}

// Pull the image asset ids from a shared album. Accepts both the top-level
// `assets` array and an `album.assets` array, since the shape varies by server
// version; keeps only image assets with plausible ids.
export function parseAssetIds(value: unknown): string[] {
  const assets = record(value)
    ? Array.isArray(value.assets)
      ? value.assets
      : record(value.album) && Array.isArray(value.album.assets)
        ? value.album.assets
        : null
    : null;
  if (!assets) return [];
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const asset of assets) {
    if (!record(asset) || typeof asset.id !== 'string' || !ASSET_ID.test(asset.id)) continue;
    if (asset.type !== undefined && asset.type !== 'IMAGE') continue;
    if (seen.has(asset.id)) continue;
    seen.add(asset.id);
    ids.push(asset.id);
    if (ids.length >= MAX_ASSETS) break;
  }
  return ids;
}

export async function fetchAlbumAssetIds(
  share: ImmichShare,
  signal?: AbortSignal,
): Promise<string[]> {
  const response = await request(albumUrl(share), signal);
  const ids = parseAssetIds(await response.json());
  if (!ids.length) throw new Error('That Immich album has no photos.');
  return ids;
}

// Fetch one asset as an object URL so it can be shown without widening the CSP
// img-src beyond blob:. The caller revokes the URL when it is done with it.
export async function fetchAssetObjectUrl(
  share: ImmichShare,
  id: string,
  signal?: AbortSignal,
): Promise<string> {
  const response = await request(assetImageUrl(share, id), signal);
  return URL.createObjectURL(await response.blob());
}

const shareScope = (share: ImmichShare) => `${share.origin}#${share.key}`;

export interface ImmichCache {
  scope: string;
  updatedAt: number;
  ids: string[];
}

export function readImmichCache(share: ImmichShare): ImmichCache | null {
  try {
    const cache = JSON.parse(localStorage.getItem(IMMICH_CACHE_KEY) ?? 'null');
    if (
      !record(cache) ||
      cache.scope !== shareScope(share) ||
      typeof cache.updatedAt !== 'number' ||
      !Number.isFinite(cache.updatedAt) ||
      !Array.isArray(cache.ids)
    )
      return null;
    const age = Date.now() - cache.updatedAt;
    if (age < 0 || age > MAX_CACHE_AGE_MS) return null;
    const ids = cache.ids.filter((id: unknown): id is string => {
      return typeof id === 'string' && ASSET_ID.test(id);
    });
    if (!ids.length) return null;
    return { scope: cache.scope, updatedAt: cache.updatedAt, ids: ids.slice(0, MAX_ASSETS) };
  } catch {
    return null;
  }
}

export function saveImmichCache(share: ImmichShare, ids: string[]): void {
  try {
    localStorage.setItem(
      IMMICH_CACHE_KEY,
      JSON.stringify({ scope: shareScope(share), updatedAt: Date.now(), ids }),
    );
  } catch {
    /* The slideshow still works without a persisted listing. */
  }
}

export function clearImmichCache(): void {
  try {
    localStorage.removeItem(IMMICH_CACHE_KEY);
  } catch {
    /* Storage is optional. */
  }
}
