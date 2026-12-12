"use strict";

const { WorkspaceError } = require("../../core/errors");
const { SESSION_START_FORMATS, sessionStartOutput } = require("../../core/session-start-hook");
const { success } = require("../result");

function executeHookSessionStart(invocation) {
  const format = invocation.options.format;
  const output = sessionStartOutput(format);
  if (!output) {
    throw new WorkspaceError("HOOK_FORMAT_INVALID", `Unsupported SessionStart hook output format: ${format || "missing"}`, {
      option: "format",
      actual: format || null,
      supported: SESSION_START_FORMATS,
    });
  }
  return {
    ...success("hook.session-start", { format }),
    raw: `${JSON.stringify(output)}\n`,
  };
}

module.exports = { executeHookSessionStart };
