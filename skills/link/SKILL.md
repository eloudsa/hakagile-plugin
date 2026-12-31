---
name: link
description: Link this repository to a Hakagile project, from the browser.
argument-hint: "[dev]"
disable-model-invocation: true
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/hakagile.mjs" *)
---

Link this repository to a Hakagile project. Run exactly these commands, in order.

1. Run:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/scripts/hakagile.mjs" link-start "${CLAUDE_PROJECT_DIR}" $ARGUMENTS
   ```

   It opens Hakagile in the browser and prints a code.
2. Run this command **in the background** (`run_in_background: true`). It waits up to
   10 minutes for the user's authorization:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/scripts/hakagile.mjs" link-wait "${CLAUDE_PROJECT_DIR}"
   ```

3. End your turn at once with a message to the user, in their language. They cannot
   approve safely without the code, and see it only if you write it: give the code,
   say to check that the page shows the same one, then to choose the project and
   authorize. Add the address of the page, in case it did not open. Do not poll the
   command: you are told when it ends.
4. When it ends, read its output and tell the user what it says: the project,
   anything left to do by hand, and that the link works from now on, in this session
   too. Follow the working rules it prints from there on. If work is already under way
   in this session, give it its stories now, as those rules say. If the Hakagile tools
   do not appear, tell the user to leave this session and resume it.

If a command fails, give its message to the user and stop. Do not read or change
Hakagile's configuration files yourself: they hold the project's token.
