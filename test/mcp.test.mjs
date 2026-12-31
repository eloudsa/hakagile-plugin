// Runs the real MCP server, as Claude Code does, against a local Hakagile.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { realPath } from '../lib/config.mjs';

const SERVER = fileURLToPath(new URL('../scripts/mcp.mjs', import.meta.url));

/** An MCP session in a repository linked to a Hakagile answering [respond]. */
async function setup(t, respond = () => ({}), { linked = true } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'hakagile-mcp-'));
  const repo = join(base, 'repo');
  mkdirSync(repo);
  mkdirSync(join(base, 'config'));
  const requests = [];
  const http = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    requests.push({ path: req.url, token: req.headers.authorization, body: JSON.parse(body) });
    const { status = 200, json = {}, drop = false } = respond(requests.length);
    if (drop) return req.socket.destroy();
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(json));
  });
  await new Promise((r) => http.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${http.address().port}/claudeEvents`;
  if (linked) {
    writeFileSync(join(base, 'config', 'links.json'), JSON.stringify({ links: { [realPath(repo)]: { url, token: 'hkg_secret' } } }));
  }
  const child = spawn(process.execPath, [SERVER], {
    env: { ...process.env, HAKAGILE_CONFIG_DIR: join(base, 'config'), CLAUDE_PROJECT_DIR: repo },
  });
  t.after(() => { child.kill(); http.close(); });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const write = (text) => child.stdin.write(`${text}\n`);
  let id = 0;
  const request = async (method, params) => {
    write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }));
    const message = JSON.parse((await lines.next()).value);
    assert.equal(message.jsonrpc, '2.0');
    assert.equal(message.id, id);
    return message;
  };
  const tool = async (name, args = {}) => {
    const { result } = await request('tools/call', { name, arguments: args });
    return { failed: result.isError === true, text: result.content[0].text };
  };
  const links = (all) => writeFileSync(join(base, 'config', 'links.json'), JSON.stringify({ links: all }));
  const link = () => links({ [realPath(repo)]: { url, token: 'hkg_secret' } });
  const unlink = () => links({});
  const corrupt = () => writeFileSync(join(base, 'config', 'links.json'), '{');
  return { child, corrupt, link, request, requests, tool, unlink, write, next: async () => JSON.parse((await lines.next()).value) };
}

test('it introduces itself, whether or not the client names a version it knows', async (t) => {
  const s = await setup(t);
  const { result } = await s.request('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'x', version: '1' } });
  assert.equal(result.protocolVersion, '2025-03-26');
  assert.equal(result.serverInfo.name, 'hakagile');
  assert.ok(result.capabilities.tools);
  s.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }));
  const other = await s.request('initialize', { protocolVersion: '1999-01-01' });
  assert.equal(other.result.protocolVersion, '2025-06-18');
  assert.deepEqual((await s.request('ping')).result, {});
});

test('it offers the backlog tools, and says which ones only read', async (t) => {
  const s = await setup(t);
  const { tools } = (await s.request('tools/list')).result;
  assert.deepEqual(tools.map((x) => x.name), [
    'list_backlog', 'next_story', 'get_story', 'create_story', 'update_story', 'rank_stories', 'start_story', 'block_story',
    'unblock_story', 'finish_story',
  ]);
  assert.deepEqual(tools.filter((x) => x.annotations.readOnlyHint).map((x) => x.name), ['list_backlog', 'next_story', 'get_story']);
  for (const { inputSchema, description } of tools) {
    assert.equal(inputSchema.type, 'object');
    assert.ok(description);
  }
});

test('a tool calls the project of the repository, with its token', async (t) => {
  const s = await setup(t, () => ({ json: { story: { key: 'TEST-1', title: 'Story' } } }));
  const { failed, text } = await s.tool('get_story', { key: 'TEST-1' });
  assert.equal(failed, false);
  assert.deepEqual(JSON.parse(text), { story: { key: 'TEST-1', title: 'Story' } });
  assert.deepEqual(s.requests, [{ path: '/claudeBacklog', token: 'Bearer hkg_secret', body: { action: 'get', key: 'TEST-1' } }]);
});

test('each tool sends its own action and arguments, and nothing else', async (t) => {
  const s = await setup(t);
  await s.tool('list_backlog');
  await s.tool('next_story');
  await s.tool('start_story', { key: 'TEST-1', owner_confirmed: true, cwd: '/secret' });
  await s.tool('create_story', {
    type: 'bug', title: 'A', description: 'B', acceptance_criteria: ['C'], requested_by_owner: true, cwd: '/secret',
  });
  await s.tool('update_story', {
    key: 'TEST-1', title: 'A', description: '', acceptance_criteria: [{ title: 'C', met: true, cwd: '/secret' }], cwd: '/secret',
  });
  await s.tool('rank_stories', { keys: ['TEST-2', 'TEST-1'], after: 'TEST-3', cwd: '/secret' });
  await s.tool('finish_story', { key: 'TEST-1', owner_confirmed: true, cwd: '/secret' });
  await s.tool('block_story', { key: 'TEST-1', reason: 'Which project?', cwd: '/secret' });
  await s.tool('unblock_story', { key: 'TEST-1', cwd: '/secret' });
  const [list, next, start, create, update, rank, finish, block, unblock] = s.requests.map((r) => r.body);
  assert.deepEqual(list, { action: 'list' });
  assert.deepEqual(next, { action: 'next' });
  assert.deepEqual(start, { action: 'start', key: 'TEST-1', ownerConfirmed: true });
  const { requestId, ...story } = create;
  assert.ok(requestId);
  assert.deepEqual(story, { action: 'create', type: 'bug', title: 'A', description: 'B', acceptanceCriteria: ['C'], ownerRequested: true });
  assert.deepEqual(update, {
    action: 'update', key: 'TEST-1', title: 'A', description: '', acceptanceCriteria: [{ title: 'C', met: true }],
  });
  assert.deepEqual(rank, { action: 'rank', keys: ['TEST-2', 'TEST-1'], after: 'TEST-3' });
  assert.deepEqual(finish, { action: 'finish', key: 'TEST-1', ownerConfirmed: true });
  assert.deepEqual(block, { action: 'block', key: 'TEST-1', reason: 'Which project?' });
  assert.deepEqual(unblock, { action: 'unblock', key: 'TEST-1' });
});

test('a creation cut short is retried as the same request', async (t) => {
  const s = await setup(t, (n) => (n === 1 ? { drop: true } : { json: { story: { key: 'TEST-2' } } }));
  assert.equal((await s.tool('create_story', { type: 'bug', title: 'A' })).failed, false);
  assert.equal(s.requests.length, 2);
  assert.equal(s.requests[0].body.requestId, s.requests[1].body.requestId);
  await s.tool('create_story', { type: 'bug', title: 'A' });
  assert.notEqual(s.requests[2].body.requestId, s.requests[0].body.requestId);
});

test('a refusal tells Claude what to do', async (t) => {
  const answers = [
    [{ status: 409, json: { error: 'not_prioritised' } }, /ask the owner/i],
    [{ status: 409, json: { error: 'blocked' } }, /blocked/i],
    [{ status: 409, json: { error: 'done' } }, /only the owner/i],
    [{ status: 409, json: { error: 'not_validated' } }, /owner_confirmed/],
    [{ status: 409, json: { error: 'open_subtasks' } }, /sub-task/i],
    [{ status: 409, json: { error: 'not_in_backlog' } }, /start column/i],
    [{ status: 404, json: { error: 'unknown_story' } }, /no story/i],
    [{ status: 400, json: { error: 'invalid_request', message: 'title is too long' } }, /title is too long/],
    [{ status: 401, json: { error: 'invalid_token' } }, /link/i],
  ];
  const s = await setup(t, (n) => answers[n - 1][0]);
  for (const [, expected] of answers) {
    const { failed, text } = await s.tool('start_story', { key: 'TEST-1' });
    assert.equal(failed, true);
    assert.match(text, expected);
    assert.equal(text.includes('hkg_secret'), false);
  }
});

test('an unreachable Hakagile does not stop the work', async (t) => {
  const s = await setup(t, () => ({ status: 503, json: { error: 'unavailable' } }));
  const { failed, text } = await s.tool('list_backlog');
  assert.equal(failed, true);
  assert.match(text, /cannot be reached/);
  assert.equal(s.requests.length, 2);
});

test('a repository that is not linked says so', async (t) => {
  const s = await setup(t, undefined, { linked: false });
  const { failed, text } = await s.tool('list_backlog');
  assert.equal(failed, true);
  assert.match(text, /not linked/);
});

test('bad messages get an error and never end the server', async (t) => {
  const s = await setup(t);
  s.write('not json');
  assert.equal((await s.next()).error.code, -32700);
  assert.equal((await s.request('resources/list')).error.code, -32601);
  assert.equal((await s.request('tools/call', { name: 'delete_story' })).error.code, -32602);
  assert.deepEqual((await s.request('ping')).result, {});
});

test('it stops with the session', async (t) => {
  const s = await setup(t);
  const closed = new Promise((r) => s.child.on('close', r));
  s.child.stdin.end();
  assert.equal(await closed, 0);
});

test('a repository that is not linked is offered nothing', async (t) => {
  const s = await setup(t, undefined, { linked: false });
  assert.deepEqual((await s.request('tools/list')).result.tools, []);
  assert.equal((await s.request('initialize', { protocolVersion: '2025-06-18' })).result.instructions, undefined);
});

test('a repository linked or unlinked during the session gets or loses the tools at once', { timeout: 10_000 }, async (t) => {
  const s = await setup(t, undefined, { linked: false });
  const { result } = await s.request('initialize', { protocolVersion: '2025-06-18' });
  assert.equal(result.capabilities.tools.listChanged, true);
  s.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }));
  const changed = { jsonrpc: '2.0', method: 'notifications/tools/list_changed' };

  s.link();
  assert.deepEqual(await s.next(), changed);
  assert.equal((await s.request('tools/list')).result.tools.length, 10);

  s.unlink();
  assert.deepEqual(await s.next(), changed);
  assert.deepEqual((await s.request('tools/list')).result.tools, []);
});

test('links that cannot be read do not end the server', { timeout: 10_000 }, async (t) => {
  const s = await setup(t, undefined, { linked: false });
  s.corrupt();
  s.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }));
  assert.deepEqual((await s.request('ping')).result, {});
  s.link();
  assert.equal((await s.next()).method, 'notifications/tools/list_changed');
});

test('a link written again is not announced', { timeout: 10_000 }, async (t) => {
  const s = await setup(t);
  await s.request('initialize', { protocolVersion: '2025-06-18' });
  s.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }));
  await s.request('ping'); // the notification has been handled
  s.link();
  await new Promise((r) => setTimeout(r, 1500));
  // The next message is the answer, not an announcement.
  assert.deepEqual((await s.request('ping')).result, {});
});
