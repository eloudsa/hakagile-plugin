// Tells when a session waits for its owner, and when it goes on.
//
// Like filter.mjs, this is a privacy boundary: an event carries the state and the
// name of the tool to approve, never its input, the question or Claude's answer.
//
// A marker, kept on this machine, remembers the wait already reported, so that the
// many tool calls of a session that awaits nothing send nothing.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { stateDir } from './config.mjs';

// Tools whose permission dialog is a question to the owner.
const QUESTIONS = ['AskUserQuestion', 'ExitPlanMode'];

const digest = (value) => createHash('sha256').update(value).digest('hex').slice(0, 16);

// The answers are added to the input of a question: its name identifies it.
const callOf = ({ tool_name: tool, tool_input: input }) =>
  digest(QUESTIONS.includes(tool) ? tool : JSON.stringify([tool, input]));

/** Whether a finished tool shows that the session no longer waits. */
function endsWait(payload, marker, now) {
  if (now < marker.at || (payload.agent_id ?? '') !== marker.agent) return false;
  // Either the awaited tool itself, or one started since.
  return callOf(payload) === marker.call || now - (payload.duration_ms ?? Infinity) > marker.at;
}

/**
 * What a hook payload changes, given the reported wait or null: the `event` to
 * send, and the new `marker`, null to remove it. Both absent when nothing changes.
 */
export function nextWaiting(payload, { marker, now, taskListId }) {
  if (!payload?.session_id) return {};
  const report = (waiting, tool) => ({
    type: 'session.state',
    sessionId: String(taskListId || payload.session_id),
    waiting,
    ...(tool && { tool: String(tool) }),
    at: now,
  });
  const wait = (waiting, tool) => ({
    event: report(waiting, tool),
    marker: { at: now, agent: payload.agent_id ?? '', call: payload.tool_name ? callOf(payload) : '' },
  });
  const goOn = () => (marker ? { event: report('none'), marker: null } : {});

  switch (payload.hook_event_name) {
    case 'PermissionRequest':
      return QUESTIONS.includes(payload.tool_name) ? wait('answer') : wait('permission', payload.tool_name);
    case 'Stop':
      // Work left in the background wakes the session up when it ends.
      return payload.background_tasks?.length > 0 ? goOn() : wait('answer');
    case 'StopFailure':
    case 'Interrupt':
      return wait('answer');
    case 'Notification':
      return payload.notification_type === 'idle_prompt' && !marker ? wait('answer') : {};
    case 'PostToolUse':
    case 'PostToolUseFailure':
      return marker && endsWait(payload, marker, now) ? goOn() : {};
    case 'UserPromptSubmit':
    case 'SessionEnd':
      return goOn();
    default:
      return {};
  }
}

const markerFile = (link, sessionId) => join(stateDir(), 'waiting', `${digest(JSON.stringify([link.root, sessionId]))}.json`);

export function readMarker(link, sessionId) {
  try {
    return JSON.parse(readFileSync(markerFile(link, sessionId), 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Replaces the marker [previous]. Hooks run side by side: when one ends a wait, a
 * newer wait that another recorded meanwhile stays.
 */
export function writeMarker(link, sessionId, marker, previous) {
  const path = markerFile(link, sessionId);
  if (!marker) {
    if (readMarker(link, sessionId)?.at === previous?.at) rmSync(path, { force: true });
    return;
  }
  mkdirSync(join(stateDir(), 'waiting'), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(marker), { mode: 0o600 });
  renameSync(tmp, path);
}
