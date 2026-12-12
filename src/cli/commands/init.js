const path = require("node:path");

const { WorkspaceError } = require("../../core/errors");
const { acquireInitLock } = require("../../core/init-lock");
const { loadInitManifest } = require("../../core/init");
const { collectInitPlan } = require("../../init/wizard");
const { success } = require("../result");

function migrationData(plan) {
  if (!plan) return null;
  return {
    fromVersion: plan.schema.fromVersion,
    toVersion: plan.schema.toVersion,
    changed: plan.changed,
    steps: plan.steps,
    schemaSteps: plan.schema.steps,
    language: plan.language,
    writeTargets: plan.writeTargets,
  };
}

async function executeInit(invocation) {
  const root = path.resolve(invocation.args[0] || ".");
  const releaseInitLock = await acquireInitLock(root);
  try {
    return await executeInitUnlocked(invocation, root);
  } finally {
    await releaseInitLock();
  }
}

async function executeInitUnlocked(invocation, root) {
  const { options } = invocation;
  if (options.json && options.yes !== true) throw new WorkspaceError("CLI_CONFIRMATION_REQUIRED", "Re-run codew init with --yes in JSON mode.");
  const { prepareSharedConfiguration, initializeSharedWorkspace } = require("../../core/shared-initializer");
  const prepared = prepareSharedConfiguration(root, {
    tools: options.tools, language: options.language, profile: options.profile,
    workspaceName: options["workspace-name"], codewVersion: options["codew-version"],
  });
  const interactive = invocation.dependencies?.interactive ?? (!options.json && !options.yes && process.stdin.isTTY && process.stdout.isTTY);
  let plan = null;
  if (interactive) {
    try {
      plan = await collectInitPlan(root, loadInitManifest(), {
        tools: options.tools !== undefined ? prepared.manifest.tools : undefined,
        initialTools: prepared.manifest.tools,
        workspaceName: options["workspace-name"], language: options.language,
      });
    } catch (error) {
      if (error.code === "INIT_CANCELLED") return success("init", { action: "cancel" }, "Initialization cancelled. No changes were made.");
      throw error;
    }
  }
  const result = await initializeSharedWorkspace(root, {
    tools: plan?.tools || prepared.manifest.tools,
    language: plan?.language || prepared.manifest.workspace.language,
    workspaceName: plan?.workspace.name || prepared.manifest.workspace.name,
    codewVersion: prepared.manifest.codewVersion,
    workspaceUuid: plan?.workspace.uuid || prepared.manifest.workspace.uuid,
    force: options.force === true, lockHeld: true, profile: options.profile,
  });
  return success("init", {
    ...result,
    language: result.workspace.language,
    tools: { tools: result.tools, source: options.tools !== undefined ? "cli" : "workspace-manifest" },
    plan,
  }, `Code Workspace is ready.\nWorkspace: ${result.workspace.name} (${result.workspace.uuid})\nLanguage: ${result.workspace.language}\nShare codew.json, codew-projects/ and .gitignore; run codew install after pulling configuration changes.`, result.diagnostics);
}

module.exports = { executeInit, migrationData };
