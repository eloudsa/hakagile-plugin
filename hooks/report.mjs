#!/usr/bin/env node
// PostToolUse (TaskCreate, TaskUpdate): queue the event, then send it from a
// detached process. SessionStart and Stop: retry what could not be sent.
// SessionStart also tells Claude to name the story of each task, so that the
// guard has nothing to refuse.
//
// Always exits 0 and reports no error: Hakagile must never disturb a session.

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { toEvent } from '../lib/filter.mjs';
import { STORY_RULE, linkFor, readPayload } from '../lib/hook.mjs';
import { enqueue, log, pending } from '../lib/queue.mjs';

try {
  const payload = await readPayload();
  const link = linkFor(payload);
  if (link) {
    if (payload.hook_event_name === 'SessionStart') {
      process.stdout.write(JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'SessionStart',
          additionalContext:
            'This repository is linked to a Hakagile project, which shows your tasks on the board. ' +
            `When you split work into tasks, track them with TaskCreate and TaskUpdate. ${STORY_RULE} ` +
            'Read a story with the get_story tool of the hakagile MCP server, and do not look for it anywhere else: ' +
            'without that tool, its key is all you need.',
        },
      }));
    }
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
