#!/usr/bin/env node
// PostToolUse (TaskCreate, TaskUpdate): queue the event, then send it from a
// detached process. SessionStart and Stop: retry what could not be sent.
// SessionStart also tells Claude to keep the board current by itself.
//
// Always exits 0 and reports no error: Hakagile must never disturb a session.

import { toEvent } from '../lib/filter.mjs';
import { SESSION_RULE, linkFor, readPayload, sendPending } from '../lib/hook.mjs';
import { enqueue, log } from '../lib/queue.mjs';
import { originOf } from '../lib/session.mjs';

try {
  const payload = await readPayload();
  const link = linkFor(payload);
  if (link) {
    if (payload.hook_event_name === 'SessionStart') {
      process.stdout.write(JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'SessionStart',
          additionalContext: SESSION_RULE,
        },
      }));
    }
    const now = Date.now();
    const event = toEvent({ ...payload, session_id: originOf(payload, now) }, {
      taskListId: process.env.CLAUDE_CODE_TASK_LIST_ID,
      now,
    });
    if (event) enqueue(link, event);
    sendPending(link);
  }
} catch (err) {
  log(`hook failed: ${err.message}`);
}
