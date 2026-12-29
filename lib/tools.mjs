// The backlog tools offered to Claude: what they accept, and what they send.
//
// Each request is built field by field, so nothing else Claude passes can leave
// the machine. The owner decides in the conversation; Claude applies it with these
// tools, so that the board needs no upkeep.

import { randomUUID } from 'node:crypto';

const TIMEOUT_MS = 10_000;

const REFUSALS = {
  invalid_token:
    'Hakagile refused the token of this repository. The owner must create one in the project (⋯ > Claude Code…) ' +
    'and link the repository again.',
  unknown_story: 'There is no story with this key in the linked project. Check it with list_backlog.',
  not_prioritised:
    'You created this story on your own and the owner has not agreed to it yet. Ask the owner; if they agree, call ' +
    'start_story again with owner_confirmed set to true.',
  not_validated:
    'Only the owner decides that a story is done. Ask the owner; if they validate it, call finish_story again with ' +
    'owner_confirmed set to true.',
  open_subtasks: 'This story has sub-tasks of the owner that are not done. Tell the owner which ones remain.',
  not_in_backlog: 'Only stories of the start column can be ranked. Check the columns with list_backlog.',
  blocked: 'This story is blocked. Ask the owner how to unblock it; once they have, call unblock_story.',
  done: 'This story is done. Only the owner can reopen it.',
};

const key = { type: 'string', description: 'Story key, for example HAKA-12.' };
const schema = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

const TOOLS = [
  {
    name: 'list_backlog',
    description:
      'List the open stories of the Hakagile project linked to this repository, by board column and in the ' +
      "owner's order of priority. `proposed` marks a story you created on your own, without the owner's agreement yet.",
    inputSchema: schema(),
    readOnly: true,
    request: () => ({ action: 'list' }),
  },
  {
    name: 'next_story',
    description:
      'Read the next story to work on: the first one of the start column that is prioritised and not blocked. ' +
      '`story` is null when there is none; `proposed` lists the stories you created that wait for the owner\'s agreement.',
    inputSchema: schema(),
    readOnly: true,
    request: () => ({ action: 'next' }),
  },
  {
    name: 'get_story',
    description: 'Read a story before working on it: description, acceptance criteria, solution, tasks and comments.',
    inputSchema: schema({ key }, ['key']),
    readOnly: true,
    request: (args) => ({ action: 'get', key: args.key }),
  },
  {
    name: 'create_story',
    description:
      'Add a story or a bug to the backlog, at the bottom of the start column. One you create on your own is marked ' +
      'as proposed, and must not be started before the owner agrees.',
    inputSchema: schema({
      type: { type: 'string', enum: ['userStory', 'technicalStory', 'bug', 'spike'] },
      title: { type: 'string', maxLength: 200 },
      description: { type: 'string', description: 'Context, in Markdown.' },
      acceptance_criteria: { type: 'array', items: { type: 'string' }, description: 'One checkable result per item.' },
      requested_by_owner: {
        type: 'boolean',
        description:
          'True if the owner asked, in this conversation, for this story or for the work it covers, or approved the ' +
          'plan it comes from. Leave it out for one you suggest.',
      },
    }, ['type', 'title']),
    readOnly: false,
    request: (args) => ({
      action: 'create',
      requestId: randomUUID(),
      type: args.type,
      title: args.title,
      description: args.description,
      acceptanceCriteria: args.acceptance_criteria,
      ownerRequested: args.requested_by_owner,
    }),
  },
  {
    name: 'update_story',
    description:
      'Change the title, the description or the acceptance criteria of a story, as agreed with the owner. What you ' +
      'leave out does not change. Read the story first: a text you give replaces the whole previous one.',
    inputSchema: schema({
      key,
      title: { type: 'string', maxLength: 200 },
      description: { type: 'string', description: 'The whole new description, in Markdown.' },
      acceptance_criteria: {
        type: 'array',
        description: 'The whole new list: a criterion left out is removed.',
        items: schema({
          title: { type: 'string' },
          met: { type: 'boolean', description: 'Whether you checked that it is met. Left out, it does not change.' },
        }, ['title']),
      },
    }, ['key']),
    readOnly: false,
    request: (args) => ({
      action: 'update',
      key: args.key,
      title: args.title,
      description: args.description,
      acceptanceCriteria: Array.isArray(args.acceptance_criteria) ?
        args.acceptance_criteria.map((c) => ({ title: c?.title, met: c?.met })) :
        args.acceptance_criteria,
    }),
  },
  {
    name: 'rank_stories',
    description:
      'Rank stories of the start column in the order of priority the owner gave in this conversation. They go to the ' +
      'top, or right after another story. It also approves those still marked as proposed.',
    inputSchema: schema({
      keys: { type: 'array', items: { type: 'string' }, description: 'Story keys, the highest priority first.' },
      after: { type: 'string', description: 'Key of the story they follow. Leave it out for the top of the backlog.' },
    }, ['keys']),
    readOnly: false,
    request: (args) => ({ action: 'rank', keys: args.keys, after: args.after }),
  },
  {
    name: 'start_story',
    description:
      'Take a story on, before analysing it, and read it. It moves to the analysis column when the board has one. ' +
      'It goes in progress on its own, when one of its tasks does.',
    inputSchema: schema({
      key,
      owner_confirmed: {
        type: 'boolean',
        description: 'True only if the owner asked, in this conversation, to start a story still marked as proposed.',
      },
    }, ['key']),
    readOnly: false,
    request: (args) => ({ action: 'start', key: args.key, ownerConfirmed: args.owner_confirmed }),
  },
  {
    name: 'block_story',
    description:
      'Mark a story as blocked when its work cannot continue without a decision or an action from the owner or from ' +
      'someone else. Its column does not change. A question the owner can answer at once in this conversation is not a blockage.',
    inputSchema: schema({
      key,
      reason: { type: 'string', maxLength: 200, description: 'What is needed to continue, in one sentence the owner reads on the card.' },
    }, ['key', 'reason']),
    readOnly: false,
    request: (args) => ({ action: 'block', key: args.key, reason: args.reason }),
  },
  {
    name: 'unblock_story',
    description: 'Remove the blockage of a story, once what it needed is settled. Its column does not change.',
    inputSchema: schema({ key }, ['key']),
    readOnly: false,
    request: (args) => ({ action: 'unblock', key: args.key }),
  },
  {
    name: 'finish_story',
    description: 'Move a story to Done, once the owner has validated it in this conversation.',
    inputSchema: schema({
      key,
      owner_confirmed: {
        type: 'boolean',
        description: 'True only if the owner said, in this conversation, that this story is done. Your own checks are not enough.',
      },
    }, ['key']),
    readOnly: false,
    request: (args) => ({ action: 'finish', key: args.key, ownerConfirmed: args.owner_confirmed }),
  },
];

