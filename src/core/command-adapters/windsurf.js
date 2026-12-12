"use strict";

const path = require("node:path");

const windsurfAdapter = {
  toolId: "windsurf",
  displayName: "Windsurf",
  skillsDir: ".windsurf/skills",
  commandsDir: ".windsurf/workflows",
  hook: {
    supported: true,
    configPath: path.join(".windsurf", "hooks.json"),
    event: "SessionStart",
    grouped: true,
    outputFormat: "additionalContext",
    envVar: "WINDSURF_PLUGIN_ROOT",
  },
  getCommandPath(commandId) {
    return path.join(".windsurf", "workflows", `codew-${commandId}.md`);
  },
  formatCommand(content) {
    return `${content.body}\n`;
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

module.exports = { windsurfAdapter };
