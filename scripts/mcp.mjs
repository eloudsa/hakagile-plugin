#!/usr/bin/env node
// MCP server (stdio) giving Claude the backlog of the linked project. Started by
// Claude Code. Written against the protocol directly: it only serves tools, and
// the plugin must run without installing anything.

import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

import { findLink } from '../lib/config.mjs';
import { definitions, findTool, runTool } from '../lib/tools.mjs';

const { version } = JSON.parse(readFileSync(new URL('../.claude-plugin/plugin.json', import.meta.url), 'utf8'));
const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

const INSTRUCTIONS =
  'The backlog of the Hakagile project linked to this repository. Use these tools before any feature, change ' +
  'of behaviour or bug fix, to find or create its story, and whenever the user names a story by its key, asks what to ' +
  'do next or what remains, or when you find work to record for later.';

// Read at each call: the repository may be linked during the session.
const currentLink = () => findLink(process.env.CLAUDE_PROJECT_DIR || process.cwd());

class RpcError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const METHODS = {
  initialize: ({ protocolVersion }) => ({
    protocolVersion: VERSIONS.includes(protocolVersion) ? protocolVersion : VERSIONS[0],
    capabilities: { tools: {} },
    serverInfo: { name: 'hakagile', version },
    // The plugin is enabled in every repository: say nothing where none is linked.
    instructions: currentLink() ? INSTRUCTIONS : undefined,
  }),
  ping: () => ({}),
  'tools/list': () => ({ tools: currentLink() ? definitions : [] }),
  'tools/call': async ({ name, arguments: args }) => {
    const tool = findTool(name);
    if (!tool) throw new RpcError(-32602, `Unknown tool: ${name}`);
    const { failed, text } = await runTool(tool, args ?? {}, currentLink());
    return { content: [{ type: 'text', text }], isError: failed };
  },
};

const reply = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);

async function handle(line) {
  let message;
  try {
    message = JSON.parse(line);
  } catch {
    reply({ id: null, error: { code: -32700, message: 'Invalid JSON' } });
    return;
  }
  const { id, method, params } = message ?? {};
  if (id === undefined || method === undefined) return; // a notification or a response
  try {
    if (!Object.hasOwn(METHODS, method)) throw new RpcError(-32601, `Unknown method: ${method}`);
    reply({ id, result: await METHODS[method](params ?? {}) });
  } catch (err) {
    reply({ id, error: { code: Number.isInteger(err.code) ? err.code : -32603, message: err.message } });
  }
}

createInterface({ input: process.stdin }).on('line', (line) => {
  if (line.trim()) handle(line);
});
