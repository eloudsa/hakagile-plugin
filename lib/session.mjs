// Tells under which session id Hakagile knows a conversation.
//
// Claude Code may go on with a conversation under a new session id, such as when it
// is moved to the background. The wait already reported and the tasks already created
// stay under the first id: the events that follow have to carry it too.
//
// No hook gives the previous id. It is read from the record that Claude Code leaves at
// the end of the journal it no longer writes in. The format of the journal is not
// documented: without this record, a session goes by its own id.

import { createHash } from 'node:crypto';
import { closeSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

import { stateDir } from './config.mjs';

const TAIL = 8 * 1024;
// The record may be written just after the first event of the new session.
const SEARCH_MS = 60_000;
const MAX_HOPS = 50;

const cacheFile = (sessionId) =>
  join(stateDir(), 'sessions', `${createHash('sha256').update(sessionId).digest('hex').slice(0, 16)}.json`);

function readCache(sessionId) {
  try {
    return JSON.parse(readFileSync(cacheFile(sessionId), 'utf8'));
  } catch {
    return null;
  }
}

function writeCache(sessionId, value) {
  const path = cacheFile(sessionId);
  mkdirSync(join(stateDir(), 'sessions'), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value), { mode: 0o600 });
  renameSync(tmp, path);
}

/** The session that this journal says it is continued in, if any. */
function continuation(path) {
  let fd;
  try {
    fd = openSync(path, 'r');
    const { size } = fstatSync(fd);
    const buffer = Buffer.alloc(Math.min(size, TAIL));
    const read = readSync(fd, buffer, 0, buffer.length, size - buffer.length);
    const line = buffer.toString('utf8', 0, read).split('\n').findLast((l) => l.startsWith('{"type":"continued-in"'));
    return line && JSON.parse(line).continuedInSessionId;
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** For each session continued in another of this folder, the one before it. */
function predecessors(folder) {
  const previous = new Map();
  for (const name of readdirSync(folder)) {
    if (!name.endsWith('.jsonl')) continue;
    const next = continuation(join(folder, name));
    if (next) previous.set(next, basename(name, '.jsonl'));
  }
  return previous;
}

/** The id of the first session of the conversation: usually the session's own. */
export function originOf({ session_id: sessionId, transcript_path: journal }, now) {
  if (!sessionId || !journal) return sessionId;
  try {
    const cached = readCache(sessionId);
    if (cached && (cached.origin !== sessionId || now - cached.since > SEARCH_MS)) return cached.origin;

    const previous = predecessors(dirname(journal));
    let origin = sessionId;
    for (let hops = 0; previous.has(origin) && hops < MAX_HOPS; hops++) origin = previous.get(origin);
    if (!cached || origin !== sessionId) writeCache(sessionId, { origin, since: cached?.since ?? now });
    return origin;
  } catch {
    return sessionId;
  }
}
