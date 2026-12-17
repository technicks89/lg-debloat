import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  describeStep,
  parseShortcuts,
  runShortcut,
  MAX_SHORTCUTS,
  MAX_STEPS,
} from '../src/shortcuts.ts';
import type { Shortcut } from '../src/types.ts';

test('parseShortcuts keeps valid shortcuts and drops malformed ones', () => {
  const parsed = parseShortcuts([
    { id: 'a', name: 'Movie night', steps: [{ kind: 'launch', appId: 'plex' }] },
    { id: 'b', name: '  ', steps: [{ kind: 'launch', appId: 'plex' }] }, // blank name
    { id: 'c', name: 'No steps', steps: [] }, // no valid steps
    { id: 'a', name: 'Duplicate id', steps: [{ kind: 'launch', appId: 'x' }] }, // dup id
    { name: 'No id', steps: [{ kind: 'launch', appId: 'x' }] }, // missing id
    'not an object',
  ]);
  assert.deepEqual(
    parsed.map((s) => s.id),
    ['a'],
  );
  assert.equal(parsed[0].name, 'Movie night');
});

test('parseShortcuts validates every step kind and rejects bad values', () => {
  const [shortcut] = parseShortcuts([
    {
      id: 's1',
      name: 'All steps',
      steps: [
        { kind: 'launch', appId: 'com.netflix' },
        { kind: 'launch', appId: 'bad id!' }, // invalid id dropped
        { kind: 'input', inputId: 'com.webos.app.hdmi1' },
        { kind: 'volume', value: 15 },
        { kind: 'volume', value: 250 }, // out of range dropped
        { kind: 'volume', value: 22.6 }, // rounded to 23
        { kind: 'picture', mode: 'cinema' },
        { kind: 'picture', mode: 'nope' }, // invalid mode dropped
        { kind: 'delay', seconds: 5 },
        { kind: 'delay', seconds: 0 }, // below min dropped
        { kind: 'bogus' }, // unknown kind dropped
      ],
    },
  ]);
  assert.deepEqual(shortcut.steps, [
    { kind: 'launch', appId: 'com.netflix' },
    { kind: 'input', inputId: 'com.webos.app.hdmi1' },
    { kind: 'volume', value: 15 },
    { kind: 'volume', value: 23 },
    { kind: 'picture', mode: 'cinema' },
    { kind: 'delay', seconds: 5 },
  ]);
});

test('parseShortcuts caps counts and trims names', () => {
  const many = Array.from({ length: MAX_SHORTCUTS + 5 }, (_, i) => ({
    id: `id${i}`,
    name: 'x'.repeat(60),
    steps: Array.from({ length: MAX_STEPS + 4 }, () => ({ kind: 'delay', seconds: 1 })),
  }));
  const parsed = parseShortcuts(many);
  assert.equal(parsed.length, MAX_SHORTCUTS);
  assert.equal(parsed[0].name.length, 40);
  assert.equal(parsed[0].steps.length, MAX_STEPS);
});

test('parseShortcuts returns [] for non-arrays', () => {
  assert.deepEqual(parseShortcuts(null), []);
  assert.deepEqual(parseShortcuts({}), []);
  assert.deepEqual(parseShortcuts('x'), []);
});

test('runShortcut executes steps in order through the runner', async () => {
  const shortcut: Shortcut = {
    id: 's',
    name: 'Night',
    steps: [
      { kind: 'picture', mode: 'cinema' },
      { kind: 'launch', appId: 'plex' },
      { kind: 'input', inputId: 'com.webos.app.hdmi2' },
      { kind: 'volume', value: 10 },
      { kind: 'delay', seconds: 2 },
    ],
  };
  const log: string[] = [];
  await runShortcut(shortcut, {
    launch: async (id) => void log.push(`launch:${id}`),
    system: async (uri, payload) => void log.push(`system:${uri}:${JSON.stringify(payload)}`),
    wait: async (ms) => void log.push(`wait:${ms}`),
  });
  assert.deepEqual(log, [
    'system:luna://com.webos.settingsservice/setSystemSettings:{"category":"picture","settings":{"pictureMode":"cinema"}}',
    'launch:plex',
    'launch:com.webos.app.hdmi2',
    'system:luna://audio/setVolume:{"volume":10}',
    'wait:2000',
  ]);
});

test('runShortcut aborts at the first failing step', async () => {
  const shortcut: Shortcut = {
    id: 's',
    name: 'Fail',
    steps: [
      { kind: 'launch', appId: 'ok' },
      { kind: 'launch', appId: 'boom' },
      { kind: 'launch', appId: 'never' },
    ],
  };
  const launched: string[] = [];
  await assert.rejects(
    runShortcut(shortcut, {
      launch: async (id) => {
        launched.push(id);
        if (id === 'boom') throw new Error('nope');
      },
      system: async () => {},
      wait: async () => {},
    }),
    /nope/,
  );
  assert.deepEqual(launched, ['ok', 'boom']);
});

test('describeStep resolves names and falls back to ids', () => {
  const names = {
    app: (id: string) => (id === 'plex' ? 'Plex' : id),
    input: (id: string) => (id === 'com.webos.app.hdmi1' ? 'PlayStation 5' : id),
  };
  assert.equal(describeStep({ kind: 'launch', appId: 'plex' }, names), 'Open Plex');
  assert.equal(describeStep({ kind: 'launch', appId: 'x' }, names), 'Open x');
  assert.equal(
    describeStep({ kind: 'input', inputId: 'com.webos.app.hdmi1' }, names),
    'Switch to PlayStation 5',
  );
  assert.equal(describeStep({ kind: 'volume', value: 12 }, {}), 'Set volume to 12');
  assert.equal(describeStep({ kind: 'picture', mode: 'cinema' }, {}), 'Picture mode: cinema');
  assert.equal(describeStep({ kind: 'delay', seconds: 3 }, {}), 'Wait 3s');
});
