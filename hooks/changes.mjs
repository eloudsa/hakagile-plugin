#!/usr/bin/env node
// UserPromptSubmit: adds to the owner's message what they changed on the board since
// the previous one. Prints nothing when nothing changed.
//
// Always exits 0. The message waits for the answer, a few seconds at most; changes that
// could not be read come with the next message.

import { describeChanges, fetchChanges, nextCursor, readCursor, validatedIn, writeCursor } from '../lib/changes.mjs';
import { linkFor, readPayload } from '../lib/hook.mjs';
import { log } from '../lib/queue.mjs';
import { originOf } from '../lib/session.mjs';
import { settle, stopWatch } from '../lib/watch.mjs';

const now = Date.now();
try {
  const payload = await readPayload();
  const link = linkFor(payload);
  const session = originOf(payload, now);
  if (link && session) {
    // The changes are told here from now on.
    stopWatch(link, session);
    const cursor = readCursor(link, session);
    if (!cursor) {
      writeCursor(link, session, { since: now, seen: [] });
    } else {
      const answer = await fetchChanges(link, cursor.since);
      const next = nextCursor(cursor, answer);
      const additionalContext = describeChanges(next.fresh, answer.more);
      if (additionalContext) {
        process.stdout.write(JSON.stringify({
          hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext },
        }));
      }
      writeCursor(link, session, next.cursor);
      settle(link, session, validatedIn(next.fresh));
    }
  }
} catch (err) {
  log(`changes not read: ${err.cause?.code ?? err.message}`);
}
