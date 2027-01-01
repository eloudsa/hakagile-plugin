// Runs the real hook scripts, as Claude Code does, against a local server.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { realPath } from '../lib/config.mjs';

const fixtures = JSON.parse(readFileSync(new URL('./fixtures/payloads.json', import.meta.url), 'utf8'));
const script = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));

/** A linked repository with its own config, state and Hakagile server. */
async function setup(t, respond = () => ({}), board = () => ({})) {
  const base = mkdtempSync(join(tmpdir(), 'hakagile-'));
  const repo = join(base, 'repo');
  mkdirSync(join(repo, 'sub'), { recursive: true });
  const requests = [];
  const calls = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const { events, ...action } = JSON.parse(body);
    if (!events) {
      calls.push({ path: req.url, token: req.headers.authorization, ...action });
      const { delay = 0, status = 200, ...json } = board(calls.length);
      await new Promise((r) => setTimeout(r, delay));
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(json));
      return;
    }
    requests.push({ token: req.headers.authorization, events });
    const { status = 200, outcomes = events.map(() => 'applied'), delay = 0 } = respond(requests.length, events);
    await new Promise((r) => setTimeout(r, delay));
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ outcomes, project: { key: 'TEST', name: 'Test' } }));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/`;
  const env = {
    ...process.env, HAKAGILE_CONFIG_DIR: join(base, 'config'), HAKAGILE_STATE_DIR: join(base, 'state'),
    CLAUDE_PROJECT_DIR: repo,
  };
  delete env.CLAUDE_CODE_TASK_LIST_ID;
  const run = (path, input = '', { args = [], ...extra } = {}) => new Promise((resolve) => {
    const child = spawn(process.execPath, [script(path), ...args], { env: { ...env, ...extra } });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => resolve({ code, out }));
    child.stdin.end(input);
  });
  const hook = (name, extra) => run('hooks/report.mjs', JSON.stringify(fixtures[name].payload), extra);
  const link = () => {
    mkdirSync(join(base, 'config'), { recursive: true });
    writeFileSync(join(base, 'config', 'links.json'), JSON.stringify({ links: { [realPath(repo)]: { url, token: 'hkg_secret' } } }));
  };
  const queued = () => {
    try {
      return readdirSync(join(base, 'state', 'queue'), { recursive: true }).filter((f) => f.endsWith('.json'));
    } catch {
      return [];
    }
  };
  return { base, repo, run, hook, link, queued, requests, calls };
}

async function until(check) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail('timed out');
}
const sent = (requests) => requests.flatMap((r) => r.events);

test('events arrive in order, with the project token', async (t) => {
  const s = await setup(t);
  s.link();
  for (const name of ['create', 'start', 'complete-after-resume']) {
    assert.deepEqual(await s.hook(name), { code: 0, out: '' });
  }
  await until(() => sent(s.requests).length === 3);
  assert.deepEqual(sent(s.requests).map((e) => e.status), ['pending', 'in_progress', 'completed']);
  assert.equal(s.requests.at(-1).token, 'Bearer hkg_secret');
  await until(() => s.queued().length === 0);
});

test('a repository that is not linked reports nothing', async (t) => {
  const s = await setup(t);
  assert.deepEqual(await s.hook('create'), { code: 0, out: '' });
  assert.deepEqual(s.queued(), []);
});

test('a slow server does not delay the session', async (t) => {
  const s = await setup(t, () => ({ delay: 3000 }));
  s.link();
  const start = Date.now();
  await s.hook('create');
  assert.ok(Date.now() - start < 1500);
});

test('events refused for now are kept, then sent by the next hook', async (t) => {
  let up = true;
  const s = await setup(t, () => (up ? {} : { status: 503 }));
  s.link();
  up = false;
  await s.hook('create');
  await until(() => s.requests.length === 1);
  assert.equal(s.queued().length, 1);
  up = true;
  await until(() => !readdirSync(join(s.base, 'state', 'queue'), { recursive: true }).some((f) => f.endsWith('lock')));
  await s.run('hooks/report.mjs', JSON.stringify({ hook_event_name: 'Stop', session_id: 'x', cwd: s.repo }));
  await until(() => s.queued().length === 0);
});

test('a partial retry keeps only what was not applied', async (t) => {
  let up = false;
  const s = await setup(t, (_, events) => {
    return up ? {} : { outcomes: events.map((e) => (e.type === 'task.created' ? 'applied' : 'retry')) };
  });
  s.link();
  await s.hook('create');
  await until(() => s.queued().length === 0);
  await s.hook('start');
  await until(() => s.requests.length >= 2);
  assert.equal(s.queued().length, 1);
  up = true;
});

test('events queued together leave once each', async (t) => {
  const s = await setup(t, () => ({ delay: 100 }));
  s.link();
  await Promise.all(Array.from({ length: 6 }, () => s.hook('create')));
  await until(() => s.queued().length === 0);
  assert.equal(sent(s.requests).length, 6);
});

test('a lock left by a killed sender is taken over', async (t) => {
  let up = false;
  const s = await setup(t, () => (up ? {} : { status: 503 }));
  s.link();
  await s.hook('create');
  await until(() => s.requests.length === 1);
  const [dir] = readdirSync(join(s.base, 'state', 'queue'));
  const lock = join(s.base, 'state', 'queue', dir, 'lock');
  await until(() => { try { mkdirSync(lock); return true; } catch { return false; } });
  utimesSync(lock, new Date(0), new Date(0));
  up = true;
  await s.hook('start');
  await until(() => s.queued().length === 0);
});

test('an unreadable payload never fails the session', async (t) => {
  const s = await setup(t);
  s.link();
  assert.deepEqual(await s.run('hooks/report.mjs', 'not json'), { code: 0, out: '' });
  assert.deepEqual(await s.run('hooks/guard.mjs', 'not json'), { code: 0, out: '' });
});

test('the guard asks for a story, only in a linked repository', async (t) => {
  const s = await setup(t);
  const guard = (metadata, extra) => s.run('hooks/guard.mjs', JSON.stringify({
    hook_event_name: 'PreToolUse', tool_name: 'TaskCreate', cwd: s.repo, tool_input: { subject: 'A', metadata },
  }), extra);
  assert.equal((await guard(undefined)).code, 0);
  s.link();
  const refused = await guard(undefined);
  assert.equal(refused.code, 2);
  assert.match(refused.out, /metadata \{"story": "<KEY-N>"\}/);
  assert.match(refused.out, /create_story/);
  assert.equal((await guard({ story: 'TEST-1' })).code, 0);
  assert.equal((await guard({ story: 'unlinked' })).code, 0);
  assert.equal((await guard(undefined, { CLAUDE_PROJECT_DIR: join(s.repo, 'sub') })).code, 2);
  assert.equal((await guard(undefined, { CLAUDE_PROJECT_DIR: `${s.repo}-other` })).code, 0);
});

test('a session learns the story rule as it starts, only in a linked repository', async (t) => {
  const s = await setup(t);
  const start = () => s.run('hooks/report.mjs', JSON.stringify({
    hook_event_name: 'SessionStart', source: 'startup', session_id: 'a', cwd: s.repo,
  }));
  assert.deepEqual(await start(), { code: 0, out: '' });
  s.link();
  const { code, out } = await start();
  assert.equal(code, 0);
  const { hookEventName, additionalContext } = JSON.parse(out).hookSpecificOutput;
  assert.equal(hookEventName, 'SessionStart');
  assert.match(additionalContext, /metadata \{"story": "<KEY-N>"\}/);
  assert.match(additionalContext, /get_story/);
  assert.match(additionalContext, /without being asked/);
  assert.match(additionalContext, /create_story.*requested_by_owner.*start_story/s);
  assert.match(additionalContext, /plan .*already under way/s);
  assert.match(additionalContext, /subagent/);
  assert.match(additionalContext, /asking the owner to validate it.*what to try.*finish_story only once/s);
  assert.doesNotMatch(additionalContext, /minutes/); // Claude finds almost everything quick
  assert.doesNotMatch(additionalContext, /ask the user/);
  assert.equal(additionalContext.includes('hkg_secret'), false);
  assert.equal((await s.hook('create')).out, '');
});

test('a wait and its end are reported from one hook to the next', async (t) => {
  const s = await setup(t);
  const waiting = (hook_event_name, fields) => s.run('hooks/waiting.mjs', JSON.stringify({
    hook_event_name, session_id: 'a', cwd: s.repo, ...fields,
  }));
  assert.deepEqual(await waiting('Stop'), { code: 0, out: '' });
  assert.deepEqual(s.queued(), []);
  s.link();
  const tool = { tool_name: 'Bash', tool_input: { command: 'secret' } };
  for (const [name, fields] of [['PermissionRequest', tool], ['PostToolUse', tool], ['PostToolUse', tool],
    ['Stop', { last_assistant_message: 'The secret is out.' }], ['Stop', { last_assistant_message: 'Shall I keep the secret?' }],
    ['UserPromptSubmit']]) {
    assert.deepEqual(await waiting(name, fields), { code: 0, out: '' });
  }
  await until(() => sent(s.requests).length === 4);
  assert.deepEqual(sent(s.requests).map((e) => e.waiting), ['permission', 'none', 'answer', 'none']);
  assert.equal(JSON.stringify(sent(s.requests)).includes('secret'), false);
  assert.deepEqual(await s.run('hooks/waiting.mjs', 'not json'), { code: 0, out: '' });
});

test('a session continued under another id ends the wait and updates the tasks of the first', async (t) => {
  const s = await setup(t);
  s.link();
  const journal = (id) => join(s.base, `${id}.jsonl`);
  const run = (path, session_id, hook_event_name, fields) => s.run(path, JSON.stringify({
    hook_event_name, session_id, cwd: s.repo, transcript_path: journal(session_id), ...fields,
  }));
  const update = {
    tool_name: 'TaskUpdate', tool_input: { taskId: '5', status: 'completed' },
    tool_response: { success: true, taskId: '5', statusChange: { from: 'in_progress', to: 'completed' } },
  };
  await run('hooks/waiting.mjs', 'old', 'PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'secret' } });
  writeFileSync(journal('old'), `${JSON.stringify({ type: 'continued-in', sessionId: 'old', continuedInSessionId: 'new' })}\n`);
  assert.deepEqual(await run('hooks/waiting.mjs', 'new', 'PostToolUse', { ...update, duration_ms: 1 }), { code: 0, out: '' });
  assert.deepEqual(await run('hooks/report.mjs', 'new', 'PostToolUse', update), { code: 0, out: '' });
  await until(() => sent(s.requests).length === 3);
  assert.deepEqual(sent(s.requests).map((e) => [e.sessionId, e.waiting ?? e.status]), [
    ['old', 'permission'], ['old', 'none'], ['old', 'completed'],
  ]);
});

test('what the owner changed on the board comes with their next message, once', async (t) => {
  const change = { id: 'e1', key: 'TEST-1', title: 'Story', column: 'Done', type: 'completed', text: '' };
  let answer = { at: Date.now(), changes: [change], more: false };
  const s = await setup(t, undefined, () => answer);
  const prompt = (session_id = 'a') => s.run('hooks/changes.mjs', JSON.stringify({
    hook_event_name: 'UserPromptSubmit', session_id, cwd: s.repo, prompt: 'secret',
  }));
  assert.deepEqual(await prompt(), { code: 0, out: '' });
  s.link();
  // The first message of a session has nothing before it.
  assert.deepEqual(await prompt(), { code: 0, out: '' });
  assert.equal(s.calls.length, 0);

  const { code, out } = await prompt();
  assert.equal(code, 0);
  const { hookEventName, additionalContext } = JSON.parse(out).hookSpecificOutput;
  assert.equal(hookEventName, 'UserPromptSubmit');
  assert.match(additionalContext, /TEST-1 "Story": validated/);
  assert.deepEqual(Object.keys(s.calls[0]).sort(), ['action', 'path', 'since', 'token']);
  assert.equal(s.calls[0].path, '/claudeBacklog');
  assert.equal(s.calls[0].action, 'changes');
  assert.equal(s.calls[0].token, 'Bearer hkg_secret');

  assert.deepEqual(await prompt(), { code: 0, out: '' });
  answer = { error: 'unavailable' };
  assert.deepEqual(await prompt(), { code: 0, out: '' });
  assert.deepEqual(await s.run('hooks/changes.mjs', 'not json'), { code: 0, out: '' });
});

test('a slow board does not hold the message, and its changes come with the next one', async (t) => {
  const change = { id: 'e1', key: 'TEST-1', title: 'Story', column: 'Done', type: 'completed', text: '' };
  const s = await setup(t, undefined, (n) => ({ at: Date.now(), changes: [change], more: false, delay: n === 1 ? 2000 : 0 }));
  s.link();
  const prompt = () => s.run('hooks/changes.mjs', JSON.stringify({
    hook_event_name: 'UserPromptSubmit', session_id: 'a', cwd: s.repo,
  }), { HAKAGILE_CHANGES_TIMEOUT_MS: '300' });
  await prompt();
  const start = Date.now();
  assert.deepEqual(await prompt(), { code: 0, out: '' });
  assert.ok(Date.now() - start < 1500);
  assert.match((await prompt()).out, /TEST-1/);
});

const toValidate = 'It is ready. TEST-1 is waiting for your validation.';
const validated = { id: 'v', key: 'TEST-1', title: 'Story', column: 'Done', type: 'completed', text: '' };
const fast = { HAKAGILE_WATCH_INTERVAL_MS: '50' };
/** The watch and the message hook of one session. */
const watching = (s, extra = fast) => ({
  prompt: () => s.run('hooks/changes.mjs', JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'a', cwd: s.repo, prompt: 'secret' })),
  watch: (fields) => s.run('hooks/watch.mjs', JSON.stringify({
    hook_event_name: 'Stop', session_id: 'a', cwd: s.repo, last_assistant_message: toValidate, ...fields,
  }), extra),
});

test('a validation on the board wakes Claude up, and is told once', async (t) => {
  let changes = [];
  const s = await setup(t, undefined, () => ({ at: Date.now(), changes, more: false }));
  s.link();
  const { prompt, watch } = watching(s);
  await prompt();
  const watched = watch();
  await until(() => s.calls.length >= 2);
  // Told with the next message, and not worth a turn.
  changes = [{ ...validated, id: 'o', key: 'TEST-2', title: 'Other' }];
  const before = s.calls.length;
  await until(() => s.calls.length >= before + 2);
  changes = [...changes, validated];
  const { code, out } = await watched;
  assert.equal(code, 2);
  assert.match(out, /TEST-2 "Other": validated[\s\S]*TEST-1 "Story": validated/);
  assert.match(out, /wrote no message/);
  assert.deepEqual(Object.keys(s.calls[0]).sort(), ['action', 'path', 'since', 'token']);
  assert.equal(JSON.stringify(s.calls).includes('waiting for your'), false);
  assert.deepEqual(await prompt(), { code: 0, out: '' });
  // Nothing is awaited any more.
  assert.deepEqual(await watch({ last_assistant_message: 'Noted.' }), { code: 0, out: '' });
});

test('nothing is asked to Hakagile while no story awaits validation', async (t) => {
  const s = await setup(t, undefined, () => ({ at: Date.now(), changes: [validated], more: false }));
  const { prompt, watch } = watching(s);
  assert.deepEqual(await watch(), { code: 0, out: '' });
  s.link();
  await prompt();
  assert.deepEqual(await watch({ last_assistant_message: 'Done. Shall I go on?' }), { code: 0, out: '' });
  // Claude has just finished the story, at the owner's word.
  const watched = watch();
  await watched;
  await watch({ last_assistant_message: toValidate, hook_event_name: 'PostToolUse', tool_input: { key: 'test-1' } });
  const calls = s.calls.length;
  assert.deepEqual(await watch({ last_assistant_message: 'Finished.' }), { code: 0, out: '' });
  assert.equal(s.calls.length, calls);
  assert.deepEqual(await s.run('hooks/watch.mjs', 'not json'), { code: 0, out: '' });
});

test("the owner's message ends the watch, and tells the change itself", async (t) => {
  let changes = [];
  const s = await setup(t, undefined, () => ({ at: Date.now(), changes, more: false }));
  s.link();
  const { prompt, watch } = watching(s, { HAKAGILE_WATCH_INTERVAL_MS: '400' });
  await prompt();
  const watched = watch();
  await until(() => s.calls.length === 1);
  changes = [validated];
  assert.match((await prompt()).out, /TEST-1 .*: validated/);
  assert.deepEqual(await watched, { code: 0, out: '' });
  const calls = s.calls.length;
  assert.deepEqual(await watch({ last_assistant_message: 'Noted.' }), { code: 0, out: '' });
  assert.equal(s.calls.length, calls);
});

test('a watch goes on when Hakagile is down, ends when it refuses, and after its time', async (t) => {
  let respond = (n) => (n < 3 ? { error: 'down' } : { at: Date.now(), changes: [validated], more: false });
  const s = await setup(t, undefined, (n) => respond(n));
  s.link();
  const { prompt, watch } = watching(s);
  await prompt();
  assert.equal((await watch()).code, 2);
  respond = () => ({ status: 429 });
  const calls = s.calls.length;
  assert.deepEqual(await watch(), { code: 0, out: '' });
  assert.equal(s.calls.length, calls + 1);
  respond = () => ({ at: Date.now(), changes: [], more: false });
  const short = watching(s, { ...fast, HAKAGILE_WATCH_MS: '300' });
  assert.deepEqual(await short.watch(), { code: 0, out: '' });
});

test('the usage of a turn is measured from the start of the session', async (t) => {
  const s = await setup(t);
  const transcript_path = join(s.base, 'journal.jsonl');
  const entry = (type, message) => `${JSON.stringify({ type, timestamp: new Date().toISOString(), message })}\n`;
  const answer = (id, output_tokens) => entry('assistant', { id, content: [{ type: 'text', text: 'secret' }], usage: { output_tokens } });
  const usage = (hook_event_name, fields) => s.run('hooks/usage.mjs', JSON.stringify({
    hook_event_name, session_id: 'a', cwd: s.repo, transcript_path, ...fields,
  }));
  writeFileSync(transcript_path, answer('before', 1000));
  assert.deepEqual(await usage('Stop'), { code: 0, out: '' });
  assert.throws(() => readdirSync(join(s.base, 'state')));
  s.link();
  assert.deepEqual(await usage('SessionStart', { source: 'startup' }), { code: 0, out: '' });
  writeFileSync(transcript_path, answer('before', 1000).replace(/"timestamp":"\d+/, '"timestamp":"2020') + entry('user', { content: 'secret' }) + answer('m', 12));
  assert.deepEqual(await usage('PermissionRequest', { tool_name: 'Bash' }), { code: 0, out: '' });
  assert.deepEqual(await usage('Stop'), { code: 0, out: '' });
  assert.deepEqual(await usage('SessionEnd'), { code: 0, out: '' });
  await until(() => sent(s.requests).length === 1 && s.queued().length === 0);
  const [event] = sent(s.requests);
  assert.equal(event.type, 'session.usage');
  assert.equal(event.stories[0].tokens, 12);
  assert.equal(JSON.stringify(event).includes('secret'), false);
  assert.deepEqual(await usage('Stop', { transcript_path: join(s.base, 'missing.jsonl') }), { code: 0, out: '' });
  assert.deepEqual(await s.run('hooks/usage.mjs', 'not json'), { code: 0, out: '' });
});
