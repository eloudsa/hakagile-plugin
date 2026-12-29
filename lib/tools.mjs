// The backlog tools offered to Claude: what they accept, and what they send.
//
// Each request is built field by field, so nothing else Claude passes can leave
// the machine. No tool can move a story to Done: only the owner does.

import { randomUUID } from 'node:crypto';

const TIMEOUT_MS = 10_000;

const REFUSALS = {
  invalid_token:
    'Hakagile refused the token of this repository. The owner must create one in the project (⋯ > Claude Code…) ' +
    'and link the repository again.',
  unknown_story: 'There is no story with this key in the linked project. Check it with list_backlog.',
  not_prioritised:
    'You created this story and the owner has not prioritised it yet. Ask the owner; if they agree, call start_story ' +
    'again with owner_confirmed set to true.',
  blocked: 'This story is blocked. Ask the owner how to unblock it.',
  done: 'This story is done. Only the owner can reopen it.',
};

const key = { type: 'string', description: 'Story key, for example HAKA-12.' };
const schema = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });

const TOOLS = [
  {
    name: 'list_backlog',
    description:
      'List the open stories of the Hakagile project linked to this repository, by board column and in the ' +
      "owner's order of priority. `proposed` marks a story you created that the owner has not prioritised yet.",
    inputSchema: schema(),
    readOnly: true,
    request: () => ({ action: 'list' }),
  },
  {
    name: 'next_story',
    description:
      'Read the next story to work on: the first one of the start column that is prioritised and not blocked. ' +
      '`story` is null when there is none; `proposed` then lists the stories waiting for the owner to prioritise them.',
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
      'Add a story or a bug to the backlog. It goes to the bottom of the start column, and must not be started ' +
      'before the owner has prioritised it or asked for it.',
    inputSchema: schema({
      type: { type: 'string', enum: ['userStory', 'technicalStory', 'bug', 'spike'] },
      title: { type: 'string', maxLength: 200 },
      description: { type: 'string', description: 'Context, in Markdown.' },
      acceptance_criteria: { type: 'array', items: { type: 'string' }, description: 'One checkable result per item.' },
    }, ['type', 'title']),
    readOnly: false,
    request: (args) => ({
      action: 'create',
      requestId: randomUUID(),
      type: args.type,
      title: args.title,
      description: args.description,
      acceptanceCriteria: args.acceptance_criteria,
    }),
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
