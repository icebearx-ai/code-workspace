const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");

const { DEFAULT_WORKSPACE_NAME, configPath, loadConfig } = require("../core/config");
const { AGENT_TOOLS } = require("../core/agent-tools");
const { DEFAULT_WORKSPACE_LANGUAGE, SUPPORTED_LANGUAGES, resolveWorkspaceLanguage } = require("../core/language");
const { createInitPlan } = require("./plan");
const { createInteractiveUi } = require("./ui");
const { formatPermissionPlan, planPermissionChanges } = require("../core/permissions");
async function collectInitPlan(root, manifest, options = {}) {
  const ui = options.ui || await createInteractiveUi(options);
  ui.intro();
  ui.note("Environment", [
    `Node.js ${options.nodeVersion || process.versions.node}`,
    `Target ${root}`,
  ]);

  const requestedLanguage = options.language;
  const existingLanguage = resolveWorkspaceLanguage(root, {
    language: requestedLanguage,
    defaultLanguage: DEFAULT_WORKSPACE_LANGUAGE,
    allowLegacy: true,
  });
  const existing = (fs.existsSync(configPath(root)) || require("../core/workspace-manifest").hasWorkspaceManifest(root)) ? loadConfig(root, { defaultLanguage: existingLanguage }) : null;
  const name = options.workspaceName || await ui.text("Workspace name", existing?.workspace?.name || DEFAULT_WORKSPACE_NAME);
  const languageChoices = SUPPORTED_LANGUAGES.map((entry) => ({
    value: entry.value,
    label: `${entry.label} · ${entry.value}`,
  }));
  const language = requestedLanguage || await ui.select(
    "Workspace language",
    languageChoices,
    Math.max(0, languageChoices.findIndex((entry) => entry.value === existingLanguage))
  );
  const toolChoices = AGENT_TOOLS.map((tool) => ({ value: tool.value, label: tool.name }));
  const tools = options.tools || await ui.multiselect(
    "Agent tools (select any)",
    toolChoices,
    options.initialTools || ["claude", "codex"]
  );
  const workspace = {
    ...(existing?.workspace || { uuid: randomUUID() }), name,
  };
  const plan = createInitPlan({ root, workspace, tools, language });
  ui.note("Ready to initialize", [
    `Workspace  ${workspace.name}`,
    `Language   ${language}`,
    `Tools      ${tools.length ? tools.join(", ") : "none"}`,
  ]);
  if (existing?.projects?.length) {
    const permissionPlan = planPermissionChanges({
      root,
      tools,
      grants: existing.projects.map((project) => project.location).filter(Boolean),
    });
    ui.note("Agent authorization", formatPermissionPlan(permissionPlan).split("\n"));
  }
  if (!await ui.confirm("Continue?", true)) {
    (ui.cancel || ui.close)("Initialization cancelled. No changes were made.");
    const error = new Error("Initialization cancelled. No changes were made.");
    error.code = "INIT_CANCELLED";
    throw error;
  }
  ui.close("Plan confirmed. Starting initialization…");
  return plan;
}

module.exports = { collectInitPlan };
