#!/usr/bin/env node
// Reports that the session waits for its owner, or goes on. Registered on every
// event that can start or end a wait; see README.md.
//
// Always exits 0 and prints nothing: on some of these events, an output would be
// read as a decision or added to the conversation.

import { linkFor, readPayload, sendPending } from '../lib/hook.mjs';
import { enqueue, log } from '../lib/queue.mjs';
import { originOf } from '../lib/session.mjs';
import { nextWaiting, readMarker, writeMarker } from '../lib/waiting.mjs';

const now = Date.now();
try {
  const payload = await readPayload();
  const link = linkFor(payload);
  if (link) {
    const session = originOf(payload, now);
    const previous = readMarker(link, session);
    const { event, marker } = nextWaiting({ ...payload, session_id: session }, {
      marker: previous,
      now,
      taskListId: process.env.CLAUDE_CODE_TASK_LIST_ID,
    });
    if (event) enqueue(link, event);
    if (marker !== undefined) writeMarker(link, session, marker, previous);
    sendPending(link);
  }
} catch (err) {
  log(`waiting hook failed: ${err.message}`);
}
