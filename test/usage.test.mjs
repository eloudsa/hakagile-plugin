import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { dayOf, measure, newState, toUsageEvents } from '../lib/usage.mjs';

const NOON = new Date(2026, 11, 30, 12).getTime();
const MIN = 60_000;

/** A journal written minute by minute, as Claude Code does. */
function session({ since = 0 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'hakagile-usage-'));
  const path = join(dir, 's.jsonl');
  writeFileSync(path, '');
  const state = newState(since);
  let calls = 0;
  const line = (minute, entry, file = path) =>
    appendFileSync(file, `${JSON.stringify({ timestamp: new Date(NOON + minute * MIN).toISOString(), ...entry })}\n`);
  const self = {
    dir, path, state, line,
    prompt: (minute, text = 'SECRET prompt') => line(minute, { type: 'user', message: { role: 'user', content: text } }),
    answer: (minute, tokens, content = [{ type: 'text', text: 'SECRET answer' }], id = `m${minute}`) =>
      line(minute, { type: 'assistant', message: { id, content, usage: { output_tokens: tokens } } }),
    /** A tool called at one minute, which ends at another. */
    tool: (from, to, name, input = {}, { toolUseResult, content = 'SECRET output', tokens = 0, is_error } = {}) => {
      const id = `call${++calls}`;
      self.answer(from, tokens, [{ type: 'tool_use', id, name, input }]);
      line(to, { type: 'user', toolUseResult, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, is_error }] } });
    },
    create: (minute, id, story) => self.tool(minute, minute, 'TaskCreate', { subject: 'SECRET', metadata: { story } }, { toolUseResult: { task: { id, subject: 'SECRET' } } }),
    update: (minute, taskId, status) => self.tool(minute, minute, 'TaskUpdate', { taskId, status }, { toolUseResult: { success: true, taskId } }),
    events: (asks) => {
      measure(state, path, asks);
      const events = toUsageEvents(state, 's', 42);
      for (const day of Object.values(state.days)) delete day.changed;
      return events;
    },
  };
  return self;
}
const stories = (events) => Object.fromEntries(
  events.flatMap((e) => e.stories).map(({ story, tokens, seconds }) => [story ?? '', [tokens, seconds / 60]]));

test('tokens and work time, without the time spent waiting for the owner', () => {
  const s = session();
  s.prompt(0);
  s.answer(2, 100);
  s.prompt(60);
  s.answer(63, 50);
  assert.deepEqual(s.events(), [{
    type: 'session.usage', sessionId: 's', day: '2026-12-30', stories: [{ tokens: 150, seconds: 300 }], at: 42,
  }]);
});

test('the lines of one message count its tokens once', () => {
  const s = session();
  s.prompt(0);
  s.answer(1, 100, undefined, 'm');
  assert.deepEqual(stories(s.events()), { '': [100, 1] });
  s.answer(2, 100, undefined, 'm');
  s.answer(3, 120, undefined, 'm');
  assert.deepEqual(stories(s.events()), { '': [120, 3] });
});

test('the work goes to the story whose task is under way, study included', () => {
  const s = session();
  s.create(0, '1', 'TEST-1');
  s.create(0, '2', 'test-2');
  s.prompt(1);
  s.answer(3, 10); // study, before any task starts
  s.update(4, '1', 'in_progress');
  s.answer(6, 20);
  s.update(7, '1', 'completed');
  s.update(7, '2', 'in_progress');
  s.answer(10, 40);
  s.update(11, '2', 'completed');
  s.answer(12, 5); // the end of the turn still belongs to it
  s.prompt(20);
  s.answer(21, 7); // another matter
  assert.deepEqual(stories(s.events()), { 'TEST-1': [30, 6], 'TEST-2': [45, 5], '': [7, 1] });
});

test('a story keeps the work as long as one of its tasks is open, or none exists yet', () => {
  const s = session();
  s.prompt(0);
  s.tool(1, 1, 'mcp__plugin_hakagile_hakagile__start_story', { key: '3' }, { content: [{ type: 'text', text: '{\n "story": {"key": "TEST-3"}}' }] });
  s.prompt(5);
  s.answer(6, 10);
  s.create(6, '1', 'TEST-3');
  s.create(6, '2', 'TEST-3');
  s.update(6, '1', 'in_progress');
  s.update(6, '1', 'completed');
  s.prompt(10);
  s.answer(11, 10);
  s.update(12, '2', 'deleted');
  s.prompt(20);
  s.answer(21, 1);
  assert.deepEqual(stories(s.events()), { 'TEST-3': [20, 4], '': [1, 1] });
});

