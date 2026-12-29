// Events waiting to be sent, one file each, so that a hook only ever writes a
// small file and an unreachable Hakagile costs the session nothing.

import { createHash } from 'node:crypto';
import {
  appendFileSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync,
  statSync, unlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import { stateDir } from './config.mjs';

const BATCH = 50; // the endpoint's limit
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const LOCK_STALE_MS = 60_000; // longer than one request can take
const TIMEOUT_MS = 10_000;

const queueDir = (link) =>
  join(stateDir(), 'queue', createHash('sha256').update(link.root).digest('hex').slice(0, 16));

/** Diagnostics for the owner. Holds outcomes, never a token or a task title. */
export function log(message) {
  try {
    mkdirSync(stateDir(), { recursive: true, mode: 0o700 });
    appendFileSync(join(stateDir(), 'hook.log'), `${new Date().toISOString()} ${message}\n`, { mode: 0o600 });
  } catch {
    // Diagnostics must never be the reason something fails.
  }
}

export function enqueue(link, event) {
  const dir = queueDir(link);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // Sorts in the order the events happened, including within a millisecond.
  const name = `${String(event.at).padStart(15, '0')}-${String(process.hrtime.bigint()).padStart(20, '0')}-${process.pid}`;
  const tmp = join(dir, `${name}.tmp`);
  writeFileSync(tmp, JSON.stringify(event), { mode: 0o600 });
  renameSync(tmp, join(dir, `${name}.json`));
}

export function pending(link) {
  try {
    return readdirSync(queueDir(link)).filter((f) => f.endsWith('.json')).sort();
  } catch {
    return [];
  }
}

function lock(link) {
  const path = join(queueDir(link), 'lock');
  try {
    mkdirSync(path);
    return path;
  } catch {
    try {
      if (Date.now() - statSync(path).mtimeMs < LOCK_STALE_MS) return null;
      rmdirSync(path); // left behind by a sender that was killed
      mkdirSync(path);
      return path;
    } catch {
      return null;
    }
  }
}

const remove = (path) => {
  try {
    unlinkSync(path);
  } catch {
    // Already gone.
  }
};

/** Reads a batch, dropping what is unreadable or too old to matter. */
function readBatch(link) {
  const batch = [];
  for (const file of pending(link)) {
    if (batch.length === BATCH) break;
    const path = join(queueDir(link), file);
    try {
      const event = JSON.parse(readFileSync(path, 'utf8'));
      if (Date.now() - event.at > MAX_AGE_MS) throw new Error('too old');
      batch.push({ path, event });
    } catch (err) {
      log(`dropped ${file}: ${err.message}`);
      remove(path);
    }
  }
  return batch;
}

export async function post(link, events) {
  return fetch(link.url, {
    method: 'POST',
    headers: { authorization: `Bearer ${link.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ events }),
    redirect: 'error', // never carry the token to another host
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

/** Sends batches until the queue is empty; false when it has to be retried. */
async function drain(link, held) {
  for (;;) {
    utimesSync(held, new Date(), new Date()); // still alive: the lock is not stale
    const batch = readBatch(link);
    if (batch.length === 0) return true;

    let res;
    try {
      res = await post(link, batch.map((b) => b.event));
    } catch (err) {
      log(`kept ${batch.length} event(s): ${err.cause?.code ?? err.name}`);
      return false;
    }
    if (res.status === 400) {
      log(`dropped ${batch.length} event(s): refused as invalid`);
      batch.forEach((b) => remove(b.path));
      continue;
    }
    if (!res.ok) {
      log(`kept ${batch.length} event(s): HTTP ${res.status}`);
      return false;
    }
    const { outcomes } = await res.json();
    let retry = false;
    batch.forEach(({ path, event }, i) => {
      if (outcomes[i] === 'retry' || outcomes[i] === undefined) {
        retry = true;
        return;
      }
      if (!['applied', 'unchanged', 'stale'].includes(outcomes[i])) {
        log(`${event.type}${event.taskId ? ` task ${event.taskId}` : ''}${event.story ? ` on ${event.story}` : ''}: ${outcomes[i]}`);
      }
      remove(path);
    });
    if (retry) return false;
  }
}

/** Sends what is pending. One sender at a time per link, to keep the order. */
export async function flush(link) {
  while (pending(link).length > 0) {
    const held = lock(link);
    if (!held) return;
    let sent = false;
    try {
      sent = await drain(link, held);
    } catch (err) {
      log(`flush failed: ${err.message}`);
    } finally {
      try {
        rmdirSync(held);
      } catch {
        // Taken over as stale.
      }
    }
    // Loop: an event queued while the lock was being released has no sender.
    if (!sent) return;
  }
}
