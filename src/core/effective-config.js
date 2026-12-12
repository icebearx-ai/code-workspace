const { loadWorkspaceManifest } = require('./workspace-manifest');
const { loadLocalBindings } = require('./local-bindings');
function resolveEffectiveConfig(root, options = {}) {
  const manifest = options.manifest || loadWorkspaceManifest(root);
  const bindings = options.bindings || loadLocalBindings(root);
  return {
    schemaVersion: 2,
    workspace: { ...manifest.workspace },
    projects: require('./project-profiles').resolveProjectProfile(root, {
      manifest,
      bindings,
      ...(options.profile ? { profile: options.profile } : {}),
    }).projects.map((project) => ({ ...project, location: bindings.projects[project.name]?.location ?? null })),
  };
}
module.exports = { resolveEffectiveConfig };
