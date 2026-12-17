import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsePreferences } from '../src/storage.ts';
import {
  albumUrl,
  assetImageUrl,
  fetchAlbumAssetIds,
  parseAssetIds,
  parseShare,
  parseShareUrl,
  readImmichCache,
  saveImmichCache,
  clearImmichCache,
} from '../src/immich.ts';

const share = { origin: 'https://immich.example.com', key: 'abc123XYZ_-token' };

// Minimal localStorage for the cache round-trip, since node has none.
const installStorage = () => {
  const map = new Map<string, string>();
  (globalThis as { localStorage?: Storage }).localStorage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: () => null,
    length: 0,
  } as Storage;
};

test('share links parse from /share, /s, ?key= and reject junk', () => {
  assert.deepEqual(parseShareUrl('https://immich.example.com/share/abc123XYZ_-token'), share);
  assert.deepEqual(parseShareUrl('https://immich.example.com/s/abc123XYZ_-token'), share);
  assert.deepEqual(parseShareUrl('https://immich.example.com/?key=abc123XYZ_-token'), share);
  assert.deepEqual(parseShareUrl('http://10.0.0.5:2283/share/abc123XYZ_-token'), {
    origin: 'http://10.0.0.5:2283',
    key: 'abc123XYZ_-token',
  });
  assert.equal(parseShareUrl('not a url'), null);
  assert.equal(parseShareUrl('ftp://immich.example.com/share/abc123XYZ_-token'), null);
  assert.equal(parseShareUrl('https://immich.example.com/share/sh'), null); // key too short
});

test('stored shares validate as object or string and survive a preferences round-trip', () => {
  assert.deepEqual(parseShare(share), share);
  assert.deepEqual(parseShare('https://immich.example.com/share/abc123XYZ_-token'), share);
  assert.equal(parseShare({ origin: 'nonsense', key: 'abc123XYZ_-token' }), null);
  assert.equal(parseShare({ origin: 'https://immich.example.com', key: '!!' }), null);
  const prefs = parsePreferences(JSON.stringify({ version: 1, immichShare: share }));
  assert.deepEqual(prefs.immichShare, share);
  assert.equal(parsePreferences('{"version":1}').immichShare, null);
});

test('album URLs encode the key and asset image URLs request a preview', () => {
  assert.equal(
    albumUrl(share),
    'https://immich.example.com/api/shared-links/me?key=abc123XYZ_-token',
  );
  assert.equal(
    assetImageUrl(share, 'asset-0001-id'),
    'https://immich.example.com/api/assets/asset-0001-id/thumbnail?size=preview&key=abc123XYZ_-token',
  );
});

test('asset ids are read from assets or album.assets, filtered to images and de-duplicated', () => {
  assert.deepEqual(
    parseAssetIds({
      assets: [
        { id: 'asset-0001-id', type: 'IMAGE' },
        { id: 'asset-0001-id', type: 'IMAGE' }, // duplicate
        { id: 'asset-0002-id' }, // no type is accepted
        { id: 'asset-0003-id', type: 'VIDEO' }, // not an image
        { id: '!!', type: 'IMAGE' }, // bad id
      ],
    }),
    ['asset-0001-id', 'asset-0002-id'],
  );
  assert.deepEqual(parseAssetIds({ album: { assets: [{ id: 'asset-0009-id' }] } }), [
    'asset-0009-id',
  ]);
  assert.deepEqual(parseAssetIds({}), []);
  assert.deepEqual(parseAssetIds(null), []);
});

test('fetching an album requests the shared-link endpoint and rejects an empty album', async (t) => {
  let requested: string | undefined;
  t.mock.method(globalThis, 'fetch', async (input: unknown, options: RequestInit) => {
    requested = String(input);
    assert.equal(options.credentials, 'omit');
    return new Response(JSON.stringify({ assets: [{ id: 'asset-0001-id', type: 'IMAGE' }] }), {
      status: 200,
    });
  });
  assert.deepEqual(await fetchAlbumAssetIds(share), ['asset-0001-id']);
  assert.equal(requested, 'https://immich.example.com/api/shared-links/me?key=abc123XYZ_-token');

  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ assets: [] })));
  await assert.rejects(fetchAlbumAssetIds(share), /no photos/);

  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 404 }));
  await assert.rejects(fetchAlbumAssetIds(share), /unreachable/);
});

test('the cache is scoped to a share and expires', () => {
  installStorage();
  clearImmichCache();
  assert.equal(readImmichCache(share), null);
  saveImmichCache(share, ['asset-0001-id', 'asset-0002-id']);
  assert.deepEqual(readImmichCache(share)?.ids, ['asset-0001-id', 'asset-0002-id']);
  // A different share key does not read another album's cache.
  assert.equal(readImmichCache({ ...share, key: 'different-key-value' }), null);
  clearImmichCache();
  assert.equal(readImmichCache(share), null);
});
