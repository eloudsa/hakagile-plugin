#!/usr/bin/env node
// PreToolUse (TaskCreate): in a linked repository, a task must name its story.
// Exit code 2 refuses the task and gives the message to Claude. Local check
// only, and any failure lets the task through.

import { UNLINKED, isStoryKey } from '../lib/filter.mjs';
import { linkFor, readPayload } from '../lib/hook.mjs';
import { log } from '../lib/queue.mjs';

try {
  const payload = await readPayload();
  const story = payload.tool_input?.metadata?.story;
  if (payload.tool_name === 'TaskCreate' && !isStoryKey(story) && story !== UNLINKED && linkFor(payload)) {
    process.stderr.write(
      'This repository is linked to a Hakagile project, so every task must name its story. ' +
        'Call TaskCreate again with metadata {"story": "<KEY-N>"}, using the key of the Hakagile story ' +
        'this work belongs to. If you do not know the key, ask the user. If the task belongs to no story, ' +
        `use metadata {"story": "${UNLINKED}"}: it will not appear in Hakagile.\n`,
    );
    process.exitCode = 2;
  }
} catch (err) {
  log(`guard failed: ${err.message}`);
}
