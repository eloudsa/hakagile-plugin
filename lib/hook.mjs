// Shared by the hooks: read the payload, find the link.

import { findLink } from './config.mjs';

export async function readPayload() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  return JSON.parse(raw);
}

/** The project folder rather than `cwd`, which moves as Claude changes folder. */
export const linkFor = (payload) =>
  findLink(process.env.CLAUDE_PROJECT_DIR || payload.cwd);
