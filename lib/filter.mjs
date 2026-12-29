// Turns a hook payload into the event sent to Hakagile.
//
// This is the privacy boundary: a payload holds the working directory, the
// transcript path and full tool inputs, and none of that may leave the machine.
// The event is therefore built field by field from an allow-list; the payload
// is never copied or spread.

const STORY_KEY = /^[A-Za-z0-9]{2,12}-[1-9][0-9]{0,8}$/;
const MAX_TITLE = 200;

/** Value of `metadata.story` for a task deliberately left out of Hakagile. */
export const UNLINKED = 'unlinked';

export const isStoryKey = (value) =>
  typeof value === 'string' && STORY_KEY.test(value.trim());

const title = (value) =>
  typeof value === 'string' && value.trim() !== ''
    ? value.trim().slice(0, MAX_TITLE)
    : undefined;

/**
 * The event for a PostToolUse payload, or null when there is nothing to report.
 *
 * Task ids are numbered per task list. A list belongs to one session, whose id
 * survives a resume and is shared by its subagents, unless
 * CLAUDE_CODE_TASK_LIST_ID makes several sessions share one: the list then
 * identifies the task, not the session that touched it.
 */
export function toEvent(payload, { taskListId, now }) {
  if (payload?.hook_event_name !== 'PostToolUse') return null;
  const input = payload.tool_input ?? {};
  const response = payload.tool_response ?? {};
  const sessionId = taskListId || payload.session_id;
  if (!sessionId) return null;

  if (payload.tool_name === 'TaskCreate') {
    const story = input.metadata?.story;
    const taskId = response.task?.id;
    const name = title(input.subject);
    if (!isStoryKey(story) || !taskId || !name) return null;
    return {
      type: 'task.created',
      sessionId: String(sessionId),
      taskId: String(taskId),
      title: name,
      story: story.trim().toUpperCase(),
      status: 'pending',
      at: now,
    };
  }

  if (payload.tool_name === 'TaskUpdate') {
    if (response.success !== true || !response.taskId) return null;
    const status = response.statusChange?.to;
    const name = title(input.subject);
    if (!status && !name) return null;
    return {
      type: 'task.updated',
      sessionId: String(sessionId),
      taskId: String(response.taskId),
      ...(name && { title: name }),
      ...(status && { status: String(status) }),
      at: now,
    };
  }
  return null;
}
