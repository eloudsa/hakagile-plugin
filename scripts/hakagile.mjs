#!/usr/bin/env node
// What /hakagile:link, /hakagile:status and /hakagile:unlink run. Linking takes two
// commands, because Claude only reads an output once the command has ended, and the
// owner needs the code before they approve.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

import { readLinks, realPath, findLink } from '../lib/config.mjs';
import {
  VALIDITY_MS, claim, createRequest, dropRequest, environment, readRequest, removeLink, revoke, saveLink,
} from '../lib/connect.mjs';
import { SESSION_RULE } from '../lib/hook.mjs';
import { pending, post } from '../lib/queue.mjs';
import { configure, hasTaskTools, removeManualSetup, removeVariable } from '../lib/settings.mjs';

const POLL_MS = Number(process.env.HAKAGILE_POLL_MS) || 2000;
// Under the 10 minutes Claude may give to a command.
const WAIT_MS = Math.min(Number(process.env.HAKAGILE_WAIT_MS) || Infinity, 9.5 * 60 * 1000);

const say = (text) => process.stdout.write(`${text}\n`);
function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}
const name = ({ project }) => (project ? `${project.name}${project.key ? ` (${project.key})` : ''}` : 'a Hakagile project');
const reason = (err) => err.cause?.code ?? err.message;

function openBrowser(url) {
  if (process.env.HAKAGILE_NO_BROWSER) return;
  const [command, ...args] = {
    darwin: ['open', url],
    win32: ['rundll32', 'url.dll,FileProtocolHandler', url],
  }[process.platform] ?? ['xdg-open', url];
  spawn(command, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
}

function start(root, env = 'prod') {
  if (!environment(env)) fail(`Unknown environment: ${env}. Use prod or dev.`);
  const { code, url } = createRequest(root, env);
  openBrowser(url);
  const current = readLinks()[root];
  if (current) say(`Already linked to ${name(current)}: authorizing replaces this link.`);
  say(`Code: ${code}`);
  say(`Page: ${url}`);
}

async function wait(root) {
  const request = readRequest(root);
  const until = Math.min((request?.at ?? 0) + VALIDITY_MS, Date.now() + WAIT_MS);
  let link = null;
  while (!link) {
    if (Date.now() >= until) {
      dropRequest(root);
      fail('The request has expired without an authorization. Run /hakagile:link again.');
    }
    try {
      link = await claim(request);
    } catch (err) {
      // A client error will not change by waiting; anything else may.
      if (err.status >= 400 && err.status < 500) {
        dropRequest(root);
        fail(`Hakagile refused the request (${reason(err)}). Run /hakagile:link again.`);
      }
    }
    if (!link) await new Promise((done) => setTimeout(done, POLL_MS));
  }

  // Stored first: whatever fails next, the token is not lost.
  const previous = readLinks()[root];
  saveLink(root, { ...link, ...(previous?.addedVariable ? { addedVariable: true } : {}) });
  dropRequest(root);
  if (previous && previous.token !== link.token) await revoke(previous).catch(() => {});
  say(`Linked ${root} to ${name(link)}.`);

  try {
    if (configure(root)) saveLink(root, { ...link, addedVariable: true });
  } catch (err) {
    say(`To do by hand: ${err.message}. Fix it, then run /hakagile:link again.`);
  }
  for (const command of removeManualSetup(root)) say(`To do by hand, in this repository: ${command}`);
  // What a session that starts linked is told: this one was already open.
  say(`\nFrom now on, in this session too:\n${SESSION_RULE}`);
}

async function status(root) {
  const link = findLink(root);
  if (!link) return say('This repository is not linked to a Hakagile project. Run /hakagile:link.');
  say(`Linked: ${link.root}`);
  try {
    const res = await post(link, []);
    if (res.status === 401) return say('Access revoked in Hakagile. Run /hakagile:link again.');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    say(`Project: ${name(await res.json())}`);
  } catch (err) {
    say(`Hakagile cannot be reached: ${reason(err)}`);
  }
  say(`Events waiting to be sent: ${pending(link).length}`);
  let tools = false;
  try {
    tools = hasTaskTools(link.root);
  } catch {
    // Unreadable settings: Claude Code does not read them either.
  }
  say(`Task tools: ${tools || process.env.CLAUDE_CODE_ENABLE_TODO_TOOLS === '1' ? 'enabled' : 'not enabled, run /hakagile:link again'}`);
}

async function unlink(root) {
  const link = findLink(root);
  if (!link) return say('This repository is not linked to a Hakagile project.');
  let revoked = true;
  await revoke(link).catch(() => { revoked = false; });
  removeLink(link.root);
  if (link.addedVariable) {
    try {
      removeVariable(link.root);
    } catch (err) {
      say(`Left as is: ${err.message}.`);
    }
  }
  say(`Unlinked ${link.root}.`);
  if (!revoked) say('Hakagile could not be reached, so the access still exists: revoke it there, in the project menu > Claude Code….');
}

const COMMANDS = { 'link-start': start, 'link-wait': wait, status, unlink };
const [command, folder, ...rest] = process.argv.slice(2);
if (!Object.hasOwn(COMMANDS, command ?? '') || !folder) {
  fail('Usage: hakagile.mjs <link-start|link-wait|status|unlink> <folder> [prod|dev]');
}
if (!existsSync(folder)) fail(`No such folder: ${folder}`);
await COMMANDS[command](realPath(resolve(folder)), ...rest.filter(Boolean));
