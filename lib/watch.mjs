// The stories whose validation a session awaits, and the watch on the board meanwhile.
//
// Kept on this machine, for each session: `<session>.json` holds when Claude last asked to
// validate each story, and `<session>.<id>.run` stands for the watch in progress. A file is
// removed only once: whoever removes it, the watch or the owner's message, tells the change.

import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { stateDir } from './config.mjs';

/** How long a story is watched after Claude last asked to validate it. */
const AWAITED_MS = Number(process.env.HAKAGILE_WATCH_MS) || 30 * 60_000;

const watchDir = () => join(stateDir(), 'watch');
const nameOf = (link, sessionId) =>
  createHash('sha256').update(JSON.stringify([link.root, sessionId])).digest('hex').slice(0, 16);
const storiesFile = (link, sessionId) => join(watchDir(), `${nameOf(link, sessionId)}.json`);
const runFile = (link, sessionId, id) => join(watchDir(), `${nameOf(link, sessionId)}.${id}.run`);

/** When Claude last asked to validate each story, by key. */
function readStories(link, sessionId) {
  try {
    return JSON.parse(readFileSync(storiesFile(link, sessionId), 'utf8'));
  } catch {
    return {};
  }
}

function writeStories(link, sessionId, stories) {
  const path = storiesFile(link, sessionId);
  if (Object.keys(stories).length === 0) {
    rmSync(path, { force: true });
    return;
  }
  mkdirSync(watchDir(), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(stories), { mode: 0o600 });
  renameSync(tmp, path);
}

/** Claude has just asked to validate the stories [keys]. */
export function expect(link, sessionId, keys, now) {
  if (keys.length === 0) return;
  writeStories(link, sessionId, { ...readStories(link, sessionId), ...Object.fromEntries(keys.map((k) => [k, now])) });
}

/** The stories [keys] no longer await validation. */
export function settle(link, sessionId, keys) {
  const stories = readStories(link, sessionId);
  const left = Object.entries(stories).filter(([key]) => !keys.includes(key));
  if (left.length < Object.keys(stories).length) writeStories(link, sessionId, Object.fromEntries(left));
}

export const awaited = (link, sessionId, now) =>
  Object.entries(readStories(link, sessionId)).filter(([, at]) => now - at < AWAITED_MS).map(([key]) => key);

/** Ends the watch of this session, if any: the owner is back, or another watch starts. */
export function stopWatch(link, sessionId) {
  let names = [];
  try {
    names = readdirSync(watchDir());
  } catch {
    return;
  }
  for (const name of names) {
    if (name.startsWith(`${nameOf(link, sessionId)}.`) && name.endsWith('.run')) rmSync(join(watchDir(), name), { force: true });
  }
}

/** Starts the watch of this session in place of any other; returns its id. */
export function startWatch(link, sessionId) {
  stopWatch(link, sessionId);
  const id = randomUUID();
  mkdirSync(watchDir(), { recursive: true, mode: 0o700 });
  writeFileSync(runFile(link, sessionId, id), '', { mode: 0o600 });
  return id;
}

export const isWatching = (link, sessionId, id) => existsSync(runFile(link, sessionId, id));

/** Ends the watch [id]; false if it had already been ended, and must then stay silent. */
export function claim(link, sessionId, id) {
  try {
    unlinkSync(runFile(link, sessionId, id));
    return true;
  } catch {
    return false;
  }
}

/** Whether a change answers a request to validate one of the stories [keys]. */
export function concerns({ key, story, type }, keys) {
  if (keys.includes(key)) return ['completed', 'reopened', 'moved', 'comment', 'statusNote'].includes(type);
  return keys.includes(story) && ['reopened', 'comment', 'statusNote'].includes(type);
}
