# Hakagile for Claude Code

Reports the tasks Claude Code works on to a Hakagile project, under the story
they belong to. Spec: [issue 12](https://github.com/eloudsa/hakagile/issues/12).

This is slice 1: it is configured by hand until it is packaged as a plugin.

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
4. Tell Claude which story the work belongs to, for example "work on HAKA-12".

As a session starts, a hook tells Claude to name the story of each task. A task
created without one is refused, and Claude creates it again with the key.

Expected result: the story's card shows Claude's current task and how many are
done, and the project header shows "Claude Code: last event just now".

`node claude-plugin/bin/link.mjs --remove ~/Projects/my-repo` unlinks it.

## What is sent

Event type, session id (or shared task list id), task id, task title, story key,
status and time. Nothing else: `lib/filter.mjs` builds each event from that list,
and a test fails if any other field gets through.

## When Hakagile cannot be reached

Events wait in `~/.local/state/hakagile/queue` and are sent, in order, by the
next hook that runs. They are dropped after 7 days. The hooks never fail or
delay a session. Outcomes worth knowing about, such as an unknown story key, are
written to `~/.local/state/hakagile/hook.log`.

## Tests

```bash
npm test --prefix claude-plugin
npm test --prefix functions
npm run test:emulator --prefix functions
```
