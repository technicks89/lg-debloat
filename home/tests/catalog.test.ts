import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  appIdentity,
  defaultFavorites,
  normalizeApps,
  normalizeInputs,
  orderApps,
  sortApps,
} from '../src/catalog.ts';
import type { TVApp } from '../src/types.ts';
import { parsePreferences } from '../src/storage.ts';
import { nextFocus, type FocusRect } from '../src/navigation.ts';

test('inventory excludes internal/invisible apps and de-duplicates third-party apps', () => {
  const apps = normalizeApps([
    { id: 'io.github.technicks89.home', title: 'Home', visible: true },
    { id: 'com.webos.app.home', title: 'Home', visible: true },
    {
      id: 'com.webos.app.livetv',
      title: 'Live TV',
      visible: false,
      systemApp: true,
    },
    {
      id: 'com.webos.app.lgchannels',
      title: 'LG Channels',
      visible: true,
      systemApp: true,
    },
    { id: 'com.webos.service.secret', title: 'Internal' },
    { id: 'netflix', title: 'Netflix', visible: true },
    { id: 'netflix', title: 'Duplicate', visible: true },
    { id: 'com.example.hidden', title: 'Hidden', visible: false },
    { id: 'com.example.sideload', title: 'My sideloaded app' },
    { id: 'com.webos.app.hdmi1', title: 'HDMI 1', visible: true },
    { id: "bad'; rm -rf /", title: 'Bad', visible: true },
  ]);
  assert.deepEqual(apps.map((app) => app.id).sort(), [
    'com.example.sideload',
    'com.webos.app.lgchannels',
    'com.webos.app.livetv',
    'netflix',
  ]);
  assert.equal(apps.find((app) => app.id === 'netflix')?.brand, 'netflix');
  assert.equal(apps.find((app) => app.id === 'com.webos.app.livetv')?.brand, 'live-tv');
  assert.equal(apps.find((app) => app.id === 'com.webos.app.lgchannels')?.brand, 'live-tv');
  assert.deepEqual(defaultFavorites(apps), [
    'netflix',
    'com.webos.app.lgchannels',
    'com.webos.app.livetv',
    'com.example.sideload',
  ]);
});

test('LG extras never reach the library, even when webOS reports them visible', () => {
  const apps = normalizeApps([
    { id: 'amazon.alexa.view', title: 'Amazon Alexa', visible: true },
    { id: 'com.webos.app.sportsteamsettings', title: 'Sports Alert', visible: true },
    { id: 'com.webos.app.photovideo', title: 'Photo & Video', visible: true },
    { id: 'com.webos.app.music', title: 'Music', visible: true },
    { id: 'com.webos.app.homeconnect', title: 'Home Dashboard', visible: true },
    { id: 'com.webos.app.discovery', title: 'LG Content Store', visible: true },
    { id: 'com.webos.app.browser', title: 'Web Browser', visible: true },
    { id: 'com.webos.exampleapp.qmlapp.livetv', visible: true },
    { id: 'plex', title: 'Plex', visible: true },
  ]);
  assert.deepEqual(
    apps.map((app) => app.id),
    ['plex'],
  );
});

test('Live TV is recognized when webOS exposes its system app', () => {
  const liveTV = normalizeApps([
    { id: 'com.webos.app.livetv', title: 'Live TV', visible: false },
    { id: 'com.webos.app.lgchannels', title: 'LG Channels', visible: true },
  ]);
  assert.deepEqual(
    liveTV.map(({ id, title, brand }) => ({ id, title, brand })),
    [
      { id: 'com.webos.app.lgchannels', title: 'LG Channels', brand: 'live-tv' },
      { id: 'com.webos.app.livetv', title: 'Live TV', brand: 'live-tv' },
    ],
  );
});

test('inputs require a consistent physical identity and never guess extra sockets', () => {
  const inputs = normalizeInputs([
    {
      appId: 'com.webos.app.hdmi1',
      id: 'HDMI_1',
      port: 1,
      label: 'PlayStation 5',
      connected: true,
    },
    { appId: 'com.webos.app.hdmi2', id: 'HDMI_3', label: 'Contradiction' },
    { appId: 'com.webos.app.hdmi3', port: '3', label: 'Computer' },
    { appId: 'com.webos.app.screenshare', label: 'Virtual input' },
  ]);
  assert.equal(inputs.length, 2);
  assert.equal(inputs[0].kind, 'console');
  assert.equal(inputs[0].connected, true);
  assert.equal(inputs[1].connected, null);
  assert.equal(
    normalizeInputs([{ appId: 'com.webos.app.hdmi1' }, { appId: 'com.webos.app.hdmi1' }]).length,
    0,
  );
});

test('cable detection wins over webOS 5 remembering a port as connected', () => {
  // Shapes from a webOS 5.6 TV: HDMI 3 had no cable but reported connected.
  const [hdmi2, hdmi3, hdmi4] = normalizeInputs([
    { appId: 'com.webos.app.hdmi2', id: 'HDMI_2', connected: true, hdmiPlugIn: true },
    { appId: 'com.webos.app.hdmi3', id: 'HDMI_3', connected: true, hdmiPlugIn: false },
    { appId: 'com.webos.app.hdmi4', id: 'HDMI_4', connected: false },
  ]);
  assert.equal(hdmi2.connected, true);
  assert.equal(hdmi3.connected, false);
  assert.equal(hdmi4.connected, false);
});

