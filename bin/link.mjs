#!/usr/bin/env node
// Links a repository to a Hakagile project. The token is asked for on the
// terminal, so it reaches neither the shell history nor a Claude session.

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { parseArgs } from 'node:util';

import { readLinks, realPath, writeLinks } from '../lib/config.mjs';
import { post } from '../lib/queue.mjs';

const URLS = {
  dev: 'https://europe-west1-hakagile-dev.cloudfunctions.net/claudeEvents',
  prod: 'https://europe-west1-hakagile.cloudfunctions.net/claudeEvents',
};
const USAGE = `Usage:
  link.mjs <dev|prod> [folder]   link a repository (default: current folder)
  link.mjs --remove [folder]     unlink it on this machine
`;

function fail(message) {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

async function askToken() {
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const rl = createInterface({ input: process.stdin, output: silent, terminal: process.stdin.isTTY });
  process.stdout.write('Project token (not shown): ');
  const token = await new Promise((done) => rl.once('line', done).once('close', () => done('')));
  rl.close();
  process.stdout.write('\n');
  return token.trim();
}

let args;
try {
  args = parseArgs({ allowPositionals: true, options: { remove: { type: 'boolean' }, url: { type: 'string' } } });
} catch (err) {
  fail(`${err.message}\n${USAGE}`);
}
const { values, positionals } = args;
const env = values.remove || values.url ? null : positionals.shift();
const url = values.url ?? URLS[env];
if (!values.remove && !url) fail(USAGE);
if (url && !/^https:\/\/|^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url)) fail('The URL must use https.');

const folder = resolve(positionals[0] ?? '.');
if (!values.remove && !existsSync(folder)) fail(`No such folder: ${folder}`);
const root = realPath(folder);
const links = readLinks();

if (values.remove) {
  if (!links[root]) fail(`Not linked: ${root}`);
  delete links[root];
  writeLinks(links);
  process.stdout.write(`Unlinked ${root}\nThe token still works until you revoke it in Hakagile.\n`);
} else {
  const token = await askToken();
  if (!token) fail('No token given.');
  let res;
  try {
    res = await post({ url, token }, []);
  } catch (err) {
    fail(`Hakagile cannot be reached: ${err.cause?.code ?? err.message}`);
  }
  if (res.status === 401) fail('Hakagile refused this token. Check that it belongs to this environment.');
  if (!res.ok) fail(`Hakagile answered HTTP ${res.status}.`);
  const { project } = await res.json();
  links[root] = { url, token };
  writeLinks(links);
  process.stdout.write(`Linked ${root}\nto ${project.name} (${project.key || 'no key'}).\n`);
}
