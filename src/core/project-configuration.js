const { configPath, loadConfigProjection, loadState, resolveProjectConfigPath, saveProjectConfig } = require("./config");
const { filterPermissionCapable } = require("./agent-tools");
const { WorkspaceError } = require("./errors");
const { loadInitManifest } = require("./init");
const { applyPermissionPlan, planPermissionChanges } = require("./permissions");
const { resolveWorkspaceTools } = require("./tools");
const { createFileTransaction } = require("./transaction");

function projectPermissionTools(root, options = {}) {
  const selection = resolveWorkspaceTools({
    explicit: options.tools ?? (require("./workspace-manifest").hasWorkspaceManifest(root) ? require("./workspace-manifest").loadWorkspaceManifest(root).tools : undefined),
    state: loadState(root),
    manifestTools: loadInitManifest().tools,
  });
  return {
    ...selection,
    tools: filterPermissionCapable(selection.tools),
  };
}

function fallbackPermissionPlan(root, nextConfig, options = {}) {
  const previous = (options.loadConfigProjection || loadConfigProjection)(root, ["projects"]);
  const previousLocations = new Set(previous.projects.map((project) => project.location));
  const nextLocations = new Set(nextConfig.projects.map((project) => project.location));
  return planPermissionChanges({
    root,
    tools: projectPermissionTools(root, options).tools,
    grants: [...nextLocations].filter((location) => !previousLocations.has(location)),
    revokes: [...previousLocations].filter((location) => !nextLocations.has(location)),
  }, options);
}

function applyProjectConfiguration(root, nextConfig, permissionPlan, options = {}) {
  if (!permissionPlan?.plans) {
    options = permissionPlan || options;
    permissionPlan = fallbackPermissionPlan(root, nextConfig, options);
  }
  if (options.expectedSources) require('./project-profiles').assertSources(options.expectedSources);
  if (options.expectedConfig) {
    const observed = require("./config").loadConfig(root);
    const digest = require("./workspace-manifest").configDigest;
    if (digest(observed) !== digest(options.expectedConfig)) throw new WorkspaceError("PROJECT_CONFIGURATION_CONFLICT", "Workspace configuration changed while preparing the project operation.");
  }
  const projectFile = (options.resolveProjectConfigPath || resolveProjectConfigPath)(root);
  const transaction = createFileTransaction([...require("./shared-configuration").configurationWriteTargets(root), ...permissionPlan.targets]);
  try {
    (options.saveProjectConfig || saveProjectConfig)(root, nextConfig.projects);
    options.injectFailure?.("after-config-save");
    const persisted = (options.loadConfigProjection || loadConfigProjection)(root, ["projects"]);
    if (require("./workspace-manifest").configDigest(persisted.projects) !== require("./workspace-manifest").configDigest(nextConfig.projects)) {
      throw new WorkspaceError("PROJECT_CONFIGURATION_VERIFY_FAILED", "Persisted project configuration does not match the confirmed plan.");
    }
    const permissions = (options.applyPermissionPlan || applyPermissionPlan)(permissionPlan, { ...options, transaction });
    options.injectFailure?.("after-permissions-sync");
    transaction.commit();
    return permissions;
  } catch (error) {
    transaction.rollback(error);
    throw new WorkspaceError(
      "PROJECT_CONFIGURATION_UPDATE_FAILED",
      `Project configuration update rolled back: ${error.message}`,
      { ...(error.details || {}), cause: error.code || error.name }
    );
  }
}

module.exports = { applyProjectConfiguration, projectPermissionTools };