test('corrupt or foreign preferences recover, while intentionally empty favorites stay empty', () => {
  assert.equal(parsePreferences('{broken').favorites, null);
  assert.equal(parsePreferences('{"version":99}').favorites, null);
  assert.equal(parsePreferences('{"version":1}').favorites, null);
  assert.equal(parsePreferences('{"version":1,"language":"de"}').language, 'de');
  assert.equal(parsePreferences('{"version":1,"language":"zh"}').language, 'zh');
  assert.equal(parsePreferences('{"version":1,"language":"unknown"}').language, 'en');
  assert.deepEqual(parsePreferences('{"version":1,"favorites":[]}').favorites, []);
  const value = parsePreferences(
    JSON.stringify({
      version: 1,
      wallpaper: 'remote-url',
      recent: ['netflix', 'netflix', 4],
      hidden: ['foo', 'x;bad'],
      clock24: 'true',
    }),
  );
  assert.equal(value.wallpaper, 'dunes');
  assert.deepEqual(value.recent, ['netflix']);
  assert.deepEqual(value.hidden, ['foo']);
  assert.equal(value.clock24, false);
});

test('stage 3 preferences default safely and validate stored values', () => {
  const d = parsePreferences('{"version":1}');
  assert.equal(d.appSort, 'name');
  assert.equal(d.showRecent, true);
  assert.deepEqual(d.usage, {});
  assert.deepEqual(d.shortcuts, []);
  const v = parsePreferences(
    JSON.stringify({
      version: 1,
      appSort: 'used',
      showRecent: false,
      usage: { netflix: 3, 'bad;id': 9, plex: -1, hulu: 2.7 },
      shortcuts: [{ id: 's1', name: 'Night', steps: [{ kind: 'launch', appId: 'plex' }] }],
    }),
  );
  assert.equal(v.appSort, 'used');
  assert.equal(v.showRecent, false);
  assert.deepEqual(v.usage, { netflix: 3, hulu: 3 });
  assert.equal(v.shortcuts.length, 1);
  assert.equal(parsePreferences('{"version":1,"appSort":"weird"}').appSort, 'name');
});

test('stage 4 preferences default safely and validate stored values', () => {
  const d = parsePreferences('{"version":1}');
  assert.deepEqual(d.homeOrder, ['favorites', 'recent', 'shortcuts', 'inputs']);
  assert.equal(d.slideshow, false);
  assert.equal(d.slideshowSeconds, 60);
  assert.equal(d.photoSource, 'wallpapers');
  assert.equal(d.showGreeting, true);
  assert.equal(d.showClock, true);
  // A partial, duplicated, and junk-laden order is repaired into a full permutation.
  assert.deepEqual(
    parsePreferences('{"version":1,"homeOrder":["inputs","inputs","nope","recent"]}').homeOrder,
    ['inputs', 'recent', 'favorites', 'shortcuts'],
  );
  const v = parsePreferences(
    JSON.stringify({
      version: 1,
      slideshow: true,
      slideshowSeconds: 300,
      photoSource: 'immich',
      showGreeting: false,
      showClock: false,
    }),
  );
  assert.equal(v.slideshow, true);
  assert.equal(v.slideshowSeconds, 300);
  assert.equal(v.photoSource, 'immich');
  assert.equal(v.showGreeting, false);
  assert.equal(v.showClock, false);
  // An unsupported interval or source falls back to the defaults.
  assert.equal(parsePreferences('{"version":1,"slideshowSeconds":7}').slideshowSeconds, 60);
  assert.equal(parsePreferences('{"version":1,"photoSource":"flickr"}').photoSource, 'wallpapers');
});

test('orderApps sorts by name, recent, or usage', () => {
  const apps: TVApp[] = [
    { id: 'c', title: 'Cee', category: 'Streaming', brand: 'x' },
    { id: 'a', title: 'Aay', category: 'Streaming', brand: 'x' },
    { id: 'b', title: 'Bee', category: 'Streaming', brand: 'x' },
  ];
  const opts = { favorites: ['b'], recent: ['c', 'a'], usage: { a: 5, b: 1 } };
  assert.deepEqual(
    orderApps(apps, { sort: 'name', ...opts }).map((a) => a.id),
    ['b', 'a', 'c'], // favorite first, then A–Z
  );
  assert.deepEqual(
    orderApps(apps, { sort: 'recent', ...opts }).map((a) => a.id),
    ['c', 'a', 'b'], // recent order, then the rest A–Z
  );
  assert.deepEqual(
    orderApps(apps, { sort: 'used', ...opts }).map((a) => a.id),
    ['a', 'b', 'c'], // highest usage first, then A–Z
  );
});

test('D-pad navigation prefers the current row and nearest aligned column', () => {
  const items: FocusRect[] = [
    { id: 'a', x: 0, y: 100, width: 200, height: 150 },
    { id: 'b', x: 230, y: 100, width: 200, height: 150 },
    { id: 'c', x: 0, y: 280, width: 200, height: 150 },
    { id: 'header', x: 230, y: 0, width: 100, height: 40 },
  ];
  assert.equal(nextFocus(items[0], items, 'right'), 'b');
  assert.equal(nextFocus(items[0], items, 'down'), 'c');
  assert.equal(nextFocus(items[1], items, 'left'), 'a');
  assert.equal(nextFocus(items[0], items, 'left'), null);
});

test('favorites sort first in saved order, with remaining apps alphabetical and source order intact', () => {
  const apps = [
    ['z', 'Zulu'],
    ['a', 'Alpha'],
    ['c', 'Charlie'],
    ['b', 'Beta'],
  ].map(([id, title]) => appIdentity(id, title));
  assert.deepEqual(
    sortApps(apps, ['c', 'missing', 'a']).map((app) => app.id),
    ['c', 'a', 'b', 'z'],
  );
  assert.deepEqual(
    apps.map((app) => app.id),
    ['z', 'a', 'c', 'b'],
  );
  assert.deepEqual(
    sortApps(apps, []).map((app) => app.title),
    ['Alpha', 'Beta', 'Charlie', 'Zulu'],
  );
});
