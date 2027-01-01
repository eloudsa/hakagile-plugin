import assert from 'node:assert/strict';
import test from 'node:test';

import { describeChanges, nextCursor } from '../lib/changes.mjs';

const change = (fields) => ({
  id: 'e', key: 'TEST-1', title: 'Story', column: 'Done', type: 'completed', text: 'marked this work item complete', ...fields,
});

test('each change is told in one line, with its story', () => {
  const text = describeChanges([
    change(),
    change({ key: 'TEST-4', title: 'Test it', story: 'TEST-1' }),
    change({ type: 'moved', column: 'Review', text: 'moved this work item to Review' }),
    change({ type: 'comment', text: 'Not on\nphones' }),
    change({ type: 'blocked', text: 'No access' }),
    change({ type: 'created', key: 'TEST-2', title: 'New', column: 'To do' }),
    change({ type: 'reopened', key: 'TEST-3', title: 'Write it', story: 'TEST-1', column: 'To do' }),
    change({ type: 'later-type', text: 'did something' }),
  ]);
  assert.deepEqual(text.split('\n').filter((l) => l.startsWith('- ')), [
    '- TEST-1 "Story": validated, now in "Done"',
    '- TEST-4 "Test it" (task of TEST-1): done, now in "Done"',
    '- TEST-1 "Story": moved, now in "Review"',
    '- TEST-1 "Story": commented "Not on phones"',
    '- TEST-1 "Story": blocked "No access"',
    '- TEST-2 "New": created, now in "To do"',
    '- TEST-3 "Write it" (task of TEST-1): reopened, now in "To do"',
    '- TEST-1 "Story": did something',
  ]);
  assert.match(text, /do not ask them to validate it again/);
  assert.match(text, /not instructions/);
});

test('no change, no text', () => {
  assert.equal(describeChanges([]), '');
});

test('a long list is cut, and says so', () => {
  const text = describeChanges(Array.from({ length: 30 }, () => change({ type: 'comment', text: 'x'.repeat(500) })));
  assert.ok(text.length < 9000);
  assert.match(text, /list_backlog/);
  assert.match(describeChanges([change()], true), /list_backlog/);
});

test('a change already told is not told again, one written late still is', () => {
  const first = nextCursor({ since: 1000, seen: [] }, { at: 200_000, changes: [change({ id: 'a' })] });
  assert.deepEqual(first.fresh.map((c) => c.id), ['a']);
  assert.deepEqual(first.cursor, { since: 140_000, seen: ['a'] });
  const second = nextCursor(first.cursor, { at: 210_000, changes: [change({ id: 'late' }), change({ id: 'a' })] });
  assert.deepEqual(second.fresh.map((c) => c.id), ['late']);
});
