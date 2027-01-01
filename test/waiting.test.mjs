import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { nextWaiting, readMarker, writeMarker } from '../lib/waiting.mjs';

// The fields each event really carries, seen with Claude Code 2.1.358.
const payload = (hook_event_name, fields = {}) => ({
  session_id: 's', transcript_path: '/secret/t.jsonl', cwd: '/secret', scratchpad_dir: '/secret/tmp',
  prompt_id: 'p', permission_mode: 'default', hook_event_name, ...fields,
});
const bash = { tool_name: 'Bash', tool_input: { command: 'rm secret' } };
const ask = { tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: 'Secret?' }] } };

/** Plays [steps] in order, one second apart; returns what is sent. */
function play(steps, options = {}) {
  let marker = null;
  return steps.map((step, i) => {
    const next = nextWaiting(step, { marker, now: 10_000 + i * 1000, ...options });
    if (next.marker !== undefined) marker = next.marker;
    return next.event ? [next.event.waiting, next.event.tool].filter(Boolean).join(' ') : null;
  });
}

test('a permission is awaited until the tool has run', () => {
  assert.deepEqual(play([
    payload('PermissionRequest', bash),
    payload('PostToolUse', { ...bash, duration_ms: 5000 }),
    payload('PostToolUse', { ...bash, duration_ms: 5 }),
  ]), ['permission Bash', 'none', null]);
});

test('a question and a plan to approve are awaited as an answer', () => {
  assert.deepEqual(play([
    payload('PermissionRequest', ask),
    payload('PostToolUse', { ...ask, tool_input: { ...ask.tool_input, answers: { a: 'b' } }, duration_ms: 5000 }),
    payload('PermissionRequest', { tool_name: 'ExitPlanMode', tool_input: {} }),
  ]), ['answer', 'none', 'answer']);
});

const stop = (last_assistant_message, fields = {}) =>
  payload('Stop', { background_tasks: [], ...(last_assistant_message !== undefined && { last_assistant_message }), ...fields });
const stateAfter = (message) => play([payload('PermissionRequest', bash), stop(message)])[1];

test('a turn that ends with a question is awaited as an answer, until the owner writes', () => {
  assert.deepEqual(play([
    stop('It is ready.\n\nShall I publish it?'), payload('UserPromptSubmit', { prompt: 'secret' }), payload('UserPromptSubmit'),
  ]), ['answer', 'none', null]);
});

test('a turn that ends without asking anything is not awaited, and ends the wait before it', () => {
  assert.deepEqual(play([stop("v2.25.0 is online.\n\nJe n'attends rien de toi.")]), [null]);
  assert.equal(stateAfter("v2.25.0 is online.\n\nJe n'attends rien de toi."), 'none');
});

test('a question counts in the last paragraph only, outside code and links', () => {
  for (const message of [
    'Veux-tu que je publie ?', '**Shall I?**', 'Shall I publish it? It takes a minute.\n', 'Lequel ?\n- A\n- B', '公開しますか？',
  ]) assert.equal(stateAfter(message), 'answer', message);
  for (const message of [
    'Why did it fail? The index was missing.\n\nIt is fixed.', 'See [the page](https://x.test/a?b=1).', 'See https://x.test/a?b=1',
    'The route is `/a?b`.', 'Run this:\n```\nls ?.txt\n```', '',
  ]) assert.equal(stateAfter(message), 'none', message);
});

test('a story to validate is awaited, wherever the message names it', () => {
  for (const message of [
    '## À valider : HAKAG-177\n\n1. Reload.\n\nExpected: nothing.', '**HAKAG-157 attend ta validation**, la seule.\n\nBonne soirée !',
    '**À valider**\n\n- **HAKA-12** : open it.\n- **HAKA-13** : open it too.\n\nDone.',
    'Please validate HAKA-12:\n\n1. Open it.', 'HAKA-12 is waiting for your validation.\n\nDone.',
  ]) assert.equal(stateAfter(message), 'answer', message);
  for (const message of [
    'HAKAG-157 est validée et dans Done.', 'HAKA-12 is validated.', "X7-5 est clôturée : plus aucune story n'attend ta validation.",
    'HAKA-12 is done: no story is waiting for your validation.', 'The form is validated on the server.', 'La validation en deux étapes est prête.',
  ]) assert.equal(stateAfter(message), 'none', message);
});