test('a task left out of Hakagile, or refused, names no story', () => {
  const s = session();
  s.create(0, '1', 'unlinked');
  s.create(0, '2', 'TEST-1');
  s.prompt(0);
  s.update(0, '1', 'in_progress');
  s.tool(0, 0, 'TaskUpdate', { taskId: '2', status: 'in_progress' }, { is_error: true });
  s.answer(1, 10);
  assert.deepEqual(stories(s.events()), { '': [10, 1] });
});

test('questions, permissions and a sleeping computer are not work', () => {
  const s = session();
  s.prompt(0);
  s.tool(1, 50, 'AskUserQuestion');
  s.answer(51, 1);
  s.tool(52, 80, 'Bash', { command: 'SECRET' });
  s.answer(81, 1);
  s.tool(82, 600, 'Bash');
  // 1 + 1 + 1, then 2 of the 28 minutes before the request, 1, 1, and 30 at most.
  assert.equal(stories(s.events([NOON + 54 * MIN]))[''][1], 37);
});

test('the past copied by a fork, or before the plugin, does not count', () => {
  const s = session({ since: NOON + 10 * MIN });
  s.create(0, '1', 'TEST-1');
  s.update(1, '1', 'in_progress');
  s.answer(5, 1000);
  s.prompt(11);
  s.answer(12, 10);
  assert.deepEqual(stories(s.events()), { 'TEST-1': [10, 1] });
});

test('subagents add their tokens to the story of the moment, not their time', () => {
  const s = session();
  s.create(0, '1', 'TEST-1');
  s.prompt(1);
  s.update(2, '1', 'in_progress');
  s.tool(3, 9, 'Agent');
  mkdirSync(join(s.dir, 's', 'subagents', 'deeper'), { recursive: true });
  const message = (id, output_tokens) => ({ type: 'assistant', isSidechain: true, message: { id, content: [], usage: { output_tokens } } });
  s.line(4, message('a', 70), join(s.dir, 's', 'subagents', 'agent-a.jsonl'));
  s.line(5, message('b', 7), join(s.dir, 's', 'subagents', 'deeper', 'agent-b.jsonl'));
  assert.deepEqual(stories(s.events()), { 'TEST-1': [77, 8] });
  assert.deepEqual(s.events(), []);
});

test('only the days that changed are sent, with their totals', () => {
  const s = session();
  s.prompt(0);
  s.answer(1, 10);
  assert.equal(s.events().length, 1);
  assert.deepEqual(s.events(), []);
  s.prompt(24 * 60);
  s.answer(24 * 60 + 1, 5);
  s.answer(24 * 60 + 2, 5);
  const [event, ...others] = s.events();
  assert.deepEqual([event.day, event.stories, others], ['2026-12-31', [{ tokens: 10, seconds: 120 }], []]);
  assert.equal(dayOf(new Date(2026, 0, 2, 0, 5)), '2026-01-02');
});

test('a journal that cannot be understood gives nothing and breaks nothing', () => {
  const s = session();
  for (const raw of ['not "user" json', '"assistant"', '{"type":"assistant"}', '{"type":"user","message":null}', '[]', 'null']) appendFileSync(s.path, `${raw}\n`);
  s.line(1, { type: 'assistant', message: { content: 12, usage: 'many' } });
  s.line(1, { type: 'assistant', message: { content: [null, { type: 'tool_use' }], usage: { output_tokens: 'SECRET' } } });
  s.line(1, { type: 'user', message: { content: [null, { type: 'tool_result' }] } });
  assert.deepEqual(s.events(), []);
  appendFileSync(s.path, '{"type":"assistant","timest'); // still being written
  assert.deepEqual(s.events(), []);
});

test('no word of the journal leaves the machine, nor is kept', () => {
  const s = session();
  s.create(0, '1', 'TEST-1');
  s.create(0, '2', 'SECRET, not a key');
  s.prompt(1);
  s.update(1, '1', 'in_progress');
  s.tool(2, 3, 'Bash', { command: 'SECRET' });
  s.answer(4, 10);
  const events = s.events();
  for (const event of events) {
    assert.deepEqual(Object.keys(event), ['type', 'sessionId', 'day', 'stories', 'at']);
    for (const story of event.stories) assert.deepEqual(Object.keys(story).filter((k) => !['story', 'tokens', 'seconds'].includes(k)), []);
  }
  assert.equal(JSON.stringify([events, s.state]).includes('SECRET'), false);
});
