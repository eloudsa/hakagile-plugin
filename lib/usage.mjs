// Measures what a session took: the tokens Claude wrote and how long it worked, for
// each day and story.
//
// Claude Code gives these figures to no hook, so they are read from the session's
// journal on this machine. Like filter.mjs, this is a privacy boundary: an event
// carries numbers, a day and story keys, never a word of the journal.
//
// The format of the journal is not documented and may change with any release.
// Whatever cannot be understood is skipped: measures then stop, and nothing else does.

import { createHash } from 'node:crypto';
import {
  appendFileSync, closeSync, fstatSync, mkdirSync, openSync, readFileSync, readSync,
  readdirSync, renameSync, statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

import { stateDir } from './config.mjs';
import { isStoryKey } from './filter.mjs';

// A longer silence is a computer asleep rather than a tool at work.
const MAX_GAP_MS = 30 * 60 * 1000;
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_SWITCHES = 50;
const MAX_STORIES = 50; // the endpoint's limit

// Until these tools end, Claude waits for its owner.
const QUESTIONS = ['AskUserQuestion', 'ExitPlanMode'];
const START_STORY = /hakagile\w*__start_story$/;

/** What was measured so far. Nothing before [since] counts: a fork copies the past. */
export const newState = (since) => ({
  since, files: {}, tasks: {}, calls: {}, story: '', switches: [], prev: 0, days: {},
  // The work of the current turn that no story has taken yet, and when it began.
  loose: { from: 0, days: {} },
});

const pad = (n) => String(n).padStart(2, '0');

/** The day on the owner's own calendar. */
export function dayOf(time) {
  const d = new Date(time);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function add(state, time, story, field, amount) {
  if (time < state.since || !(amount > 0)) return;
  const day = (state.days[dayOf(time)] ??= { stories: {} });
  const total = (day.stories[story] ??= { tokens: 0, ms: 0 });
  total[field] += amount;
  day.changed = true;
  if (!story && time >= state.loose.from) {
    const loose = (state.loose.days[dayOf(time)] ??= { tokens: 0, ms: 0 });
    loose[field] += amount;
  }
}

/** Each line of a message repeats the tokens of the whole message. */
function addTokens(state, file, entry, time, story) {
  const { id, usage } = entry.message;
  const tokens = usage?.output_tokens;
  if (!Number.isSafeInteger(tokens)) return;
  const counted = file.id === id ? file.tokens : 0;
  if (tokens > counted) add(state, time, story, 'tokens', tokens - counted);
  file.id = id;
  file.tokens = Math.max(tokens, counted);
}

const storyAt = (state, time) => state.switches.findLast(([since]) => since <= time)?.[1] ?? '';

function setStory(state, story, time) {
  if (story === state.story) return;
  let from = time;
  if (!state.story) {
    // What Claude read and thought to get there belongs to the story it then started.
    from = Math.min(state.loose.from || time, time);
    for (const [day, loose] of Object.entries(state.loose.days)) {
      const { stories } = state.days[day];
      const total = (stories[story] ??= { tokens: 0, ms: 0 });
      for (const field of ['tokens', 'ms']) {
        total[field] += loose[field];
        stories[''][field] -= loose[field];
      }
    }
  }
  state.loose = { from: time, days: {} };
  state.story = story;
  state.switches = [...state.switches, [from, story]].slice(-MAX_SWITCHES);
}

/** Follows the story Claude works on, from the tools that name it. */
function applyResult(state, call, block, entry, time) {
  if (block.is_error) return;
  if (call.name === 'TaskCreate') {
    const id = entry.toolUseResult?.task?.id;
    if (id) state.tasks[id] = { story: call.story, open: true };
  } else if (call.name === 'TaskUpdate') {
    const task = state.tasks[call.taskId];
    if (!task || !call.status) return;
    task.open = ['pending', 'in_progress'].includes(call.status);
    if (call.status === 'in_progress') setStory(state, task.story, time);
  } else if (START_STORY.test(call.name)) {
    // The key may have been given as a number alone: the answer has it whole.
    const [, key] = /"key":\s*"([^"]+)"/.exec(JSON.stringify(block.content).replaceAll('\\"', '"')) ?? [];
    if (isStoryKey(key)) setStory(state, key, time);
  }
}

/** Once its tasks are done, a story does not take what the owner asks next. */
function onPrompt(state, time) {
  const tasks = Object.values(state.tasks).filter((task) => task.story === state.story);
  if (tasks.length > 0 && !tasks.some((task) => task.open)) setStory(state, '', time);
  state.loose = { from: time, days: {} };
}

