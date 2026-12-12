"use strict";

const fs = require("node:fs");
const path = require("node:path");

const { WorkspaceError } = require("./errors");
const { atomicWrite } = require("./fs");
const { ADAPTERS, getHookAdaptersForTools } = require("./command-adapters");

const LEGACY_CLAUDE_PLUGIN_TARGET = path.join(".claude-plugin", "plugin.json");
const MANAGED_HOOK_COMMAND = /(?:^|[\s"'`])(?:codew|code-workspace)\s+hook\s+session-start(?:\s|$)/;

function unique(values) {
  return [...new Set(values)];
}

function relative(root, file) {
  return path.relative(root, file).split(path.sep).join(path.posix.sep);
}

function renderJson(value) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
}

function isManagedHookEntry(entry) {
  if (!entry || typeof entry.command !== "string") return false;
  return MANAGED_HOOK_COMMAND.test(entry.command);
}

function expectedHookConfig(adapter) {
  return adapter.getHookConfig(adapter.hook.outputFormat);
}

function expectedCommand(adapter) {
  const config = expectedHookConfig(adapter);
  const entries = config.hooks[adapter.hook.event];
  if (adapter.hook.grouped) return entries[0].hooks[0].command;
  return entries[0].command;
}

function invalidConfig(file, message) {
  return new WorkspaceError("AGENT_HOOK_CONFIG_INVALID", `Invalid Agent hook configuration ${file}: ${message}`, {
    file,
    remediation: "Repair the hook configuration file, then run codew install for a shared workspace or codew init for legacy setup.",
  });
}

function parseHookConfig(file, adapter) {
  if (!fs.existsSync(file)) return { exists: false, config: {} };
  const content = fs.readFileSync(file, "utf8");
  if (!content.trim()) return { exists: true, config: {} };
  let config;
  try {
    config = JSON.parse(content);
  } catch (error) {
    throw invalidConfig(file, error.message);
  }
  if (!config || typeof config !== "object" || Array.isArray(config)) throw invalidConfig(file, "top-level JSON value must be an object");
  if (config.hooks != null && (!config.hooks || typeof config.hooks !== "object" || Array.isArray(config.hooks))) {
    throw invalidConfig(file, "hooks must be an object");
  }
  const eventValue = config.hooks?.[adapter.hook.event];
  if (eventValue != null && !Array.isArray(eventValue)) throw invalidConfig(file, `${adapter.hook.event} must be an array`);
  if (adapter.hook.grouped) {
    for (const group of eventValue || []) {
      if (!group || typeof group !== "object" || Array.isArray(group)) throw invalidConfig(file, `${adapter.hook.event} entries must be objects`);
      if (group.hooks != null && !Array.isArray(group.hooks)) throw invalidConfig(file, `${adapter.hook.event} hook groups must contain a hooks array`);
      for (const hook of group.hooks || []) {
        if (!hook || typeof hook !== "object" || Array.isArray(hook)) throw invalidConfig(file, `${adapter.hook.event} hooks must be objects`);
      }
    }
  } else {
    for (const hook of eventValue || []) {
      if (!hook || typeof hook !== "object" || Array.isArray(hook)) throw invalidConfig(file, `${adapter.hook.event} entries must be objects`);
    }
  }
  return { exists: true, config, content: Buffer.from(content) };
}

function stripManagedHooks(config, adapter) {
  const next = structuredClone(config);
  if (!next.hooks || !Array.isArray(next.hooks[adapter.hook.event])) return next;
  if (adapter.hook.grouped) {
    next.hooks[adapter.hook.event] = next.hooks[adapter.hook.event]
      .map((group) => ({ ...group, hooks: (group.hooks || []).filter((hook) => !isManagedHookEntry(hook)) }))
      .filter((group) => group.hooks.length > 0);
  } else {
    next.hooks[adapter.hook.event] = next.hooks[adapter.hook.event].filter((hook) => !isManagedHookEntry(hook));
  }
  if (next.hooks[adapter.hook.event].length === 0) delete next.hooks[adapter.hook.event];
  if (Object.keys(next.hooks).length === 0) delete next.hooks;
  return next;
}

function mergeManagedHooks(config, adapter) {
  const next = stripManagedHooks(config, adapter);
  const desired = expectedHookConfig(adapter).hooks[adapter.hook.event];
  next.hooks = { ...(next.hooks || {}), [adapter.hook.event]: [...(next.hooks?.[adapter.hook.event] || []), ...desired] };
  // Keep existing root key order when hooks are stripped and reinserted.
  return { ...structuredClone(config), ...next };
}

function inspectManagedHookConfig(root, adapter) {
  const file = path.join(root, adapter.hook.configPath);
  const target = relative(root, file);
  try {
    const current = parseHookConfig(file, adapter);
    if (!current.exists) return { toolId: adapter.toolId, target, file, state: "missing" };
    const managed = adapter.hook.grouped
      ? (current.config.hooks?.[adapter.hook.event] || []).flatMap((group) => group.hooks || []).filter(isManagedHookEntry)
      : (current.config.hooks?.[adapter.hook.event] || []).filter(isManagedHookEntry);
    if (managed.length === 0) return { toolId: adapter.toolId, target, file, state: "missing" };
    const command = expectedCommand(adapter);
    return {
      toolId: adapter.toolId,
      target,
      file,
      state: managed.length === 1 && managed[0].command === command ? "ok" : "outdated",
      command: managed[0].command,
      expectedCommand: command,
    };
  } catch (error) {
    return { toolId: adapter.toolId, target, file, state: "invalid", error };
  }
}

function isLegacyClaudePlugin(config) {
  return Boolean(
    config &&
    typeof config === "object" &&
    !Array.isArray(config) &&
    config.name === "code-workspace" &&
    config.description === "Code Workspace agent integration for local multi-project management" &&
    config.hooks &&
    Array.isArray(config.hooks.SessionStart)
  );
}

function inspectLegacyClaudePlugin(root) {
  const file = path.join(root, LEGACY_CLAUDE_PLUGIN_TARGET);
  if (!fs.existsSync(file)) return null;
  try {
    const content = fs.readFileSync(file);
    const config = JSON.parse(content.toString("utf8"));
    return isLegacyClaudePlugin(config) ? { file, target: relative(root, file), action: "remove", previous: content } : null;
  } catch {
    return null;
  }
}

function inspectAgentHooks(root, tools) {
  const adapters = getHookAdaptersForTools(tools);
  const files = adapters.map((adapter) => inspectManagedHookConfig(root, adapter));
  const byState = (state) => files.filter((entry) => entry.state === state).map((entry) => entry.target);
  return {
    files,
    missing: byState("missing"),
    outdated: byState("outdated"),
    invalid: byState("invalid").map((target) => {
      const entry = files.find((candidate) => candidate.target === target);
      return { target, message: entry.error?.message || "Invalid hook configuration", code: entry.error?.code || "AGENT_HOOK_CONFIG_INVALID" };
    }),
    ok: files.every((entry) => entry.state === "ok"),
    legacyClaudePlugin: inspectLegacyClaudePlugin(root),
  };
}

function agentHookTargets(root) {
  const targets = getHookAdaptersForTools([...ADAPTERS.keys()]).map((adapter) => path.join(root, adapter.hook.configPath));
  targets.push(path.join(root, LEGACY_CLAUDE_PLUGIN_TARGET));
  return unique(targets);
}

function configOperation(root, adapter, selected) {
  const file = path.join(root, adapter.hook.configPath);
  const target = relative(root, file);
  let current;
  try {
    current = parseHookConfig(file, adapter);
  } catch (error) {
    throw error;
  }
  const next = selected ? mergeManagedHooks(current.config, adapter) : stripManagedHooks(current.config, adapter);
  const empty = Object.keys(next).length === 0;
  const content = empty ? null : renderJson(next);
  const previous = current.exists ? current.content : null;
  if (!current.exists && content === null) return { toolId: adapter.toolId, file, target, action: "skip", content: null, previous };
  if (!current.exists) return { toolId: adapter.toolId, file, target, action: "write", content, previous };
  if (content === null) return { toolId: adapter.toolId, file, target, action: "remove", content: null, previous };
  if (current.content.equals(content)) return { toolId: adapter.toolId, file, target, action: "skip", content, previous };
  return { toolId: adapter.toolId, file, target, action: "write", content, previous };
}

function planAgentHooks(root, tools, options = {}) {
  const selected = getHookAdaptersForTools(tools);
  const selectedIds = new Set(selected.map((adapter) => adapter.toolId));
  const affectedIds = unique([...(options.previousTools || []), ...(tools || [])]);
  const affected = getHookAdaptersForTools(affectedIds);
  const operations = affected.map((adapter) => configOperation(root, adapter, selectedIds.has(adapter.toolId)));
  const legacy = inspectLegacyClaudePlugin(root);
  if (legacy) operations.push({ toolId: "legacy-claude-plugin", file: legacy.file, target: legacy.target, action: "remove", content: null, previous: legacy.previous });
  return {
    root: path.resolve(root),
    tools: selected.map((adapter) => adapter.toolId),
    operations,
    targets: operations.map((operation) => operation.file),
  };
}

function applyAgentHooks(root, tools, options = {}) {
  const plan = options.plan || planAgentHooks(root, tools, options);
  try {
    for (const operation of plan.operations) {
      if (operation.action !== "skip") {
        const current = fs.existsSync(operation.file) ? fs.readFileSync(operation.file) : null;
        const unchanged = operation.previous === null ? current === null : current !== null && current.equals(operation.previous);
        if (!unchanged) {
          throw new WorkspaceError("AGENT_HOOK_PLAN_STALE", `Agent hook file changed after planning: ${operation.target}`, {
            file: operation.target,
            remediation: "Re-run codew update after reviewing the changed hook file.",
          });
        }
      }
      if (operation.action === "write") atomicWrite(operation.file, operation.content);
      else if (operation.action === "remove" && fs.existsSync(operation.file)) fs.unlinkSync(operation.file);
      options.injectFailure?.(`after-agent-hook-${operation.toolId}`, operation);
    }
    const inspection = inspectAgentHooks(root, tools);
    if (!inspection.ok) {
      const failures = [...inspection.missing, ...inspection.outdated, ...inspection.invalid.map((entry) => entry.target)];
      throw new WorkspaceError("AGENT_HOOK_POSTCONDITION_FAILED", `Agent hook verification failed: ${failures.join(", ")}`, {
        files: inspection.files,
        remediation: "Review the hook files and re-run codew update.",
      });
    }
    const configs = getHookAdaptersForTools(tools).map((adapter) => ({
      toolId: adapter.toolId,
      target: adapter.hook.configPath.split(path.sep).join(path.posix.sep),
      event: adapter.hook.event,
    }));
    return {
      action: plan.operations.some((operation) => operation.action !== "skip") ? "write" : "skip",
      files: plan.operations.map((operation) => ({ toolId: operation.toolId, target: operation.target, action: operation.action })),
      state: {
        tools: getHookAdaptersForTools(tools).map((adapter) => adapter.toolId),
        configs,
      },
    };
  } catch (error) {
    throw error;
  }
}

module.exports = {
  LEGACY_CLAUDE_PLUGIN_TARGET,
  agentHookTargets,
  applyAgentHooks,
  inspectAgentHooks,
  planAgentHooks,
};
