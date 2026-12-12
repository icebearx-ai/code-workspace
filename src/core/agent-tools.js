"use strict";

const { WorkspaceError } = require("./errors");
const { ADAPTERS } = require("./command-adapters");

// The public tool catalog is derived from concrete adapters so a tool cannot be
// accepted by the CLI without a corresponding integration implementation.
const AGENT_TOOLS = Object.freeze([...ADAPTERS.values()].map((adapter) => Object.freeze({
  name: adapter.displayName,
  value: adapter.toolId,
  skillsDir: adapter.skillsDir,
})));

const SUPPORTED_TOOLS = Object.freeze(AGENT_TOOLS.map((t) => t.value));

function getToolDefinition(toolId) {
  return AGENT_TOOLS.find((t) => t.value === toolId) || null;
}

function normalizeTools(value, label = "tools") {
  const normalized = normalizeToolList(value);
  const unsupported = normalized.filter((tool) => !SUPPORTED_TOOLS.includes(tool));
  if (unsupported.length > 0) {
    throw new WorkspaceError("CLI_INVALID_TOOLS", `Unsupported AI tool${unsupported.length === 1 ? "" : "s"}: ${unsupported.join(", ")}`, {
      actual: unsupported,
      supported: SUPPORTED_TOOLS,
      source: label,
    });
  }
  return normalized;
}

function normalizeToolList(value) {
  let tools;
  if (Array.isArray(value)) tools = value;
  else if (value === "none") tools = [];
  else if (value === "all") tools = [...SUPPORTED_TOOLS];
  else tools = String(value || "").split(",").map((entry) => entry.trim()).filter(Boolean);
  return [...new Set(tools)];
}

function resolveWorkspaceTools(options = {}) {
  if (options.explicit !== undefined) {
    return { tools: normalizeTools(options.explicit, "cli"), source: "cli" };
  }
  if (options.declaration) return { tools: normalizeTools(options.declaration.tools, "codew.json"), source: "workspace-manifest" };
  const persisted = options.state?.tools;
  if (persisted !== undefined) {
    const requested = normalizeToolList(persisted);
    const tools = requested.filter((tool) => SUPPORTED_TOOLS.includes(tool));
    const unsupported = requested.filter((tool) => !SUPPORTED_TOOLS.includes(tool));
    return {
      tools,
      source: "workspace-state",
      ...(unsupported.length > 0 ? { unsupported } : {}),
    };
  }
  return { tools: normalizeTools(options.manifestTools || ["claude", "codex"], "manifest"), source: "manifest" };
}

const PERMISSION_CAPABLE_TOOLS = Object.freeze(["claude", "codex"]);

function filterPermissionCapable(tools) {
  return (tools || []).filter((tool) => PERMISSION_CAPABLE_TOOLS.includes(tool));
}

module.exports = {
  AGENT_TOOLS,
  SUPPORTED_TOOLS,
  PERMISSION_CAPABLE_TOOLS,
  filterPermissionCapable,
  getToolDefinition,
  normalizeTools,
  normalizeToolList,
  resolveWorkspaceTools,
};
