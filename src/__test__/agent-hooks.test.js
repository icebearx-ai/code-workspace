const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const test = require("node:test");

const { doctorWorkspace } = require("../core/doctor");
const { loadInitManifest } = require("../core/init");
const { initializeWorkspace } = require("../core/initializer");
const { updateWorkspace } = require("../cli/commands/update");

const cli = path.resolve(__dirname, "..", "..", "bin", "code-workspace.js");

function temporaryRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "code-workspace-agent-hooks-"));
}

function forbiddenRun(command, args = []) {
  throw new Error(`Unexpected command: ${command} ${args.join(" ")}`);
}

async function initialize(root, tools = ["claude", "codex"]) {
  return initializeWorkspace(root, {
    nodeVersion: "24.0.0",
    tools,
    interactive: false,
    run: forbiddenRun,
    language: "zh-CN",
    dev: false,
  });
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function hookCommands(config) {
  return (config.hooks?.SessionStart || []).flatMap((group) => (group.hooks || []).map((hook) => hook.command));
}

function managedCommands(config) {
  return hookCommands(config).filter((command) => /(?:codew|code-workspace)\s+hook\s+session-start/.test(command));
}

function userCommands(config) {
  return hookCommands(config).filter((command) => !managedCommands({ hooks: { SessionStart: [{ hooks: [{ command }] }] } }).length);
}

function runHookCommand(format) {
  const result = spawnSync(process.execPath, [cli, "hook", "session-start", "--format", format], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

function hash(content) {
  return createHash("sha256").update(content).digest("hex");
}

test("init installs static protocol-specific SessionStart hooks and preserves unrelated hooks", async () => {
  const root = temporaryRoot();
  const claudeFile = path.join(root, ".claude", "settings.local.json");
  const codexFile = path.join(root, ".codex", "hooks.json");
  write(claudeFile, `${JSON.stringify({
    theme: "dark",
    permissions: { allow: ["Read"] },
    hooks: { SessionStart: [{ hooks: [{ type: "command", command: "echo user-claude" }] }] },
  }, null, 2)}\n`);
  write(codexFile, `${JSON.stringify({
    hooks: { SessionStart: [{ hooks: [{ type: "command", command: "echo user-codex" }] }] },
  }, null, 2)}\n`);

  const result = await initialize(root);
  const claude = readJson(claudeFile);
  const codex = readJson(codexFile);
  assert.equal(claude.theme, "dark");
  assert.deepEqual(claude.permissions.allow, ["Read"]);
  assert.deepEqual(userCommands(claude), ["echo user-claude"]);
  assert.deepEqual(userCommands(codex), ["echo user-codex"]);
  assert.equal(managedCommands(claude)[0], "codew hook session-start --format hookSpecificOutput");
  assert.equal(managedCommands(codex)[0], "codew hook session-start --format hookSpecificOutput");
  assert(!fs.existsSync(path.join(root, "AGENTS.md")));
  assert(!fs.existsSync(path.join(root, "CLAUDE.md")));
  assert(!fs.existsSync(path.join(root, ".claude-plugin", "plugin.json")));
  assert(!fs.existsSync(path.join(root, "scripts")));
  assert.equal(result.agentHooks.state.tools.length, 2);
  assert.equal(result.agentHooks.state.script, undefined);

  const claudeOutput = runHookCommand("hookSpecificOutput");
  const codexOutput = runHookCommand("hookSpecificOutput");
  assert.equal(claudeOutput.hookSpecificOutput.hookEventName, "SessionStart");
  assert.match(claudeOutput.hookSpecificOutput.additionalContext, /This workspace uses Code Workspace/);
  assert.deepEqual(Object.keys(codexOutput), ["hookSpecificOutput"]);
  assert.deepEqual(Object.keys(codexOutput.hookSpecificOutput).sort(), ["additionalContext", "hookEventName"]);
  assert.equal(codexOutput.hookSpecificOutput.hookEventName, "SessionStart");
  assert.match(codexOutput.hookSpecificOutput.additionalContext, /Do not inspect, verify, repair, or report on unrelated projects/);
  assert.match(codexOutput.hookSpecificOutput.additionalContext, /`codew project branch update-latest <name\.\.\.> --json`/);
  assert.match(codexOutput.hookSpecificOutput.additionalContext, /`update-latest` applies `allowUpdateLatest` itself/);
  assert.match(codexOutput.hookSpecificOutput.additionalContext, /Do not read or modify project code until `update-latest` returns `update`, `skip\/already-latest`, or `skip\/disabled`/);
  assert.match(codexOutput.hookSpecificOutput.additionalContext, /discard previously read project context and re-read project files/);
  assert.match(codexOutput.hookSpecificOutput.additionalContext, /AGENTS\.md is user-owned/);
  assert.doesNotMatch(codexOutput.hookSpecificOutput.additionalContext, /Workspace: code-workspace|payments-service|health:/);

  const doctor = doctorWorkspace(root, loadInitManifest(), { tools: ["claude", "codex"], run: forbiddenRun });
  assert.equal(doctor.agentHooks.every((entry) => entry.state === "ok"), true);
});

test("update repairs static hooks, preserves user hooks, and removes deselected hooks", async () => {
  const root = temporaryRoot();
  await initialize(root);
  const claudeFile = path.join(root, ".claude", "settings.local.json");
  const codexFile = path.join(root, ".codex", "hooks.json");
  const claude = readJson(claudeFile);
  claude.permissions = { additionalDirectories: ["/tmp/example"] };
  claude.hooks.SessionStart.push({ hooks: [{ type: "command", command: "echo user-claude" }] });
  write(claudeFile, `${JSON.stringify(claude, null, 2)}\n`);
  const codex = readJson(codexFile);
  codex.hooks.SessionStart.push({ hooks: [{ type: "command", command: "echo user-codex" }] });
  write(codexFile, `${JSON.stringify(codex, null, 2)}\n`);
  fs.unlinkSync(codexFile);

  const missingDoctor = doctorWorkspace(root, loadInitManifest(), { tools: ["claude", "codex"], run: forbiddenRun });
  assert(missingDoctor.diagnostics.some((diagnostic) => diagnostic.code === "AGENT_HOOK_MISSING"));

  const repaired = updateWorkspace(root, { tools: ["claude", "codex"], run: forbiddenRun });
  assert.equal(repaired.agentHooks.action, "write");
  assert.deepEqual(userCommands(readJson(claudeFile)), ["echo user-claude"]);
  assert.deepEqual(userCommands(readJson(codexFile)), []);
  assert.deepEqual(managedCommands(readJson(codexFile)), ["codew hook session-start --format hookSpecificOutput"]);
  const repairedDoctor = doctorWorkspace(root, loadInitManifest(), { tools: ["claude", "codex"], run: forbiddenRun });
  assert.equal(repairedDoctor.diagnostics.some((diagnostic) => diagnostic.code.startsWith("AGENT_HOOK")), false);

  const repairedCodex = readJson(codexFile);
  repairedCodex.hooks.SessionStart.push({ hooks: [{ type: "command", command: "echo user-codex" }] });
  write(codexFile, `${JSON.stringify(repairedCodex, null, 2)}\n`);

  updateWorkspace(root, { tools: ["codex"], run: forbiddenRun });
  const claudeAfterDeselect = readJson(claudeFile);
  assert.equal(managedCommands(claudeAfterDeselect).length, 0);
  assert.deepEqual(claudeAfterDeselect.permissions.additionalDirectories, ["/tmp/example"]);
  assert.deepEqual(userCommands(claudeAfterDeselect), ["echo user-claude"]);
  assert.equal(managedCommands(readJson(codexFile)).length, 1);
  assert.deepEqual(userCommands(readJson(codexFile)), ["echo user-codex"]);

  updateWorkspace(root, { tools: [], run: forbiddenRun });
  assert.equal(managedCommands(readJson(codexFile)).length, 0);
  assert.deepEqual(userCommands(readJson(codexFile)), ["echo user-codex"]);
  assert(!fs.existsSync(path.join(root, "scripts")));
});

test("update refreshes managed hook commands and removes verified legacy instructions and plugin hook", async () => {
  const root = temporaryRoot();
  await initialize(root);
  const stateFile = path.join(root, ".codew", "state.json");
  const state = readJson(stateFile);
  const legacy = {
    "AGENTS.md": "legacy codex instructions\n",
    "CLAUDE.md": "legacy claude instructions\n",
  };
  for (const [target, content] of Object.entries(legacy)) {
    write(path.join(root, target), content);
    state.managedFiles[target] = {
      artifactId: target === "AGENTS.md" ? "workspace-codex-instructions" : "workspace-claude-instructions",
      installedSha256: hash(content),
    };
  }
  write(stateFile, `${JSON.stringify(state, null, 2)}\n`);
  const codexFile = path.join(root, ".codex", "hooks.json");
  const codex = readJson(codexFile);
  codex.hooks.SessionStart[0].hooks[0].command = "codew hook session-start --format stale";
  write(codexFile, `${JSON.stringify(codex, null, 2)}\n`);
  write(path.join(root, ".claude-plugin", "plugin.json"), `${JSON.stringify({
    name: "code-workspace",
    description: "Code Workspace agent integration for local multi-project management",
    version: "1.0.0",
    hooks: { SessionStart: [{ hooks: [{ type: "command", command: "bash \"${CLAUDE_PLUGIN_ROOT}/scripts/codew-context.sh\"" }] }] },
  }, null, 2)}\n`);

  const legacyDoctor = doctorWorkspace(root, loadInitManifest(), { tools: ["claude", "codex"], run: forbiddenRun });
  assert(legacyDoctor.diagnostics.some((entry) => entry.code === "LEGACY_MANAGED_ASSET_PRESENT"));
  assert(legacyDoctor.diagnostics.some((entry) => entry.code === "AGENT_HOOK_LEGACY_PLUGIN"));
  assert(legacyDoctor.diagnostics.some((entry) => entry.code === "AGENT_HOOK_OUTDATED"));

  const updated = updateWorkspace(root, { tools: ["claude", "codex"], run: forbiddenRun });
  assert(updated.obsoleteFiles.some((entry) => entry.target === "AGENTS.md" && entry.action === "remove"));
  assert(updated.obsoleteFiles.some((entry) => entry.target === "CLAUDE.md" && entry.action === "remove"));
  assert(updated.agentHooks.files.some((entry) => entry.target === path.join(".claude-plugin", "plugin.json") && entry.action === "remove"));
  assert(!fs.existsSync(path.join(root, "AGENTS.md")));
  assert(!fs.existsSync(path.join(root, "CLAUDE.md")));
  assert(!fs.existsSync(path.join(root, ".claude-plugin", "plugin.json")));
  assert.equal(managedCommands(readJson(codexFile))[0], "codew hook session-start --format hookSpecificOutput");
});

test("update preserves modified legacy instructions and invalid hook configuration blocks writes", async () => {
  const root = temporaryRoot();
  await initialize(root);
  const stateFile = path.join(root, ".codew", "state.json");
  const state = readJson(stateFile);
  state.managedFiles["AGENTS.md"] = { artifactId: "workspace-codex-instructions", installedSha256: hash("original\n") };
  write(stateFile, `${JSON.stringify(state, null, 2)}\n`);
  write(path.join(root, "AGENTS.md"), "locally modified\n");
  assert.throws(
    () => updateWorkspace(root, { tools: ["claude", "codex"], run: forbiddenRun }),
    (error) => error.code === "OBSOLETE_MANAGED_FILE_UNKNOWN"
  );
  assert.equal(fs.readFileSync(path.join(root, "AGENTS.md"), "utf8"), "locally modified\n");
  delete state.managedFiles["AGENTS.md"];
  write(stateFile, `${JSON.stringify(state, null, 2)}\n`);
  fs.unlinkSync(path.join(root, "AGENTS.md"));

  const invalid = path.join(root, ".codex", "hooks.json");
  write(invalid, "{not-json\n");
  const doctor = doctorWorkspace(root, loadInitManifest(), { tools: ["claude", "codex"], run: forbiddenRun });
  assert(doctor.diagnostics.some((diagnostic) => diagnostic.code === "AGENT_HOOK_CONFIG_INVALID"));
  assert.throws(
    () => updateWorkspace(root, { tools: ["claude", "codex"], run: forbiddenRun }),
    (error) => error.code === "AGENT_HOOK_CONFIG_INVALID"
  );
  assert.equal(fs.readFileSync(invalid, "utf8"), "{not-json\n");
});

test("update rolls back refreshed hook files and state after a post-apply failure", async () => {
  const root = temporaryRoot();
  await initialize(root);
  const claudeFile = path.join(root, ".claude", "settings.local.json");
  const codexFile = path.join(root, ".codex", "hooks.json");
  const claude = readJson(claudeFile);
  claude.hooks.SessionStart.push({ hooks: [{ type: "command", command: "echo preserved-user-hook" }] });
  write(claudeFile, `${JSON.stringify(claude, null, 2)}\n`);
  const codex = readJson(codexFile);
  codex.hooks.SessionStart[0].hooks[0].command = "bash old-hook-command";
  write(codexFile, `${JSON.stringify(codex, null, 2)}\n`);
  const stateBefore = fs.readFileSync(path.join(root, ".codew", "state.json"));
  const baseline = new Map([claudeFile, codexFile, path.join(root, ".codew", "state.json")].map((file) => [file, fs.readFileSync(file)]));

  let failure;
  assert.throws(() => updateWorkspace(root, {
    tools: ["claude", "codex"],
    run: forbiddenRun,
    injectFailure: (stage) => {
      if (stage === "after-agent-hooks-install") throw new Error("injected hook refresh failure");
    },
  }), (error) => {
    failure = error;
    return error.message === "injected hook refresh failure";
  });
  assert.equal(failure.details.workspaceRolledBack, true);
  for (const [file, content] of baseline) assert.deepEqual(fs.readFileSync(file), content, file);
  assert.deepEqual(fs.readFileSync(path.join(root, ".codew", "state.json")), stateBefore);
});

test("doctor reports and update removes unsupported tools from legacy state", async () => {
  const root = temporaryRoot();
  await initialize(root);
  const stateFile = path.join(root, ".codew", "state.json");
  const state = readJson(stateFile);
  state.tools = ["kimi", "codex", "amazon-q"];
  write(stateFile, `${JSON.stringify(state, null, 2)}\n`);

  const doctor = doctorWorkspace(root, loadInitManifest(), { run: forbiddenRun });
  assert(doctor.diagnostics.some((entry) => entry.code === "AGENT_TOOL_UNSUPPORTED" && entry.tools.includes("kimi")));
  assert.deepEqual(doctor.tools, ["codex"]);
  assert.deepEqual(doctor.toolSelection.unsupported, ["kimi", "amazon-q"]);

  const updated = updateWorkspace(root, { run: forbiddenRun });
  assert.deepEqual(updated.tools, { tools: ["codex"], source: "workspace-state", unsupported: ["kimi", "amazon-q"] });
  assert.deepEqual(readJson(stateFile).tools, ["codex"]);
  const repaired = doctorWorkspace(root, loadInitManifest(), { run: forbiddenRun });
  assert(!repaired.diagnostics.some((entry) => entry.code === "AGENT_TOOL_UNSUPPORTED"));
});

test("update does not inspect or modify unrelated project-local scripts", async () => {
  const root = temporaryRoot();
  await initialize(root);
  const files = [
    path.join(root, "scripts", "codew-session-start.sh"),
    path.join(root, "scripts", "codew-context.sh"),
  ];
  for (const file of files) write(file, "#!/usr/bin/env bash\necho user-owned\n");

  const doctor = doctorWorkspace(root, loadInitManifest(), { tools: ["claude", "codex"], run: forbiddenRun });
  assert.equal(doctor.diagnostics.some((entry) => entry.code.startsWith("AGENT_HOOK_LEGACY_SCRIPT")), false);

  updateWorkspace(root, { tools: ["claude", "codex"], run: forbiddenRun });
  for (const file of files) assert.equal(fs.readFileSync(file, "utf8"), "#!/usr/bin/env bash\necho user-owned\n");
});

test("user-owned AGENTS.md is never generated, overwritten, or managed", async () => {
  const root = temporaryRoot();
  await initialize(root);
  const agentsFile = path.join(root, "AGENTS.md");
  assert(!fs.existsSync(agentsFile));
  write(agentsFile, "user-owned instructions\n");
  updateWorkspace(root, { run: forbiddenRun });
  doctorWorkspace(root, loadInitManifest(), { run: forbiddenRun });
  assert.equal(fs.readFileSync(agentsFile, "utf8"), "user-owned instructions\n");
  const state = readJson(path.join(root, ".codew", "state.json"));
  assert.equal(state.managedFiles?.["AGENTS.md"], undefined);
});