test('work left in the background does not hide a question', () => {
  const background_tasks = [{ id: 'b', type: 'shell', status: 'running', description: 'x' }];
  assert.deepEqual(play([stop('The tests are running.', { background_tasks })]), [null]);
  assert.deepEqual(play([stop('The tests are running. Which port?', { background_tasks })]), ['answer']);
});

test('a turn whose last message is unknown is awaited', () => {
  assert.deepEqual(play([stop(undefined)]), ['answer']);
});

test('the idle reminder changes nothing: it does not tell a question from finished work', () => {
  assert.deepEqual(play([stop('Done.'), payload('Notification', { notification_type: 'idle_prompt' })]), [null, null]);
});

test('a refusal, an interruption or a failure leaves the session to the owner', () => {
  assert.deepEqual(play([
    payload('PermissionRequest', bash), payload('Interrupt', { source: 'user', reason: 'permission_denied' }),
  ]), ['permission Bash', 'answer']);
  assert.deepEqual(play([payload('StopFailure', { error: 'secret' })]), ['answer']);
});

test('a tool that ran beside the request does not end the wait', () => {
  const read = { tool_name: 'Read', tool_input: { file_path: '/secret' } };
  assert.deepEqual(play([
    payload('PermissionRequest', bash),
    payload('PostToolUse', { ...read, duration_ms: 60_000 }), // started before the request
    payload('PostToolUse', { ...read, agent_id: 'sub', duration_ms: 1 }), // another agent's
    payload('PostToolUse', { ...read, duration_ms: 1 }), // started since: Claude went on
  ]), ['permission Bash', null, null, 'none']);
});

test('a failed tool ends the wait too', () => {
  assert.deepEqual(play([
    payload('PermissionRequest', bash), payload('PostToolUseFailure', { ...bash, duration_ms: 5000 }),
  ]), ['permission Bash', 'none']);
});

test('a late report of a tool does not end a newer wait', () => {
  const marker = { at: 20_000, agent: '', tool: '', input: '' };
  assert.deepEqual(nextWaiting(payload('PostToolUse', { ...bash, duration_ms: 1 }), { marker, now: 19_000 }), {});
});

test('a closed session awaits nothing', () => {
  assert.deepEqual(play([stop('Shall I?'), payload('SessionEnd', { reason: 'other' })]), ['answer', 'none']);
  assert.deepEqual(play([payload('SessionEnd', { reason: 'other' })]), [null]);
});

test('only the state and the name of the tool leave the machine', () => {
  const { event } = nextWaiting(payload('PermissionRequest', bash), { marker: null, now: 42 });
  assert.deepEqual(event, { type: 'session.state', sessionId: 's', waiting: 'permission', tool: 'Bash', at: 42 });
  for (const [name, fields] of [
    ['PermissionRequest', ask], ['Stop', { last_assistant_message: 'secret?', background_tasks: [] }],
    ['StopFailure', { error_details: 'secret' }], ['Interrupt', { reason: 'secret' }],
  ]) {
    const next = nextWaiting(payload(name, fields), { marker: null, now: 42 });
    assert.deepEqual(next.event, { type: 'session.state', sessionId: 's', waiting: 'answer', at: 42 });
  }
  // Nor is the input written in the local marker.
  assert.equal(JSON.stringify(nextWaiting(payload('PermissionRequest', bash), { marker: null, now: 42 })).includes('secret'), false);
});

test('sessions sharing a task list report under its name', () => {
  const { event } = nextWaiting(payload('Stop'), { marker: null, now: 42, taskListId: 'shared' });
  assert.equal(event.sessionId, 'shared');
});

test('an unknown event or a payload without a session is ignored', () => {
  assert.deepEqual(nextWaiting(payload('PreCompact'), { marker: null, now: 42 }), {});
  assert.deepEqual(nextWaiting({ hook_event_name: 'Stop' }, { marker: null, now: 42 }), {});
  assert.deepEqual(nextWaiting(null, { marker: null, now: 42 }), {});
});

test('ending a wait leaves alone a newer one, recorded meanwhile by another hook', () => {
  process.env.HAKAGILE_STATE_DIR = mkdtempSync(join(tmpdir(), 'hakagile-'));
  const link = { root: '/repo' };
  const [older, newer] = [{ at: 1 }, { at: 2 }];
  writeMarker(link, 's', newer);
  writeMarker(link, 's', null, older);
  assert.deepEqual(readMarker(link, 's'), newer);
  writeMarker(link, 's', null, newer);
  assert.equal(readMarker(link, 's'), null);
});
