#!/usr/bin/env node
// Measures what the session took, at the end of each turn. SessionStart only notes
// when to begin; PermissionRequest notes a wait, which is not work.
//
// Always exits 0 and prints nothing: measures must never disturb a session.

import { linkFor, readPayload, sendPending } from '../lib/hook.mjs';
import { enqueue, log } from '../lib/queue.mjs';
import {
  forgetOldSessions, measure, newState, noteAsk, readAsks, readState, toUsageEvents, writeState,
} from '../lib/usage.mjs';

const now = Date.now();
try {
  const payload = await readPayload();
  const link = linkFor(payload);
  const session = payload.session_id;
  if (link && session) {
    const state = readState(link, session) ?? newState(now);
    if (payload.hook_event_name === 'SessionStart') {
      writeState(link, session, state);
      forgetOldSessions(now);
    } else if (payload.hook_event_name === 'PermissionRequest') {
      if (!payload.agent_id) noteAsk(link, session, now);
    } else if (payload.transcript_path) {
      measure(state, payload.transcript_path, readAsks(link, session));
      for (const event of toUsageEvents(state, session, now)) enqueue(link, event);
      writeState(link, session, state);
      sendPending(link);
    }
  }
} catch (err) {
  log(`usage hook failed: ${err.code ?? err.name}`);
}