/** Takes one entry of the session's own journal into account. */
function applyEntry(state, file, entry, asks) {
  const time = Date.parse(entry.timestamp);
  const content = entry.message?.content;
  if (Number.isNaN(time) || content === undefined) return;
  const blocks = Array.isArray(content) ? content.filter(Boolean) : [];
  const results = blocks.filter((b) => b.type === 'tool_result');
  const isAnswer = entry.type === 'assistant';

  const calls = results.map((b) => state.calls[b.tool_use_id]);
  if (isAnswer || entry.isCompactSummary || (results.length > 0 && !calls.some((c) => QUESTIONS.includes(c?.name)))) {
    // The time between a request for permission and the end of the tool is unknown.
    const asked = asks.find((ask) => ask > state.prev && ask <= time);
    if (state.prev) add(state, time, state.story, 'ms', Math.min((asked ?? time) - state.prev, MAX_GAP_MS));
  }
  state.prev = Math.max(state.prev, time);

  if (isAnswer) {
    addTokens(state, file, entry, time, state.story);
    for (const { type, id, name, input } of blocks) {
      if (type !== 'tool_use') continue;
      const story = input?.metadata?.story;
      state.calls[id] = {
        name,
        ...(name === 'TaskCreate' && { story: isStoryKey(story) ? story.trim().toUpperCase() : '' }),
        ...(name === 'TaskUpdate' && { taskId: input?.taskId, status: input?.status }),
      };
    }
  } else if (results.length > 0) {
    results.forEach((block, i) => {
      if (calls[i]) applyResult(state, calls[i], block, entry, time);
      delete state.calls[block.tool_use_id];
    });
  } else if (!entry.isMeta && !entry.isCompactSummary) {
    onPrompt(state, time);
  }
}

/** The entries added to a journal since it was last read; a line being written waits. */
function* newEntries(path, file) {
  const fd = openSync(path, 'r');
  let text;
  try {
    const size = fstatSync(fd).size;
    if (size < file.offset) file.offset = 0;
    const buffer = Buffer.alloc(size - file.offset);
    const read = readSync(fd, buffer, 0, buffer.length, file.offset);
    const end = buffer.subarray(0, read).lastIndexOf(10) + 1;
    text = buffer.toString('utf8', 0, end);
    file.offset += end;
  } finally {
    closeSync(fd);
  }
  for (const line of text.split('\n')) {
    if (!line.includes('"assistant"') && !line.includes('"user"')) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if (entry?.type === 'assistant' || entry?.type === 'user') yield entry;
  }
}

/** The journals of the subagents, next to that of their session. */
function subagentJournals(path) {
  const dir = join(path.replace(/\.jsonl$/, ''), 'subagents');
  try {
    return readdirSync(dir, { recursive: true })
      .filter((name) => name.endsWith('.jsonl'))
      .map((name) => join(dir, name));
  } catch {
    return [];
  }
}

/** Reads what a session's journals gained. [asks]: when a permission was requested. */
export function measure(state, path, asks = []) {
  const fileOf = (name) => (state.files[name] ??= { offset: 0, id: '', tokens: 0 });
  const main = fileOf('');
  for (const entry of newEntries(path, main)) {
    if (!entry.isSidechain) applyEntry(state, main, entry, asks);
  }
  // Their tokens count; their time does not, since they work while Claude does.
  for (const journal of subagentJournals(path)) {
    const file = fileOf(createHash('sha256').update(journal).digest('hex').slice(0, 12));
    for (const entry of newEntries(journal, file)) {
      const time = Date.parse(entry.timestamp);
      if (entry.type === 'assistant' && entry.message && !Number.isNaN(time)) {
        addTokens(state, file, entry, time, storyAt(state, time));
      }
    }
  }
}

/**
 * One event for each day that changed. It carries the totals of the session for that
 * day, not what was added, so that an event sent twice counts once.
 */
export function toUsageEvents(state, sessionId, now) {
  return Object.entries(state.days).filter(([, day]) => day.changed).map(([day, { stories }]) => ({
    type: 'session.usage',
    sessionId: String(sessionId),
    day,
    stories: Object.entries(stories)
      .filter(([, { tokens, ms }]) => tokens > 0 || ms > 0)
      .sort(([, a], [, b]) => b.tokens - a.tokens)
      .slice(0, MAX_STORIES)
      .map(([story, { tokens, ms }]) => ({ ...(story && { story }), tokens, seconds: Math.round(ms / 1000) })),
    at: now,
  }));
}

const usageDir = () => join(stateDir(), 'usage');
const stateFile = (link, sessionId, extension) =>
  join(usageDir(), `${createHash('sha256').update(JSON.stringify([link.root, sessionId])).digest('hex').slice(0, 16)}.${extension}`);

export function readState(link, sessionId) {
  try {
    return JSON.parse(readFileSync(stateFile(link, sessionId, 'json'), 'utf8'));
  } catch {
    return null;
  }
}

export function writeState(link, sessionId, state) {
  for (const day of Object.values(state.days)) delete day.changed;
  mkdirSync(usageDir(), { recursive: true, mode: 0o700 });
  const path = stateFile(link, sessionId, 'json');
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(state), { mode: 0o600 });
  renameSync(tmp, path);
}

/** Remembers that a permission was requested: the journal does not tell. */
export function noteAsk(link, sessionId, now) {
  mkdirSync(usageDir(), { recursive: true, mode: 0o700 });
  appendFileSync(stateFile(link, sessionId, 'asks'), `${now}\n`, { mode: 0o600 });
}

export function readAsks(link, sessionId) {
  try {
    return readFileSync(stateFile(link, sessionId, 'asks'), 'utf8').split('\n').filter(Boolean).map(Number);
  } catch {
    return [];
  }
}

/** Forgets the sessions left alone for a month. */
export function forgetOldSessions(now) {
  for (const dir of [usageDir(), join(stateDir(), 'sessions'), join(stateDir(), 'changes'), join(stateDir(), 'watch')]) {
    let names = [];
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const name of names) {
      const path = join(dir, name);
      try {
        if (now - statSync(path).mtimeMs > MAX_AGE_MS) unlinkSync(path);
      } catch {
        // Already gone.
      }
    }
  }
}
