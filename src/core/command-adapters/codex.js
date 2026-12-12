"use strict";

const os = require("node:os");
const path = require("node:path");

function getCodexHome() {
  const envHome = process.env.CODEX_HOME?.trim();
  return path.resolve(envHome ? envHome : path.join(os.homedir(), ".codex"));
}

const codexAdapter = {
  toolId: "codex",
  displayName: "Codex",
  skillsDir: ".codex/skills",
  commandsDir: null,
  hook: {
    supported: true,
    configPath: path.join(".codex", "hooks.json"),
    event: "SessionStart",
    grouped: true,
    outputFormat: "hookSpecificOutput",
    envVar: "CODEX_HOME",
  },
  getCommandPath(commandId) {
    return path.join(getCodexHome(), "prompts", `codew-${commandId}.md`);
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

module.exports = { codexAdapter };
