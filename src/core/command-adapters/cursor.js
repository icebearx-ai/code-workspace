"use strict";

const path = require("node:path");

const cursorAdapter = {
  toolId: "cursor",
  displayName: "Cursor",
  skillsDir: ".cursor/skills",
  commandsDir: ".cursor/commands",
  hook: {
    supported: true,
    configPath: path.join(".cursor", "hooks.json"),
    event: "sessionStart",
    grouped: false,
    outputFormat: "additional_context",
    envVar: "CURSOR_PLUGIN_ROOT",
  },
  getCommandPath(commandId) {
    return path.join(".cursor", "commands", `codew-${commandId}.md`);
  },
  formatCommand(content) {
    return `---
name: /codew-${content.name}
id: codew-${content.name}
category: ${content.category || "workspace"}
description: ${content.description}
---

${content.body}
`;
  },
  getHookConfig(outputFormat) {
    return {
      version: 1,
      hooks: {
        sessionStart: [
          {
            command: `codew hook session-start --format ${outputFormat}`,
          },
        ],
      },
    };
  },
};

module.exports = { cursorAdapter };
