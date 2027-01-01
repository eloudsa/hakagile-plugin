#!/usr/bin/env node
// Stop, in the background: while a story awaits the owner's validation, asks Hakagile now
// and then whether they answered on the board. Exit code 2 wakes Claude up with what is on
// stderr; any other end is silent, and costs no token.
// PostToolUse of finish_story: Claude has closed the story itself.
//
// Claude Code ends this process with the session. The owner's message ends the watch: see
// changes.mjs, which then tells the changes.

import { setTimeout as sleep } from 'node:timers/promises';

import { storiesToValidate } from '../lib/asks.mjs';
import { describeChanges, fetchChanges, nextCursor, readCursor, validatedIn, writeCursor } from '../lib/changes.mjs';
import { linkFor, readPayload } from '../lib/hook.mjs';
import { log } from '../lib/queue.mjs';
import { originOf } from '../lib/session.mjs';
import { awaited, claim, concerns, expect, isWatching, settle, startWatch } from '../lib/watch.mjs';

const INTERVAL_MS = Number(process.env.HAKAGILE_WATCH_INTERVAL_MS) || 30_000;

/** What to tell Claude, or '' when the watch ends without an answer. */
async function watch(link, session) {
  const id = startWatch(link, session);
  const parent = process.ppid;
  let cursor = readCursor(link, session) ?? { since: Date.now(), seen: [] };
  let more = false;
  let failed = false;
  const fresh = [];
  for (;;) {
    await sleep(INTERVAL_MS);
    // Claude Code was killed, or the watch replaced or ended.
    if (process.ppid !== parent || !isWatching(link, session, id)) return '';
    const keys = awaited(link, session, Date.now());
    if (keys.length === 0) break;
    let answer;
    try {
      answer = await fetchChanges(link, cursor.since);
    } catch (err) {
      if (!failed) log(`board not watched: ${err.cause?.code ?? err.message}`);
      failed = true;
      if (err.message.startsWith('HTTP 4')) break; // refused, or over the limit of the day
      continue;
    }
    const next = nextCursor(cursor, answer);
    cursor = next.cursor;
    more ||= answer.more;
    fresh.push(...next.fresh);
    // The others wait for the owner's message: they are not worth a turn.
    if (!next.fresh.some((change) => concerns(change, keys))) continue;
    if (!claim(link, session, id)) return '';
    writeCursor(link, session, cursor);
    settle(link, session, validatedIn(fresh));
    return describeChanges(fresh, more, { woken: true });
  }
  claim(link, session, id);
  return '';
}

let text = '';
try {
  const payload = await readPayload();
  const now = Date.now();
  const link = linkFor(payload);
  const session = originOf(payload, now);
  if (link && session) {
    if (payload.hook_event_name === 'PostToolUse') {
      settle(link, session, [String(payload.tool_input?.key ?? '').toUpperCase()]);
    } else {
      expect(link, session, storiesToValidate(payload.last_assistant_message ?? ''), now);
      if (awaited(link, session, now).length > 0) text = await watch(link, session);
    }
  }
} catch (err) {
  log(`watch failed: ${err.code ?? err.message}`);
}
if (text) {
  process.stderr.write(text);
  process.exitCode = 2;
}
