# Hakagile for Claude Code

Lets Claude Code work from a Hakagile project's backlog, and reports its tasks
under the story they belong to. You follow the work on the board without moving a
card.

## What is Hakagile?

Hakagile is a web application for pragmatic agile work. It brings together a
project's board, its work items, meetings, impediments, decisions and flow metrics.
It suits people who follow their own projects, and consultants who keep their own
view of the work next to their client's tool.

This plugin is optional. Hakagile works fully without Claude Code: you then create the
cards and move them yourself. You choose project by project, and you can still change
everything by hand on the board of a linked project.

- **[hakagile.com](https://hakagile.com)** presents the product, in English and French.
- **[hakagile.app](https://hakagile.app)** is the application. It runs in the browser.
  Access is granted on request: [request access](https://hakagile.app/request-access).

## What you need

- Claude Code 2.1.275 or later
- Node.js 20 or later
- A Hakagile account and a project

## Install, once per machine

```bash
claude plugin install hakagile --marketplace eloudsa/hakagile-plugin
```

Expected output: `Successfully installed plugin: hakagile@hakagile`.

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
3. Work as usual, in the same session or in a new one. You can also name a story, for example "work on HAKA-12", or ask for the next one.

   Expected result: the story's card shows Claude's current task and how many are
   done, and the project header shows "1 agent, last event just now".

Repeat these steps in each repository and on each machine: each has its own access,
and linking one does not disconnect the others. In a repository that is not linked,
the plugin sends nothing and gives Claude no tool.

If you had set up the repository by hand from the Hakagile sources, linking it
removes that setup, so that no event is sent twice.

## What to say to Claude

You speak to Claude in your own words and in your own language: no wording is
required. These are examples.

| To | In English | In French |
|---|---|---|
| Start a story | "Work on HAKA-92" | « Travaille sur HAKA-92 » |
| Know what comes next | "What's the next story?" | « Quelle est la prochaine story ? » |
| See what remains | "What is left in the backlog?" | « Que reste-t-il dans le backlog ? » |
| Add a story | "Create a story to export the invoices" | « Crée une story pour exporter les factures » |
| Set the priority | "Do 92 before 95" | « Fais la 92 avant la 95 » |
| Report a blockage | "92 is blocked, we need the API access" | « La 92 est bloquée, il manque l'accès à l'API » |
| Remove a blockage | "92 can go on" | « La 92 peut reprendre » |
| Validate a story | "I validate 92" | « Je valide la 92 » |
| Ask for changes | "I don't validate 92: the total is wrong" | « Je ne valide pas la 92 : le total est faux » |

Give the full key, `HAKA-92`, or its number alone, `92`. The number means the story
of the project that this repository is linked to.

You can also ask for work without naming a story: "Add a dark theme". Claude looks
for the story that covers it, or creates it, and tells you its key.

Only these commands have a fixed form: `/hakagile:link`, `/hakagile:status` and
`/hakagile:unlink`.

## How your columns are understood

A new project starts with five columns. This is what a story that Claude works on
does in each of them:

| Column | What it means | What brings the story there |
|---|---|---|
| **To do** | The backlog, in your order of priority | You or Claude add the story |
| **Analysis** | Claude studies the story | Claude takes it on |
| **In progress** | The work is under way | Its first task starts |
| **To review** | You have to validate it | All its tasks are done |
| **Done** | It is finished | You validate it |

You can change these columns. Hakagile then recognises three of them:

- **The first one** is where stories wait, "To do" by default.
- **The last one** is Done. A story goes there only once you have validated it.
- **"In progress"** is the default column, even if you rename it. If you deleted it,
  a column named "In progress" or "En cours" takes its place, or else the one that
  follows the first.

The place of the other columns gives them their meaning:

| Your board | Claude takes the story on | Its first task starts | All its tasks are done |
|---|---|---|---|
| To do, Analysis, In progress, To review, Done | Analysis | In progress | To review |
| To do, In progress, Done | To do | In progress | In progress |
| To do, In progress, **Test**, Done | To do | In progress | **Test** |

- A column between the first one and "In progress" receives the stories that Claude
  is studying. If there are several, it is the one that follows the first.
- The column just before Done receives the stories that you have to validate.

You can add, move or rename a column at any time. The board is read again at each
event, so there is nothing to link again. Put "Analysis" before "In progress": after
it, the column would receive finished stories.

If you drag a story further yourself, Claude's tasks do not bring it back, with one
exception: a story in Done leaves it when it has an unfinished task.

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
conversation. Each change is signed "Claude Code for" and your name in the story's activity.

## When Claude waits for you

| State | When | On the board |
|---|---|---|
| Permission | Claude Code asks to run a tool | An amber line on the story's card, with the tool's name |
| Answer | Claude asks a question, asks you to validate a story, submits a plan or was interrupted | An amber line on the story's card |
| Blocked | Claude called `block_story` | A red card, with the reason |
| To validate | All the tasks of the story are done | "To validate" on the story's card, with a **Validate** button that moves it to Done |

The first two end by themselves, once you have answered. They are not blockages:
they leave the story, its activity and its blockage figures untouched.

A session that has finished its work awaits nothing. At the end of a turn, the plugin reads
Claude's last message on your machine, and reports a wait only if its last paragraph holds
a question, or if it asks you to validate a story by its key, in English or in French. The
message itself is never sent. A request worded in another way may not show on the board.

Claude Code does not report the moment you approve a tool, only the end of that
tool. The permission line therefore stays while an approved command runs. What auto
mode approves by itself is never reported as a wait.

The line shows on the story whose task the session last started. A session without
one, or whose story is finished, shows in the project header instead.

When Claude Code goes on with a conversation under a new session id, such as when you move
it to the background, the wait and the tasks of the first session follow. The plugin reads
the link between the two at the end of the session journals, on your machine, whose format
is not documented: if it changes, a wait left by the first session may stay on the board.

The header counts the stories that need you. This count narrows the board to them,
which the HQL query `waiting = me` does too; `permission`, `answer`, `blocked` and
`validation` tell them apart.

## What you change on the board

With each of your messages, Claude learns what you did on the board since the previous
one: a story validated, moved, reopened, blocked, commented or created. Nothing is added
to the conversation when nothing changed, and what Claude did itself is left out.

- **When:** with your next message, or at once for a story that awaits your validation: see
  below.
- **What is not told:** a card deleted or ranked, and a description edited, which the
  activity of the board does not record. Claude sees them when it reads the story.
- **If Hakagile is slow:** your message leaves after 4 seconds at most, and the changes
  come with the next one.

### Validate without writing

When Claude ends its turn by asking you to validate a story, the plugin asks Hakagile every
30 seconds whether you answered on the board. Claude wakes up when you validate the story,
reopen it, move it or comment on it, takes note, and corrects the story if you ask for it.
It does not start another story on its own.

- **For how long:** 30 minutes after Claude last asked. Your next message and the end of the
  session stop it too. Later changes come with your next message.
- **What it costs:** no token while nothing changes, since Claude is not involved. Waking up
  takes one turn. Each check counts as one of the project's 2,000 calls a day: 60 at most
  each time Claude asks.
- **What does not wake Claude up:** a change to another story. Claude learns of it with your
  next message.

## What Claude took

The dashboard of a linked project shows, over the last 7 days, the tokens that Claude
wrote and how long it worked, by day and by story.

- **When the figures arrive:** at the end of each answer. They start with the first
  session opened after the installation of version 1.3.0.
- **What counts as tokens:** those of Claude's answers, subagents included. What Claude
  reads again at each step is left out. This is not an amount of money.
- **What counts as work:** the time between your message and the end of the answer,
  without your answers to Claude's questions and permission requests. A command that you
  had to approve counts for nothing, since Claude Code does not tell when you did. A step
  counts for 30 minutes at most.
- **Which story it goes to:** the one whose task is in progress, or that Claude has just
  started, with the study that led to it. Once all its tasks are done, your next message
  starts work without a story.

Claude Code gives these figures to no hook. The plugin reads them in the journal of the
session, on your machine. The format of this journal is not documented: if it changes,
the figures stop until an update of the plugin, and everything else goes on.

## What is sent

By the hooks: event type, session id (or shared task list id), task id, task title, story key,
status and time; and, for a wait, its kind, its time and the name of the tool to
approve; and, for each day and story of a session, the number of tokens and seconds.
Nothing else: `lib/filter.mjs`, `lib/waiting.mjs` and `lib/usage.mjs` build each event from
that list, and a test fails if any other field gets through. The question, the
command to approve and Claude's answers stay on your machine.

With each of your messages, and every 30 seconds while a story awaits your validation, by a
hook: the time of the previous check, never the message.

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

The server side belongs to Hakagile and is not in this repository.

## Support and licence

Report a problem in the [issues](https://github.com/eloudsa/hakagile-plugin/issues).
They are public: leave out your code, your stories and your tokens.

This plugin is under the [MIT licence](LICENSE). The licence covers the plugin, not
the Hakagile application. How Hakagile handles your data is described in its
[privacy policy](https://hakagile.com/privacy).

This is an independent project. It is not made or endorsed by Anthropic; Claude and
Claude Code are its trademarks.
