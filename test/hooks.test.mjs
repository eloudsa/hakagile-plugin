// Runs the real hook scripts, as Claude Code does, against a local server.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, utimesSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const fixtures = JSON.parse(readFileSync(new URL('./fixtures/payloads.json', import.meta.url), 'utf8'));
const script = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));

/** A linked repository with its own config, state and Hakagile server. */
async function setup(t, respond = () => ({})) {
  const base = mkdtempSync(join(tmpdir(), 'hakagile-'));
  const repo = join(base, 'repo');
  mkdirSync(join(repo, 'sub'), { recursive: true });
  const requests = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const { events } = JSON.parse(body);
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
  const link = () => run('bin/link.mjs', 'hkg_secret\n', { args: ['--url', url, repo] });
  const queued = () => {
    try {
      return readdirSync(join(base, 'state', 'queue'), { recursive: true }).filter((f) => f.endsWith('.json'));
    } catch {
      return [];
    }
  };
  return { base, repo, run, hook, link, queued, requests };
}

async function until(check) {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail('timed out');
}
const sent = (requests) => requests.flatMap((r) => r.events);

test('linking stores the token outside the repository, readable by the owner only', async (t) => {
  const s = await setup(t);
  const { code, out } = await s.link();
  assert.equal(code, 0, out);
  assert.match(out, /to Test \(TEST\)/);
  assert.equal(out.includes('hkg_secret'), false);
  assert.equal(statSync(join(s.base, 'config', 'links.json')).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(s.repo), ['sub']);
});

test('a refused token is not stored', async (t) => {
  const s = await setup(t, () => ({ status: 401 }));
  const { code, out } = await s.link();
  assert.equal(code, 1);
  assert.match(out, /refused this token/);
  assert.throws(() => statSync(join(s.base, 'config', 'links.json')));
});

test('events arrive in order, with the project token', async (t) => {
  const s = await setup(t);
  await s.link();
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
  const s = await setup(t, (n) => ({ delay: n > 1 ? 3000 : 0 }));
  await s.link();
  const start = Date.now();
  await s.hook('create');
  assert.ok(Date.now() - start < 1500);
});

test('events refused for now are kept, then sent by the next hook', async (t) => {
  let up = true;
  const s = await setup(t, () => (up ? {} : { status: 503 }));
  await s.link();
  up = false;
  await s.hook('create');
  await until(() => s.requests.length === 2);
  assert.equal(s.queued().length, 1);
  up = true;
  await until(() => !readdirSync(join(s.base, 'state', 'queue'), { recursive: true }).some((f) => f.endsWith('lock')));
  await s.run('hooks/report.mjs', JSON.stringify({ hook_event_name: 'Stop', session_id: 'x', cwd: s.repo }));
  await until(() => s.queued().length === 0);
});

test('a partial retry keeps only what was not applied', async (t) => {
  let up = false;
  const s = await setup(t, (n, events) => {
    if (n === 1) return {};
    return up ? {} : { outcomes: events.map((e) => (e.type === 'task.created' ? 'applied' : 'retry')) };
  });
  await s.link();
  await s.hook('create');
  await until(() => s.queued().length === 0);
  await s.hook('start');
  await until(() => s.requests.length >= 3);
  assert.equal(s.queued().length, 1);
  up = true;
});

test('events queued together leave once each', async (t) => {
  const s = await setup(t, () => ({ delay: 100 }));
  await s.link();
  await Promise.all(Array.from({ length: 6 }, () => s.hook('create')));
  await until(() => s.queued().length === 0);
  assert.equal(sent(s.requests).length, 6);
});

test('a lock left by a killed sender is taken over', async (t) => {
  let up = false;
  const s = await setup(t, (n) => (n === 1 || up ? {} : { status: 503 }));
  await s.link();
  await s.hook('create');
  await until(() => s.requests.length === 2);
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
  await s.link();
  assert.deepEqual(await s.run('hooks/report.mjs', 'not json'), { code: 0, out: '' });
  assert.deepEqual(await s.run('hooks/guard.mjs', 'not json'), { code: 0, out: '' });
});

test('the guard asks for a story, only in a linked repository', async (t) => {
  const s = await setup(t);
  const guard = (metadata, extra) => s.run('hooks/guard.mjs', JSON.stringify({
    hook_event_name: 'PreToolUse', tool_name: 'TaskCreate', cwd: s.repo, tool_input: { subject: 'A', metadata },
  }), extra);
  assert.equal((await guard(undefined)).code, 0);
  await s.link();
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
  await s.link();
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
  await s.link();
  const tool = { tool_name: 'Bash', tool_input: { command: 'secret' } };
  for (const [name, fields] of [['PermissionRequest', tool], ['PostToolUse', tool], ['PostToolUse', tool], ['Stop'], ['UserPromptSubmit']]) {
    assert.deepEqual(await waiting(name, fields), { code: 0, out: '' });
  }
  await until(() => sent(s.requests).length === 4);
  assert.deepEqual(sent(s.requests).map((e) => e.waiting), ['permission', 'none', 'answer', 'none']);
  assert.equal(JSON.stringify(sent(s.requests)).includes('secret'), false);
  assert.deepEqual(await s.run('hooks/waiting.mjs', 'not json'), { code: 0, out: '' });
});

test('unlinking stops the reports', async (t) => {
  const s = await setup(t);
  await s.link();
  assert.equal((await s.run('bin/link.mjs', '', { args: ['--remove', s.repo] })).code, 0);
  await s.hook('create');
  assert.deepEqual(s.queued(), []);
});
