import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { storiesToValidate } from '../lib/asks.mjs';
import { awaited, claim, concerns, expect, settle, startWatch, stopWatch } from '../lib/watch.mjs';

process.env.HAKAGILE_STATE_DIR = mkdtempSync(join(tmpdir(), 'hakagile-'));
const link = { root: '/repo' };
const MINUTE = 60_000;

test('the stories to validate are those named with the request', () => {
  for (const [message, keys] of [
    ['**HAKA-12** and **HAKA-13** wait for your validation.\n\nHAKA-14 is next.', ['HAKA-12', 'HAKA-13']],
    ['## À valider\n\n- **HAKA-12** : ouvre-la.\n- Regarde.\n- **HAKA-13** : ouvre-la.\n\n## Ensuite\nHAKA-14', ['HAKA-12', 'HAKA-13']],
    ['Est-ce que tu valides ? HAKA-12 est à valider, HAKA-12 seule.', ['HAKA-12']],
    ["HAKA-12 est validée. Plus aucune story n'attend ta validation.", []],
    ['Shall I go on with HAKA-12?', []],
    ['', []],
  ]) assert.deepEqual(storiesToValidate(message), keys, message);
});

test('a story is awaited for 30 minutes after Claude last named it', () => {
  expect(link, 's', ['HAKA-1'], 0);
  expect(link, 's', ['HAKA-2'], 20 * MINUTE);
  assert.deepEqual(awaited(link, 's', 29 * MINUTE), ['HAKA-1', 'HAKA-2']);
  assert.deepEqual(awaited(link, 's', 31 * MINUTE), ['HAKA-2']);
  expect(link, 's', [], 32 * MINUTE);
  assert.deepEqual(awaited(link, 's', 32 * MINUTE), ['HAKA-2']);
  assert.deepEqual(awaited(link, 's', 51 * MINUTE), []);
  assert.deepEqual(awaited(link, 'other', 0), []);
});

test('a story validated, on the board or by Claude, is no longer awaited', () => {
  expect(link, 'd', ['HAKA-1', 'HAKA-2'], 0);
  settle(link, 'd', ['HAKA-1', 'HAKA-9']);
  assert.deepEqual(awaited(link, 'd', 1), ['HAKA-2']);
  settle(link, 'd', ['HAKA-2']);
  assert.deepEqual(awaited(link, 'd', 1), []);
});

test('one watch runs at a time, and only one may tell a change', () => {
  const first = startWatch(link, 'w');
  const second = startWatch(link, 'w');
  const other = startWatch(link, 'w2');
  assert.equal(claim(link, 'w', first), false);
  assert.equal(claim(link, 'w', second), true);
  assert.equal(claim(link, 'w', second), false);
  const third = startWatch(link, 'w');
  stopWatch(link, 'w');
  assert.equal(claim(link, 'w', third), false);
  assert.equal(claim(link, 'w2', other), true);
  assert.equal(readdirSync(join(process.env.HAKAGILE_STATE_DIR, 'watch')).filter((f) => f.endsWith('.run')).length, 0);
});

test('only an answer on an awaited story wakes Claude up', () => {
  const keys = ['HAKA-1'];
  for (const change of [
    { key: 'HAKA-1', type: 'completed' }, { key: 'HAKA-1', type: 'reopened' }, { key: 'HAKA-1', type: 'moved' },
    { key: 'HAKA-1', type: 'comment' }, { key: 'HAKA-5', story: 'HAKA-1', type: 'comment' },
    { key: 'HAKA-5', story: 'HAKA-1', type: 'reopened' },
  ]) assert.equal(concerns(change, keys), true, JSON.stringify(change));
  for (const change of [
    { key: 'HAKA-2', type: 'completed' }, { key: 'HAKA-1', type: 'created' },
    { key: 'HAKA-5', story: 'HAKA-1', type: 'completed' }, { key: 'HAKA-5', story: 'HAKA-1', type: 'moved' },
  ]) assert.equal(concerns(change, keys), false, JSON.stringify(change));
});
