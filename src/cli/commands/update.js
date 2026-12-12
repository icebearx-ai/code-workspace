const path = require("node:path");

const { applyAgentHooks, planAgentHooks } = require("../../core/agent-hooks");
const { cleanupObsoleteAssets, planObsoleteAssets } = require("../../core/assets");
const {
  configPath,
  loadConfig,
  loadState,
  resolveProjectConfigPath,
  saveConfig,
  statePath,
} = require("../../core/config");
const { WorkspaceError } = require("../../core/errors");
const { commitUpdateState, loadInitManifest } = require("../../core/init");
const { workspaceGuide } = require("../../core/language");
const { inspectManagedFiles, installManagedFiles, planManagedFiles } = require("../../core/managed-files");
const { planWorkspaceMaintenance } = require("../../core/migration");
const { inspectProjectPermissions } = require("../../core/permissions");
const { resolveWorkspaceTools } = require("../../core/tools");
const { createFileTransaction } = require("../../core/transaction");
const { success } = require("../result");
const { migrationData } = require("./init");

function verifyUpdatedManagedFiles(root, manifest, tools, variables) {
  const inspection = inspectManagedFiles(root, manifest, tools, variables);
  const incomplete = [
    ...inspection.managedOld.map((target) => ({ target, state: "managed-old" })),
    ...inspection.replaceable.map((target) => ({ target, state: "replaceable" })),
    ...inspection.missing.map((target) => ({ target, state: "missing" })),
    ...inspection.unknown.map((target) => ({ target, state: "unknown" })),
  ];
  if (incomplete.length > 0) {
    throw new WorkspaceError(
      "UPDATE_POSTCONDITION_FAILED",
      `Updated managed files failed verification: ${incomplete.map((entry) => `${entry.target} (${entry.state})`).join(", ")}`,
      { files: incomplete, remediation: "Run codew doctor --json, review the reported files, and retry update." }
    );
  }
  return inspection;
}

function updateWorkspace(root, options = {}) {
  if (require("../../core/workspace-manifest").hasWorkspaceManifest(root)) {
    throw new WorkspaceError("UPDATE_API_DEPRECATED", "Shared workspaces use installWorkspace(); configuration editing uses initializeSharedWorkspace().");
  }
  const manifest = loadInitManifest();
  const initialState = loadState(root);
  if (!initialState) {
    throw new WorkspaceError(
      "UPDATE_STATE_MISSING",
      "Local initialization state is missing; update can only run on an initialized workspace.",
      { file: statePath(root), remediation: "Re-run codew init . --yes before updating this workspace." }
    );
  }
  const toolSelection = resolveWorkspaceTools({
    explicit: options.tools,
    state: initialState,
    manifestTools: manifest.tools,
  });
  const tools = toolSelection.tools;
  const migration = planWorkspaceMaintenance(root, {
    language: options.language,
    allowLegacy: true,
    defaultLanguage: false,
  });
  const language = migration.language.value;
  const config = loadConfig(root, { defaultLanguage: language });
  const nextConfig = { ...config, workspace: { ...config.workspace, language } };
  const variables = { WORKSPACE_LANGUAGE: language, WORKSPACE_USER_GUIDE: workspaceGuide(language) };
  let managedPlan;
  let obsoletePlan;
  let hookPlan;
  try {
    managedPlan = planManagedFiles(root, manifest, tools, {
      force: options.force === true,
      variables,
    });
    obsoletePlan = planObsoleteAssets(root, tools, { force: options.force === true });
    hookPlan = planAgentHooks(root, tools, { previousTools: initialState.tools || [] });
  } catch (error) {
    if (options.language && /unknown changes/.test(error.message)) {
      throw new WorkspaceError("MANAGED_FILE_UNKNOWN", `${error.message}. No configuration or artifacts were changed.`, {
        remediation: `Review the file or re-run codew update --language ${language} --force.`,
      });
    }
    throw error;
  }
  const transaction = createFileTransaction([
    configPath(root),
    resolveProjectConfigPath(root),
    statePath(root),
    ...managedPlan.plans.map((plan) => plan.target),
    ...obsoletePlan.map((plan) => path.join(root, plan.target)),
    ...hookPlan.targets,
  ]);
  try {
    const obsoleteFiles = cleanupObsoleteAssets(root, tools, { force: options.force === true });
    options.injectFailure?.("after-obsolete-cleanup", obsoleteFiles);
    const managedFiles = installManagedFiles(root, manifest, tools, {
      force: options.force === true,
      variables,
    });
    options.injectFailure?.("after-managed-install", managedFiles);
    const agentHooks = applyAgentHooks(root, tools, {
      previousTools: initialState.tools || [],
      plan: hookPlan,
      injectFailure: options.injectFailure,
    });
    options.injectFailure?.("after-agent-hooks-install", agentHooks);
    saveConfig(root, nextConfig);
    options.injectFailure?.("after-config-save", nextConfig);
    verifyUpdatedManagedFiles(root, manifest, tools, variables);
    const result = {
      language,
      tools: toolSelection,
      migration: migrationData(migration),
      obsoleteFiles,
      managedFiles,
      agentHooks,
      forcedUnknown: managedPlan.plans.filter((plan) => plan.reason === "unknown").map((plan) => plan.entry.target),
      diagnostics: [],
    };
    const previousTools = new Set(initialState.tools || []);
    const addedTools = tools.filter((tool) => !previousTools.has(tool));
    if (addedTools.length > 0 && nextConfig.projects.length > 0) {
      for (const inspection of inspectProjectPermissions({ root, tools: addedTools, projects: nextConfig.projects })) {
        if (inspection.missing.length === 0) continue;
        result.diagnostics.push({
          code: "WORKSPACE_PERMISSION_APPLY_REQUIRED",
          severity: "warning",
          message: `${inspection.tool} is selected but lacks authorization for ${inspection.missing.length} registered project director${inspection.missing.length === 1 ? "y" : "ies"}.`,
          tool: inspection.tool,
          directories: inspection.missing,
          file: inspection.target,
          remediation: "Review and run codew permissions apply --yes.",
        });
      }
    }
    options.injectFailure?.("after-verify", result);
    const state = commitUpdateState(root, manifest, {
      tools,
      removeLegacyWorkspaceLanguage: true,
      agentHooks: agentHooks.state,
    });
    options.injectFailure?.("after-state-save", state);
    transaction.commit();
    return result;
  } catch (error) {
    transaction.rollback(error);
    throw error;
  }
}

async function executeUpdate(invocation) {
  if (invocation.options.language !== undefined || invocation.options.tools !== undefined) {
    throw new WorkspaceError("UPDATE_OPTIONS_DEPRECATED", "Use codew init --language/--tools to edit shared configuration; use codew install to apply it.");
  }
  const result = await require("./install").executeInstall(invocation);
  result.command = "update";
  result.diagnostics = [...(result.diagnostics || []), { severity: "warning", code: "COMMAND_DEPRECATED", message: "codew update is deprecated; use codew install." }];
  return success("update", result.data, "codew update is deprecated; workspace configuration applied. Use codew install.", result.diagnostics);
}

module.exports = { executeUpdate, updateWorkspace };
