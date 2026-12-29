---
name: status
description: Tell whether this repository is linked to a Hakagile project, and whether events get through.
disable-model-invocation: true
allowed-tools: Bash(node "${CLAUDE_PLUGIN_ROOT}/scripts/hakagile.mjs" *)
---

Run this command and give its result to the user, in their language:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/hakagile.mjs" status "${CLAUDE_PROJECT_DIR}"
```
