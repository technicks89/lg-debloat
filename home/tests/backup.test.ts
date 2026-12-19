import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BACKUP_FILE, backupCommand, encodeBase64, parseBackup } from '../src/backup.ts';
import { defaults } from '../src/storage.ts';

test('settings backups survive any text and only accept Home preferences', () => {
  const preferences = {
    ...defaults,
    favorites: ['plex'],
    weatherLocation: { name: "Zürich 'Altstadt' 中文", latitude: 47.37, longitude: 8.54 },
  };
  const command = backupCommand(preferences as typeof defaults);
  const payload = /printf '%s' '([^']*)' \| base64 -d > /.exec(command)?.[1];
  assert.ok(payload && /^[A-Za-z0-9+/=]+$/.test(payload));
  assert.ok(command.endsWith(`mv ${BACKUP_FILE}.tmp ${BACKUP_FILE}`));
  const decoded = Buffer.from(payload, 'base64').toString('utf8');
  assert.deepEqual(JSON.parse(decoded), JSON.parse(JSON.stringify(preferences)));
  assert.equal(encodeBase64('é'), Buffer.from('é').toString('base64'));
  assert.deepEqual(parseBackup(decoded)?.favorites, ['plex']);
  assert.equal(parseBackup('{"returnValue":true,"devices":[]}'), null);
  assert.equal(parseBackup('not json'), null);
  assert.equal(parseBackup(''), null);
});
