import assert from 'node:assert/strict';
import { test } from 'node:test';
import { IDLE_OFF_DEFAULT, parseIdleOff, validIdleOff } from '../src/power.ts';

test('idle power-off reads the watcher state and never trusts malformed values', () => {
  assert.equal(parseIdleOff('absent\n'), null);
  assert.equal(parseIdleOff('30\n'), 30);
  assert.equal(parseIdleOff('0\n'), 0);
  assert.equal(parseIdleOff('99999'), 1440);
  assert.equal(parseIdleOff('15; rm -rf /'), IDLE_OFF_DEFAULT);
  assert.equal(parseIdleOff(''), IDLE_OFF_DEFAULT);
  assert.ok(validIdleOff(0) && validIdleOff(240) && validIdleOff(1440));
  assert.ok(!validIdleOff(-1) && !validIdleOff(1441) && !validIdleOff(1.5) && !validIdleOff(NaN));
});
