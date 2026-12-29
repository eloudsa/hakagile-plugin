// What a link changes on the machine besides links.json: the variable that gives
// Claude its task tools, and the removal of the setup made by hand before this
// plugin existed, which would report every event twice.

import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const VARIABLE = 'CLAUDE_CODE_ENABLE_TODO_TOOLS';
const FILE = '.claude/settings.local.json';
const MANUAL_HOOK = /claude-plugin\/hooks\/(guard|report|waiting)\.mjs/;

function read(root) {
  try {
    return JSON.parse(readFileSync(join(root, FILE), 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return {};
    throw new Error(`${FILE} is not valid JSON`);
  }
}

function write(root, settings) {
  const path = join(root, FILE);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(settings, null, 2)}\n`);
  renameSync(tmp, path);
}

const git = (root, ...args) =>
  execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();

/** Keeps a file this machine alone needs out of the owner's commits. */
function ignore(root) {
  try {
    git(root, 'rev-parse', '--git-dir');
  } catch {
    return; // not a git repository
  }
  try {
    git(root, 'check-ignore', '-q', FILE);
  } catch {
    const exclude = resolve(root, git(root, 'rev-parse', '--git-path', 'info/exclude'));
    mkdirSync(dirname(exclude), { recursive: true });
    appendFileSync(exclude, `\n${FILE}\n`);
  }
}

function withoutManualHooks(hooks) {
  const kept = {};
  for (const [event, groups] of Object.entries(hooks)) {
    const left = groups
      .map((group) => ({ ...group, hooks: (group.hooks ?? []).filter((h) => !MANUAL_HOOK.test(h.command ?? '')) }))
      .filter((group) => group.hooks.length > 0);
    if (left.length > 0) kept[event] = left;
  }
  return kept;
}

export const hasTaskTools = (root) => read(root).env?.[VARIABLE] === '1';

/** Returns whether the variable had to be added, so that unlinking removes it. */
export function configure(root) {
  const settings = read(root);
  const added = settings.env?.[VARIABLE] !== '1';
  const next = { ...settings, env: { ...settings.env, [VARIABLE]: '1' } };
  if (settings.hooks) {
    next.hooks = withoutManualHooks(settings.hooks);
    if (Object.keys(next.hooks).length === 0) delete next.hooks;
  }
  if (JSON.stringify(next) !== JSON.stringify(settings)) write(root, next);
  ignore(root);
  return added;
}

export function removeVariable(root) {
  const { env = {}, ...settings } = read(root);
  if (!(VARIABLE in env)) return;
  delete env[VARIABLE];
  write(root, Object.keys(env).length > 0 ? { ...settings, env } : settings);
}

/** Removes the skill and the MCP server added by hand. Returns what is left to do. */
export function removeManualSetup(root) {
  const skill = join(root, '.claude/skills/hakagile');
  try {
    if (lstatSync(skill).isSymbolicLink() && /claude-plugin\/skills\/hakagile\/?$/.test(readlinkSync(skill))) unlinkSync(skill);
  } catch {
    // Not there.
  }

  const config = join(process.env.CLAUDE_CONFIG_DIR || homedir(), '.claude.json');
  if (!existsSync(config)) return [];
  let server;
  try {
    server = JSON.parse(readFileSync(config, 'utf8')).projects?.[root]?.mcpServers?.hakagile;
  } catch {
    return [];
  }
  if (!server?.args?.some((arg) => arg.includes('claude-plugin/bin/mcp.mjs'))) return [];
  try {
    execFileSync('claude', ['mcp', 'remove', 'hakagile', '--scope', 'local'], { cwd: root, stdio: 'ignore', timeout: 20_000 });
    return [];
  } catch {
    return ['claude mcp remove hakagile --scope local'];
  }
}
