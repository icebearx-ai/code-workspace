"use strict";

const path = require("node:path");

const deepseekAdapter = {
  toolId: "deepseek",
  displayName: "DeepSeek",
  skillsDir: ".deepseek/skills",
  commandsDir: ".deepseek/prompts",
  hook: {
    supported: true,
    configPath: path.join(".deepseek", "hooks.json"),
    event: "SessionStart",
    grouped: true,
    outputFormat: "additionalContext",
    envVar: "DEEPSEEK_PLUGIN_ROOT",
  },
  getCommandPath(commandId) {
    return path.join(".deepseek", "prompts", `codew-${commandId}.md`);
  },
  formatCommand(content) {
    return `---
description: ${content.description}
argument-hint: command arguments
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

module.exports = { deepseekAdapter };
