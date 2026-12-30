// What Claude Code reads must match the files of the plugin.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

const at = (path) => new URL(`../${path}`, import.meta.url);
const json = (path) => JSON.parse(readFileSync(at(path), 'utf8'));

test('hooks and MCP server run scripts that exist', () => {
  const commands = Object.values(json('hooks/hooks.json').hooks).flat().flatMap((group) => group.hooks).map((h) => h.command);
  const args = Object.values(json('.mcp.json').mcpServers).flatMap((server) => server.args);
  assert.ok(commands.length > 0);
  for (const text of [...commands, ...args]) {
    const [, path] = /\$\{CLAUDE_PLUGIN_ROOT\}\/([\w./-]+)/.exec(text);
    assert.ok(existsSync(at(path)), path);
  }
});

test('the README gives examples and describes the columns', () => {
  const text = readFileSync(at('README.md'), 'utf8');
  for (const part of ['hakagile.com', 'hakagile.app', 'its number alone', 'How your columns are understood']) assert.ok(text.includes(part), part);
});

test('the skills name scripts that exist, and only the backlog one starts by itself', () => {
  for (const skill of readdirSync(at('skills'))) {
    const text = readFileSync(at(`skills/${skill}/SKILL.md`), 'utf8');
    assert.match(text, new RegExp(`^name: ${skill}$`, 'm'));
    assert.equal(/^disable-model-invocation: true$/m.test(text), skill !== 'backlog', skill);
    for (const [, path] of text.matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([\w./-]+)/g)) assert.ok(existsSync(at(path)), path);
  }
});
