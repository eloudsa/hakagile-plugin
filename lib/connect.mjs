// Links a repository from the browser. A secret is drawn here and only its hash,
// the challenge, goes to the browser. Once the owner has approved the challenge in
// Hakagile, the secret is exchanged for the project's token, which is never
// printed: Claude runs these commands and reads their output.

import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import { readLinks, stateDir, writeLinks } from './config.mjs';

export const VALIDITY_MS = 10 * 60 * 1000;
const TIMEOUT_MS = 10_000;
// No I, O, 0 or 1. Hakagile derives the same code from the same challenge.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const ENVIRONMENTS = {
  prod: { app: 'https://hakagile.app', api: 'https://europe-west1-hakagile.cloudfunctions.net/claudeEvents' },
  dev: { app: 'http://localhost:8080', api: 'https://europe-west1-hakagile-dev.cloudfunctions.net/claudeEvents' },
};

export const environment = (name) => (name === 'test' && process.env.HAKAGILE_TEST_URL
  ? { app: process.env.HAKAGILE_TEST_URL, api: process.env.HAKAGILE_TEST_URL }
  : Object.hasOwn(ENVIRONMENTS, name) ? ENVIRONMENTS[name] : null);

export const challengeOf = (secret) => createHash('sha256').update(secret).digest('base64url');

/** The code the owner compares with the one Hakagile shows. */
export function codeOf(challenge) {
  const letters = [...Buffer.from(challenge, 'base64url').subarray(0, 8)].map((b) => ALPHABET[b % 32]).join('');
  return `${letters.slice(0, 4)}-${letters.slice(4)}`;
}

const requestFile = (root) =>
  join(stateDir(), 'requests', `${createHash('sha256').update(root).digest('hex').slice(0, 16)}.json`);

/** Draws a request for [root], replacing the previous one. */
export function createRequest(root, env, now = Date.now()) {
  const secret = randomBytes(32).toString('base64url');
  const challenge = challengeOf(secret);
  mkdirSync(join(stateDir(), 'requests'), { recursive: true, mode: 0o700 });
  writeFileSync(requestFile(root), JSON.stringify({ secret, env, at: now }), { mode: 0o600 });
  // In the fragment, which a browser never sends: the folder's name stays here.
  const fragment = new URLSearchParams({ challenge, repo: basename(root), at: String(now) });
  return { code: codeOf(challenge), url: `${environment(env).app}/connect-claude#${fragment}` };
}

export function readRequest(root) {
  try {
    return JSON.parse(readFileSync(requestFile(root), 'utf8'));
  } catch {
    return null;
  }
}

export function dropRequest(root) {
  try {
    unlinkSync(requestFile(root));
  } catch {
    // Already gone.
  }
}

async function connect(api, bearer, action) {
  const res = await fetch(new URL('claudeConnect', api), {
    method: 'POST',
    headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
    body: JSON.stringify({ action }),
    redirect: 'error', // never carry a secret to another host
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
  return res.json();
}

/** The token and the project once approved, null before. */
export async function claim({ env, secret }) {
  const answer = await connect(environment(env).api, secret, 'claim');
  return answer.token ? { url: environment(env).api, token: answer.token, project: answer.project } : null;
}

export const revoke = (link) => connect(link.url, link.token, 'revoke');

export function saveLink(root, link) {
  writeLinks({ ...readLinks(), [root]: link });
}

export function removeLink(root) {
  const { [root]: _, ...others } = readLinks();
  writeLinks(others);
}
