// Shared by the hooks: read the payload, find the link, start the sender.

import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { findLink } from './config.mjs';
import { UNLINKED } from './filter.mjs';
import { log, pending } from './queue.mjs';

/** What Claude must do: given as the session starts, repeated by the guard. */
export const STORY_RULE =
  'Pass metadata {"story": "<KEY-N>"} to TaskCreate, using the key of the Hakagile story the work belongs to. ' +
  'If you do not know the key, ask the user. If the task belongs to no story, ' +
  `use metadata {"story": "${UNLINKED}"}: it will not appear in Hakagile.`;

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
  const sender = fileURLToPath(new URL('../bin/flush.mjs', import.meta.url));
  spawn(process.execPath, [sender, link.root], { detached: true, stdio: 'ignore' })
    .on('error', (err) => log(`sender not started: ${err.message}`))
    .unref();
}
