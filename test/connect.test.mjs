// Runs the real commands of /hakagile:link, status and unlink, against a local Hakagile.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { realPath } from '../lib/config.mjs';
import { challengeOf, codeOf } from '../lib/connect.mjs';
import { SESSION_RULE } from '../lib/hook.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/hakagile.mjs', import.meta.url));
const TOKEN = 'hkg_secret';

/** A git repository, and a Hakagile where [approved] holds the approved challenges. */
async function setup(t) {
  const base = realPath(mkdtempSync(join(tmpdir(), 'hakagile-link-')));
  const repo = join(base, 'my repo');
  const bin = join(base, 'bin');
  mkdirSync(repo);
  mkdirSync(bin);
  execFileSync('git', ['init', '-q', repo]);
  // Stands for the claude command, which must never change the real machine here.
  writeFileSync(join(bin, 'claude'), `#!/bin/sh\necho "$PWD $*" >> "${base}/claude.log"\n`);
  chmodSync(join(bin, 'claude'), 0o755);

  const approved = new Set();
  const revoked = [];
  const answers = { refuse: 0 };
  let tokens = 0;
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const bearer = req.headers.authorization.replace('Bearer ', '');
    const reply = (status, json) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(json));
    };
    const project = { key: 'TEST', name: 'Test' };
    if (answers.refuse) return reply(answers.refuse, {});
    if (req.url !== '/claudeConnect') return reply(revoked.includes(bearer) ? 401 : 200, { project, outcomes: [] });
    if (JSON.parse(body).action === 'revoke') {
      revoked.push(bearer);
      return reply(200, { revoked: true });
    }
    if (!approved.delete(challengeOf(bearer))) return reply(200, { pending: true });
    return reply(200, { token: `${TOKEN}${++tokens}`, project });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());

  const env = {
    ...process.env, HAKAGILE_CONFIG_DIR: join(base, 'config'), HAKAGILE_STATE_DIR: join(base, 'state'),
    CLAUDE_CONFIG_DIR: join(base, 'claude'), PATH: `${bin}:${process.env.PATH}`,
    HAKAGILE_TEST_URL: `http://127.0.0.1:${server.address().port}`, HAKAGILE_NO_BROWSER: '1', HAKAGILE_POLL_MS: '20',
  };
  delete env.CLAUDE_CODE_ENABLE_TODO_TOOLS;
  const run = (args, extra = {}) => new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT, args[0], repo, ...args.slice(1)], { env: { ...env, ...extra } });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => resolve({ code, out }));
  });
  const start = async () => {
    const { code, out } = await run(['link-start', 'test']);
    assert.equal(code, 0, out);
    const url = new URL(/^Page: (.*)$/m.exec(out)[1]);
    return { out, url, fields: new URLSearchParams(url.hash.slice(1)) };
  };
  const link = async () => {
    approved.add((await start()).fields.get('challenge'));
    return run(['link-wait']);
  };
  const links = () => JSON.parse(readFileSync(join(base, 'config', 'links.json'), 'utf8')).links;
  const settingsFile = join(repo, '.claude', 'settings.local.json');
  const settings = () => JSON.parse(readFileSync(settingsFile, 'utf8'));
  const writeSettings = (text) => {
    mkdirSync(join(repo, '.claude'), { recursive: true });
    writeFileSync(settingsFile, text);
  };
  return { answers, approved, base, link, links, repo, revoked, run, settings, settingsFile, start, writeSettings };
}

test('the code is the one Hakagile derives', () => {
  const challenge = challengeOf('a'.repeat(43));
  assert.equal(challenge, 'ZtNPunH49FD35FWYhT5Tv8I7vRKQJ8uxMaL0_9eHjNA');
  assert.equal(codeOf(challenge), 'GVR4-T2WS');
});

test('the page receives the challenge in its fragment, and the secret stays on the machine', async (t) => {
  const s = await setup(t);
  const { out, url, fields } = await s.start();
  assert.equal(url.pathname, '/connect-claude');
  assert.equal(url.search, '');
  assert.equal(fields.get('repo'), 'my repo');
  assert.ok(Math.abs(Date.now() - Number(fields.get('at'))) < 10_000);
  assert.match(out, new RegExp(`^Code: ${codeOf(fields.get('challenge'))}$`, 'm'));
  const [file] = execFileSync('find', [join(s.base, 'state', 'requests'), '-type', 'f'], { encoding: 'utf8' }).trim().split('\n');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(out.includes(JSON.parse(readFileSync(file, 'utf8')).secret), false);
});

test('once authorized, the token is stored outside the repository and never shown', async (t) => {
  const s = await setup(t);
  const { fields } = await s.start();
  const waiting = s.run(['link-wait']);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(existsSync(join(s.base, 'config', 'links.json')), false);
  s.approved.add(fields.get('challenge'));
  const { code, out } = await waiting;
  assert.equal(code, 0, out);
  assert.match(out, /Linked .*my repo to Test \(TEST\)/);
  assert.ok(out.includes(SESSION_RULE), 'Claude gets the rule in the session that links');
  assert.equal(out.includes(TOKEN), false);
  assert.equal(s.links()[s.repo].token, `${TOKEN}1`);
  assert.equal(statSync(join(s.base, 'config', 'links.json')).mode & 0o777, 0o600);
  assert.equal(readFileSync(s.settingsFile, 'utf8').includes(TOKEN), false);
  assert.deepEqual(s.settings(), { env: { CLAUDE_CODE_ENABLE_TODO_TOOLS: '1' } });
  assert.equal(execFileSync('git', ['-C', s.repo, 'status', '--short'], { encoding: 'utf8' }), '');
});

