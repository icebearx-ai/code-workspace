"use strict";

const path = require("node:path");

const claudeAdapter = {
  toolId: "claude",
  displayName: "Claude Code",
  skillsDir: ".claude/skills",
  commandsDir: ".claude/commands/codew",
  hook: {
    supported: true,
    configPath: path.join(".claude", "settings.local.json"),
    event: "SessionStart",
    grouped: true,
    outputFormat: "hookSpecificOutput",
    envVar: "CLAUDE_PROJECT_DIR",
  },
  getCommandPath(commandId) {
    return path.join(".claude", "commands", "codew", `${commandId}.md`);
  },
  formatCommand(content) {
    return `---
name: ${content.name}
description: ${content.description}
category: ${content.category || "workspace"}
---

${content.body}
`;
  },
  getHookConfig(outputFormat) {
    return {
      hooks: {
        SessionStart: [
          {
            hooks: [
              {
                type: "command",
                command: `codew hook session-start --format ${outputFormat}`,
              },
            ],
          },
        ],
      },
    };
  },
};

module.exports = { claudeAdapter };
