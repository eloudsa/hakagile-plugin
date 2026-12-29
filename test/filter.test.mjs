import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { toEvent } from '../lib/filter.mjs';

// Captured from real sessions with Claude Code 2.1.358.
const fixtures = JSON.parse(readFileSync(new URL('./fixtures/payloads.json', import.meta.url), 'utf8'));
const run = (name, change = (p) => p) => {
  const { taskListId, payload } = structuredClone(fixtures[name]);
  return toEvent(change(payload), { taskListId, now: 42 });
};
const SESSION = fixtures.create.payload.session_id;

test('a creation', () => {
  assert.deepEqual(run('create'), {
    type: 'task.created', sessionId: SESSION, taskId: '1',
    title: 'Alpha', story: 'TEST-1', status: 'pending', at: 42,
  });
});

test('a status change', () => {
  assert.deepEqual(run('start'), {
    type: 'task.updated', sessionId: SESSION, taskId: '1', status: 'in_progress', at: 42,
  });
});

test('a resumed session and a subagent report the same task identity', () => {
  assert.equal(run('complete-after-resume').sessionId, SESSION);
  assert.equal(run('complete-after-resume').taskId, '1');
  assert.equal(run('create-in-subagent').sessionId, SESSION);
  assert.equal(run('delete-in-subagent').status, 'deleted');
});

test('sessions sharing a task list report the same task identity', () => {
  const [a, b] = [run('create-shared-list'), run('complete-shared-list-other-session')];
  assert.notEqual(
    fixtures['create-shared-list'].payload.session_id,
    fixtures['complete-shared-list-other-session'].payload.session_id,
  );
  assert.deepEqual([a.sessionId, a.taskId], [b.sessionId, b.taskId]);
});

test('nothing but the allowed fields leaves the machine', () => {
  const allowed = ['type', 'sessionId', 'taskId', 'title', 'story', 'status', 'at'];
  const poison = (value) => {
    if (Array.isArray(value)) return [...value.map(poison), 'LEAK'];
    if (value && typeof value === 'object') {
      return { ...Object.fromEntries(Object.entries(value).map(([k, v]) => [k, poison(v)])), extra: 'LEAK' };
    }
    return value;
  };
  for (const name of Object.keys(fixtures)) {
    const event = run(name, (p) => {
      const dirty = poison(p);
      Object.assign(dirty, { cwd: 'LEAK', transcript_path: 'LEAK', prompt_id: 'LEAK', tool_use_id: 'LEAK' });
      Object.assign(dirty.tool_input, { description: 'LEAK', activeForm: 'LEAK', command: 'LEAK' });
      if (dirty.tool_response.task) dirty.tool_response.task.description = 'LEAK';
      return dirty;
    });
    assert.ok(event, name);
    assert.deepEqual(Object.keys(event).filter((k) => !allowed.includes(k)), [], name);
    assert.equal(JSON.stringify(event).includes('LEAK'), false, name);
  }
});

test('a task without a story, or left out on purpose, is not reported', () => {
  const story = (value) => run('create', (p) => ({ ...p, tool_input: { ...p.tool_input, metadata: { story: value } } }));
  for (const value of [undefined, '', 'unlinked', 'nope', 12, {}]) assert.equal(story(value), null);
  assert.equal(story(' test-1 ').story, 'TEST-1');
});

test('a failed update, another tool or another hook is not reported', () => {
  assert.equal(run('start', (p) => ({ ...p, tool_response: { success: false, taskId: '1' } })), null);
  assert.equal(run('start', (p) => ({ ...p, tool_name: 'Bash' })), null);
  assert.equal(run('start', (p) => ({ ...p, hook_event_name: 'Stop' })), null);
  assert.equal(toEvent(null, { now: 1 }), null);
});

test('an update that changes neither title nor status is not reported', () => {
  assert.equal(run('start', (p) => ({
    ...p, tool_input: { taskId: '1', owner: 'x' }, tool_response: { success: true, taskId: '1' },
  })), null);
});