test('without an authorization, nothing is linked', async (t) => {
  const s = await setup(t);
  await s.start();
  const { code, out } = await s.run(['link-wait'], { HAKAGILE_WAIT_MS: '200' });
  assert.equal(code, 1);
  assert.match(out, /expired/);
  assert.equal(existsSync(join(s.base, 'config', 'links.json')), false);
  assert.equal((await s.run(['link-wait'])).code, 1); // no request left
});

test('a passing failure is waited out, a refusal is not', async (t) => {
  const s = await setup(t);
  s.approved.add((await s.start()).fields.get('challenge'));
  s.answers.refuse = 503;
  const waiting = s.run(['link-wait']);
  await new Promise((r) => setTimeout(r, 300));
  s.answers.refuse = 0;
  assert.equal((await waiting).code, 0);

  await s.start();
  s.answers.refuse = 401;
  const { code, out } = await s.run(['link-wait']);
  assert.equal(code, 1);
  assert.match(out, /refused/);
});

test('linking again replaces the link and revokes the previous token', async (t) => {
  const s = await setup(t);
  await s.link();
  assert.match((await s.start()).out, /Already linked to Test \(TEST\)/);
  await s.link();
  assert.equal(s.links()[s.repo].token, `${TOKEN}2`);
  assert.deepEqual(s.revoked, [`${TOKEN}1`]);
});

test('the setup made by hand is removed, and nothing else', async (t) => {
  const s = await setup(t);
  const manual = (name) => ({ type: 'command', command: `node /x/hakagile/claude-plugin/hooks/${name}.mjs` });
  const own = { type: 'command', command: 'node mine.mjs' };
  s.writeSettings(JSON.stringify({
    permissions: { allow: ['Read'] },
    env: { MINE: '1', CLAUDE_CODE_ENABLE_TODO_TOOLS: '1' },
    hooks: {
      Stop: [{ hooks: [manual('report')] }, { hooks: [manual('waiting'), own] }],
      PreToolUse: [{ matcher: 'TaskCreate', hooks: [manual('guard')] }],
    },
  }));
  mkdirSync(join(s.repo, '.claude', 'skills'));
  const skill = join(s.repo, '.claude', 'skills', 'hakagile');
  symlinkSync('/x/hakagile/claude-plugin/skills/hakagile', skill);
  mkdirSync(join(s.base, 'claude'));
  writeFileSync(join(s.base, 'claude', '.claude.json'), JSON.stringify({
    projects: { [s.repo]: { mcpServers: { hakagile: { command: 'node', args: ['/x/hakagile/claude-plugin/bin/mcp.mjs'] } } } },
  }));

  assert.equal((await s.link()).code, 0);
  assert.deepEqual(s.settings(), {
    permissions: { allow: ['Read'] },
    env: { MINE: '1', CLAUDE_CODE_ENABLE_TODO_TOOLS: '1' },
    hooks: { Stop: [{ hooks: [own] }] },
  });
  assert.throws(() => readFileSync(skill));
  assert.equal(readFileSync(join(s.base, 'claude.log'), 'utf8').trim(), `${s.repo} mcp remove hakagile --scope local`);

  // The variable was there before: unlinking leaves it.
  await s.run(['unlink']);
  assert.equal(s.settings().env.CLAUDE_CODE_ENABLE_TODO_TOOLS, '1');
});

test('unreadable settings are left untouched, and said', async (t) => {
  const s = await setup(t);
  s.writeSettings('{ nope');
  const { code, out } = await s.link();
  assert.equal(code, 0);
  assert.match(out, /To do by hand: .*not valid JSON/);
  assert.equal(readFileSync(s.settingsFile, 'utf8'), '{ nope');
});

test('status tells what is linked, revoked or not linked', async (t) => {
  const s = await setup(t);
  assert.match((await s.run(['status'])).out, /not linked/);
  await s.link();
  const { out } = await s.run(['status']);
  assert.match(out, /Project: Test \(TEST\)/);
  assert.match(out, /Task tools: enabled/);
  assert.equal(out.includes(TOKEN), false);
  s.revoked.push(`${TOKEN}1`);
  assert.match((await s.run(['status'])).out, /revoked/);
});

test('unlinking revokes the token and undoes what linking added', async (t) => {
  const s = await setup(t);
  await s.link();
  assert.match((await s.run(['unlink'])).out, /Unlinked/);
  assert.deepEqual(s.revoked, [`${TOKEN}1`]);
  assert.deepEqual(s.links(), {});
  assert.deepEqual(s.settings(), {});

  await s.link();
  s.answers.refuse = 503;
  assert.match((await s.run(['unlink'])).out, /access still exists/);
  assert.deepEqual(s.links(), {});
});
