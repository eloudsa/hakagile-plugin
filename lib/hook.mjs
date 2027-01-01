// Shared by the hooks: read the payload, find the link, start the sender.

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { findLink } from './config.mjs';
import { UNLINKED } from './filter.mjs';
import { log, pending } from './queue.mjs';

/** How a task names its story: given as the session starts, repeated by the guard. */
export const STORY_RULE =
  'Pass metadata {"story": "<KEY-N>"} to TaskCreate, using the key of the Hakagile story the work belongs to. ' +
  'Find it with list_backlog; if no story covers the work, create one with create_story. If the task belongs to no ' +
  `story, use metadata {"story": "${UNLINKED}"}: it will not appear in Hakagile.`;

/** Given as a session starts, resumes or is compacted. */
export const SESSION_RULE = `This repository is linked to a Hakagile project. The owner follows your work on its board, \
so keep the board current without being asked, even when they never mention Hakagile and only say "continue". The tools \
are those of the hakagile MCP server; without them, go on with the work and say so.
- A feature, a change of behaviour, a bug to fix, or any work of several steps needs a story, however quick it is for \
you. Before starting it, call list_backlog and take the story that covers it. If none does, \
create it with create_story and requested_by_owner: true, since the request is their agreement. Call start_story, tell \
the owner the key, and go on. Do not ask whether to create it.
- When a plan or a spec has been approved, or is already under way in this session, first create one story per \
deliverable that remains, in the order of the plan. Leave out what is finished. Its steps become tasks when you start \
the story.
- Track the steps with TaskCreate and TaskUpdate, including each step you hand to a subagent: you create and update its \
task yourself. ${STORY_RULE}
- When the last task of a story is done, end your message by asking the owner to validate it: give its key and what to try, \
step by step, with the expected result. Call finish_story only once they have said yes. If other stories already wait for \
their validation, name them too. Before you say that a story waits for their validation, read it again with get_story: \
they may have validated it on the board.
- When you need their answer, or something from them, before you go on, end your message with the question: this is how \
the board tells that you wait for them. Work that is finished ends without one.
- A question, a typo, a wording or a formatting fix needs no story and no task.
- An idea of your own is not a request: create it without requested_by_owner, and do not start it before they agree.
Read a story with get_story, and do not look for it anywhere else.`;

export async function readPayload() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  return JSON.parse(raw);
}

/** The project folder rather than `cwd`, which moves as Claude changes folder. */
export const linkFor = (payload) =>
  findLink(process.env.CLAUDE_PROJECT_DIR || payload.cwd);

/** Sends what is pending from a detached process, so that the session never waits. */
export function sendPending(link) {
  if (pending(link).length === 0) return;
  const sender = fileURLToPath(new URL('../scripts/flush.mjs', import.meta.url));
  spawn(process.execPath, [sender, link.root], { detached: true, stdio: 'ignore' })
    .on('error', (err) => log(`sender not started: ${err.message}`))
    .unref();
}
