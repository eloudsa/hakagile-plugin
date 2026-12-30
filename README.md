# Hakagile for Claude Code

Lets Claude Code work from a Hakagile project's backlog, and reports its tasks
under the story they belong to. You follow the work on the board without moving a
card.

You need Claude Code 2.1.275 or later, Node.js 20 or later, and a project in
[Hakagile](https://hakagile.app).

## Install, once per machine

```bash
claude plugin install hakagile --marketplace eloudsa/hakagile-claude
```

Expected output: `Successfully installed plugin: hakagile@hakagile`.

This repository is private for now: the machine needs access to it on GitHub, for
example with `gh auth login` then `gh auth setup-git`.

## Link a repository

1. Open Claude Code in the repository and type:

   ```text
   /hakagile:link
   ```

   Expected result: Claude gives you a code, and Hakagile opens in your browser. If
   Claude Code was already open when you installed the plugin, type
   `/reload-plugins` first.
2. In the browser, check that the code is the same, choose the project and select
   **Authorize**. A request lasts 10 minutes and works once.

   Expected result: the page says that the repository is linked, and Claude prints
   `Linked … to <project name> (<KEY>)`.
3. Open a new Claude Code session in the repository, then work as usual. You can
   also name a story, for example "work on HAKA-12", or ask for the next one.

   Expected result: the story's card shows Claude's current task and how many are
   done, and the project header shows "Claude Code: last event just now".

Repeat these steps in each repository and on each machine: each has its own access,
and linking one does not disconnect the others. In a repository that is not linked,
the plugin sends nothing and gives Claude no tool.

If you had set up the repository by hand from the Hakagile sources, linking it
removes that setup, so that no event is sent twice.

## Check, update, remove

| To | Do this | Expected result |
|---|---|---|
| Check a link | `/hakagile:status` in Claude Code | The project's name, and `Events waiting to be sent: 0` |
| Update the plugin | `claude plugin marketplace update hakagile && claude plugin update hakagile@hakagile` | The new version, applied to the next session |
| Update it automatically | `/plugin` > **Marketplaces** > **hakagile** > **Enable auto-update** | Nothing left to do by hand |
| Unlink a repository | `/hakagile:unlink` in Claude Code | `Unlinked …`; its access is revoked |
| Revoke every repository of a project | In Hakagile: project menu `⋯` > **Claude Code…** > **Revoke access** | "Access revoked" |
| Uninstall the plugin | `claude plugin uninstall hakagile@hakagile` | Unlink your repositories first |

## What linking changes on your machine

- `~/.config/hakagile/links.json` receives the project's token, readable by you only.
  It is never written in the repository, nor shown to Claude.
- `.claude/settings.local.json` receives `CLAUDE_CODE_ENABLE_TODO_TOOLS=1`: recent
  models do not get the task tools without it, and the board would stay still. A
  plugin cannot set this variable itself. The file is kept out of your commits.

The name of the repository's folder is shown on the authorization page but not sent
to Hakagile.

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
| `block_story` | Marks a story as blocked, with what it needs to go on; its column does not change |
| `unblock_story` | Removes the blockage |
| `finish_story` | Moves a story to Done, once you have validated it |

The board mirrors your exchanges with Claude: you decide in the conversation, and
Claude applies it with these tools. You never have to move a card for it, though
you still can.

You do not have to mention Hakagile. As a session starts or resumes, a hook gives
Claude these rules:

- A feature, a change of behaviour or a bug fix gets a story. Claude looks for it in the
  backlog, creates it if none covers your request, and tells you its key.
- A plan you approved, or one already under way, becomes one story per deliverable
  that remains, in the order of the plan.
- Each step is a task of the story, including those handed to subagents.
- A question, a typo, a wording or a formatting fix creates nothing.

These are instructions, which Claude may miss. Only the story of a task is checked:
a task that names none is refused.

A story goes to "In progress" only when one of its tasks is in progress.

A story you ask for enters the backlog directly. One that Claude creates on its
own is *proposed*: Claude does not start it until you agree to it in the
conversation, or move it on the board.

`finish_story` is refused unless Claude states that you validated the story. This
relies on Claude reporting your word faithfully: the server cannot read the
conversation. Each change is signed "Claude Code" in the story's activity.

## When Claude waits for you

| State | When | On the board |
|---|---|---|
| Permission | Claude Code asks to run a tool | An amber line on the story's card, with the tool's name |
| Answer | Claude asks a question, submits a plan, has finished its turn or was interrupted | An amber line on the story's card |
| Blocked | Claude called `block_story` | A red card, with the reason |
| To validate | All the tasks of the story are done | "To validate" on the story's card, with a **Validate** button that moves it to Done |

The first two end by themselves, once you have answered. They are not blockages:
they leave the story, its activity and its blockage figures untouched. A turn that
ends while work goes on in the background is not a wait.

Claude Code does not report the moment you approve a tool, only the end of that
tool. The permission line therefore stays while an approved command runs. What auto
mode approves by itself is never reported as a wait.

The line shows on the story whose task the session last started. A session without
one, or whose story is finished, shows in the project header instead.

The header counts the stories that need you. This count narrows the board to them,
which the HQL query `waiting = me` does too; `permission`, `answer`, `blocked` and
`validation` tell them apart.

## What is sent

By the hooks: event type, session id (or shared task list id), task id, task title, story key,
status and time; and, for a wait, its kind, its time and the name of the tool to
approve. Nothing else: `lib/filter.mjs` and `lib/waiting.mjs` build each event from
that list, and a test fails if any other field gets through. The question, the
command to approve and Claude's answers stay on your machine.

By the tools: the keys of the stories, your agreement when a tool needs it, and
the type, title, description, acceptance criteria and reason of a blockage that
Claude writes.

## When Hakagile cannot be reached

Events wait in `~/.local/state/hakagile/queue` and are sent, in order, by the
next hook that runs. They are dropped after 7 days. The hooks never fail or
delay a session. Outcomes worth knowing about, such as an unknown story key, are
written to `~/.local/state/hakagile/hook.log`.

The tools try twice, then tell Claude to go on without the backlog.

## Develop

```bash
npm test
claude plugin validate .
claude --plugin-dir .
```

Expected output: every test passes, `Validation passed`, then a session that uses
this folder instead of the installed version.

To link a repository to the development environment, run the app on
`http://localhost:8080` and type `/hakagile:link dev`.

To release, change `version` in `.claude-plugin/plugin.json` and push to `main`:
installed copies only update when the version changes.

The server side is in the Hakagile repository: `functions/src/claude/` and
`lib/features/claude/`.
