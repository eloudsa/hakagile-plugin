---
name: link
description: Link this repository to a Hakagile project, from the browser.
argument-hint: "[dev]"
disable-model-invocation: true
allowed-tools: Bash(node *hakagile.mjs *)
---

Link this repository to a Hakagile project. Run exactly these commands, in order.

1. Run:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/scripts/hakagile.mjs" link-start "${CLAUDE_PROJECT_DIR}" $ARGUMENTS
   ```

   It opens Hakagile in the browser and prints a code.
2. Before anything else, tell the user, in their language: the code, that they must
   check that the page shows the same one, then choose the project and authorize.
   Give them the address of the page too, in case it did not open.
3. Run this command, which waits for their authorization, with a timeout of 600000 ms:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/scripts/hakagile.mjs" link-wait "${CLAUDE_PROJECT_DIR}"
   ```

4. Tell the user what it printed: the project, anything left to do by hand, and that
   they must open a new session for the link to take effect.

If a command fails, give its message to the user and stop. Do not read or change
Hakagile's configuration files yourself: they hold the project's token.
