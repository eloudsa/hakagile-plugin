#!/usr/bin/env node
// PostToolUse (TaskCreate, TaskUpdate): queue the event, then send it from a
// detached process. SessionStart and Stop: retry what could not be sent.
//
// Always exits 0 and prints nothing: Hakagile must never disturb a session.

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { toEvent } from '../lib/filter.mjs';
import { linkFor, readPayload } from '../lib/hook.mjs';
import { enqueue, log, pending } from '../lib/queue.mjs';

try {
  const payload = await readPayload();
  const link = linkFor(payload);
  if (link) {
    const event = toEvent(payload, {
      taskListId: process.env.CLAUDE_CODE_TASK_LIST_ID,
      now: Date.now(),
    });
    if (event) enqueue(link, event);
    if (pending(link).length > 0) {
      const sender = fileURLToPath(new URL('../bin/flush.mjs', import.meta.url));
      spawn(process.execPath, [sender, link.root], { detached: true, stdio: 'ignore' })
        .on('error', (err) => log(`sender not started: ${err.message}`))
        .unref();
    }
  }
} catch (err) {
  log(`hook failed: ${err.message}`);
}