/** The tools as MCP describes them. */
export const definitions = TOOLS.map(({ name, description, inputSchema, readOnly }) => ({
  name, description, inputSchema, annotations: { readOnlyHint: readOnly, destructiveHint: false },
}));

export const findTool = (name) => TOOLS.find((tool) => tool.name === name);

async function send(link, body) {
  const res = await fetch(new URL('claudeBacklog', link.url), {
    method: 'POST',
    headers: { authorization: `Bearer ${link.token}`, 'content-type': 'application/json' },
    body,
    redirect: 'error', // never carry the token to another host
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status >= 500) throw new Error(`HTTP ${res.status}`);
  return { ok: res.ok, status: res.status, json: await res.json() };
}

/** Runs a tool against [link]; `failed` when the text is an error. */
export async function runTool(tool, args, link) {
  if (!link) {
    return { failed: true, text: 'This repository is not linked to a Hakagile project. Work without the backlog.' };
  }
  // Serialized once: a creation sent twice carries the same requestId.
  const body = JSON.stringify(tool.request(args));
  let res;
  try {
    res = await send(link, body).catch(() => send(link, body));
  } catch {
    return { failed: true, text: 'Hakagile cannot be reached. Go on with the work, and tell the owner that the backlog was not read or updated.' };
  }
  if (res.ok) return { failed: false, text: JSON.stringify(res.json, null, 2) };
  return { failed: true, text: REFUSALS[res.json.error] ?? `Hakagile refused the request: ${res.json.message ?? `HTTP ${res.status}`}` };
}
