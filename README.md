# Hakagile for Claude Code

Lets Claude Code work from a Hakagile project's backlog, and reports its tasks
under the story they belong to. Spec: [issue 12](https://github.com/eloudsa/hakagile/issues/12).

Slices 1 and 2 are done. It is configured by hand until it is packaged as a
plugin.

## Set up a repository

1. In Hakagile, open the project, then its `⋯` menu > **Claude Code…** >
   **Create a token**. It is shown once.
2. Link the repository. The token is asked for on the terminal and stored in
   `~/.config/hakagile/links.json`, outside the repository.

   ```bash
   node claude-plugin/bin/link.mjs dev ~/Projects/my-repo
   ```

   Expected output: `Linked … to <project name> (<KEY>)`.
3. Add the hooks and the `env` entry to the repository's
   `.claude/settings.local.json`, replacing `/path/to/hakagile`:

   ```json
   {
     "env": { "CLAUDE_CODE_ENABLE_TODO_TOOLS": "1" },
     "hooks": {
       "PreToolUse": [
         { "matcher": "TaskCreate", "hooks": [{ "type": "command", "command": "node /path/to/hakagile/claude-plugin/hooks/guard.mjs" }] }
       ],
       "PostToolUse": [
         { "matcher": "TaskCreate|TaskUpdate", "hooks": [{ "type": "command", "command": "node /path/to/hakagile/claude-plugin/hooks/report.mjs" }] }
       ],
       "SessionStart": [
         { "hooks": [{ "type": "command", "command": "node /path/to/hakagile/claude-plugin/hooks/report.mjs" }] }
       ],
       "Stop": [
         { "hooks": [{ "type": "command", "command": "node /path/to/hakagile/claude-plugin/hooks/report.mjs" }] }
       ]
     }
   }
   ```

   `CLAUDE_CODE_ENABLE_TODO_TOOLS` is required: recent models (Opus 4.8,
   Sonnet 5 and later) do not get `TaskCreate` and `TaskUpdate` by default, so
   the hooks would never run. It needs Claude Code 2.1.233 or later.
4. From the repository, add the MCP server that reads the backlog:

   ```bash
   claude mcp add hakagile -- node /path/to/hakagile/claude-plugin/bin/mcp.mjs
   ```

   Expected output: `Added stdio MCP server hakagile …`. It is stored on this
   machine, outside the repository.
5. Add the skill that holds the working rules:

   ```bash
   mkdir -p .claude/skills && ln -s /path/to/hakagile/claude-plugin/skills/hakagile .claude/skills/hakagile
   ```

6. Tell Claude which story to work on, for example "work on HAKA-12", or ask it
   to take the next one.

As a session starts, a hook tells Claude to name the story of each task. A task
created without one is refused, and Claude creates it again with the key.

Expected result: the story's card shows Claude's current task and how many are
done, and the project header shows "Claude Code: last event just now".

`node claude-plugin/bin/link.mjs --remove ~/Projects/my-repo` unlinks it.

## What Claude can do

| Tool | Effect |
|---|---|
| `list_backlog` | Lists the open stories by column, in your order |
| `next_story` | Reads the first story of the start column that is prioritised and not blocked |
| `get_story` | Reads a story: description, acceptance criteria, solution, tasks, comments, names of attachments |
| `create_story` | Adds a story or a bug at the bottom of the start column |
| `update_story` | Changes a story's title, description or acceptance criteria |
| `rank_stories` | Ranks stories of the start column in the order you gave, at the top or after another story |
| `start_story` | Takes a story on: it moves to the column before "In progress", such as "In Analysis", when the board has one |
| `finish_story` | Moves a story to Done, once you have validated it |

The board mirrors your exchanges with Claude: you decide in the conversation, and
Claude applies it with these tools. You never have to move a card for it, though
you still can.

A story goes to "In progress" only when one of its tasks is in progress.

A story you ask for enters the backlog directly. One that Claude creates on its
own is *proposed*: Claude does not start it until you agree to it in the
conversation, or move it on the board.

`finish_story` is refused unless Claude states that you validated the story. This
relies on Claude reporting your word faithfully: the server cannot read the
conversation. Each change is signed "Claude Code" in the story's activity.

## What is sent

By the hooks: event type, session id (or shared task list id), task id, task title, story key,
status and time. Nothing else: `lib/filter.mjs` builds each event from that list,
and a test fails if any other field gets through.

By the tools: the keys of the stories, your agreement when a tool needs it, and
the type, title, description and acceptance criteria that Claude writes.

## When Hakagile cannot be reached

Events wait in `~/.local/state/hakagile/queue` and are sent, in order, by the
next hook that runs. They are dropped after 7 days. The hooks never fail or
delay a session. Outcomes worth knowing about, such as an unknown story key, are
written to `~/.local/state/hakagile/hook.log`.

The tools try twice, then tell Claude to go on without the backlog.

## Tests

```bash
npm test --prefix claude-plugin
npm test --prefix functions
npm run test:emulator --prefix functions
```
