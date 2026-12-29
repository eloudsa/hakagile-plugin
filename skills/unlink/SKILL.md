---
name: unlink
description: Unlink this repository from its Hakagile project.
disable-model-invocation: true
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/hakagile.mjs" *)
---

Run this command and give its result to the user, in their language. The tasks
already on the board stay.

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/hakagile.mjs" unlink "${CLAUDE_PROJECT_DIR}"
```
