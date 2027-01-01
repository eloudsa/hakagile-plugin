import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { originOf } from '../lib/session.mjs';

const line = (entry) => `${JSON.stringify(entry)}\n`;
// The record Claude Code 2.1.358 leaves at the end of the journal it continues elsewhere.
const continuedIn = (from, to) => line({
  type: 'continued-in', timestamp: '2027-01-01T12:33:49.868Z', sessionId: from, continuedInSessionId: to,
});

/** A folder of journals and the payload of a session in it. */
function setup() {
  const base = mkdtempSync(join(tmpdir(), 'hakagile-'));
  process.env.HAKAGILE_STATE_DIR = join(base, 'state');
  const journal = (id) => join(base, `${id}.jsonl`);
  return { base, journal, payload: (id) => ({ session_id: id, transcript_path: journal(id) }) };
}

test('a session that continues another keeps the identity of the first', () => {
  const { journal, payload } = setup();
  writeFileSync(journal('a'), line({ type: 'user', text: 'x'.repeat(50_000) }) + continuedIn('a', 'b'));
  writeFileSync(journal('b'), line({ type: 'user' }) + continuedIn('b', 'c'));
  writeFileSync(journal('c'), line({ type: 'user' }));
  assert.equal(originOf(payload('c'), 1000), 'a');
  assert.equal(originOf(payload('b'), 1000), 'a');
  assert.equal(originOf(payload('a'), 1000), 'a');
});

test('an ordinary session keeps its own identity', () => {
  const { base, journal, payload } = setup();
  writeFileSync(journal('a'), line({ type: 'user' }) + continuedIn('a', 'b'));
  writeFileSync(journal('other'), line({ type: 'user', text: '"continued-in" other' }));
  mkdirSync(join(base, 'folder.jsonl'));
  assert.equal(originOf(payload('other'), 1000), 'other');
});

test('the record may come just after the first event of the new session, then is no longer looked for', () => {
  const { journal, payload } = setup();
  writeFileSync(journal('a'), line({ type: 'user' }));
  assert.equal(originOf(payload('b'), 1000), 'b');
  assert.equal(originOf(payload('late'), 1000), 'late');
  appendFileSync(journal('a'), continuedIn('a', 'b'));
  assert.equal(originOf(payload('b'), 2000), 'a');
  appendFileSync(journal('a'), continuedIn('a', 'late'));
  assert.equal(originOf(payload('late'), 1000 + 61_000), 'late');
});

test('the identity survives the journal it was read from', () => {
  const { journal, payload } = setup();
  writeFileSync(journal('a'), continuedIn('a', 'b'));
  assert.equal(originOf(payload('b'), 1000), 'a');
  writeFileSync(journal('a'), '');
  assert.equal(originOf(payload('b'), 2000), 'a');
});

test('journals that loop, cannot be read or are missing never fail', () => {
  const { journal, payload } = setup();
  writeFileSync(journal('a'), continuedIn('a', 'b'));
  writeFileSync(journal('b'), continuedIn('b', 'a'));
  assert.equal(typeof originOf(payload('b'), 1000), 'string');
  writeFileSync(journal('c'), '{"type":"continued-in", broken\n');
  assert.equal(originOf(payload('d'), 1000), 'd');
  assert.equal(originOf({ session_id: 'e' }, 1000), 'e');
  assert.equal(originOf({ session_id: 'e', transcript_path: '/missing/e.jsonl' }, 1000), 'e');
  assert.equal(originOf({}, 1000), undefined);
});
