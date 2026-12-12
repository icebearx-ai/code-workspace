"use strict";

const path = require("node:path");

const geminiAdapter = {
  toolId: "gemini",
  displayName: "Gemini CLI",
  skillsDir: ".gemini/skills",
  commandsDir: ".gemini/commands/codew",
  hook: {
    supported: true,
    configPath: path.join(".gemini", "hooks.json"),
    event: "SessionStart",
    grouped: true,
    outputFormat: "additionalContext",
    envVar: "GEMINI_PLUGIN_ROOT",
  },
  getCommandPath(commandId) {
    return path.join(".gemini", "commands", "codew", `${commandId}.toml`);
  },
  formatCommand(content) {
    return `description = "${content.description}"

prompt = """
${content.body}
"""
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

module.exports = { geminiAdapter };
