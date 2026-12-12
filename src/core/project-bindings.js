const { WorkspaceError } = require('./errors');
const { loadWorkspaceManifest } = require('./workspace-manifest');
const { loadLocalBindings, saveLocalBindings, localBindingsPath } = require('./local-bindings');
const { inspectGitWorktree } = require('./project');
const { resolveEffectiveConfig } = require('./effective-config');
const { validateProjectRegistry } = require('./validation');
function planProjectBinding(root, name, location) {
  const manifest = loadWorkspaceManifest(root);
  const sources = require('./project-profiles').captureSources(root);
  const profile = require('./project-profiles').resolveProjectProfile(root, { manifest });
  const profiles = profile.catalog.filter(entry => entry.projects.some(project => project.name === name)).map(entry => entry.name);
  const project = profile.projects.find((entry) => entry.name === name);
  if (!project) throw new WorkspaceError('PROJECT_NOT_FOUND', `Unknown shared project: ${name}`);
  const actual = inspectGitWorktree(location);
  const bindings = loadLocalBindings(root);
  const next = { ...bindings, projects: { ...bindings.projects, [name]: { location: actual.realPath } } };
  const validation = validateProjectRegistry(root, resolveEffectiveConfig(root, { manifest, bindings: next }));
  if (validation.errors.length) throw new WorkspaceError('PROJECT_BINDING_INVALID', validation.errors.join('; '), { diagnostics: validation.diagnostics });
  return { sources, profiles, name, location: actual.realPath, registeredBranch: project.branch, actualBranch: actual.branch, next, before: bindings, declaration: manifest, file: localBindingsPath(root) };
}
function applyProjectBinding(root, plan) {
  require('./project-profiles').assertSources(plan.sources);
  const { configDigest } = require('./workspace-manifest');
  if (configDigest(loadWorkspaceManifest(root)) !== configDigest(plan.declaration)) throw new WorkspaceError('PROJECT_BINDING_CONFLICT', 'Shared configuration changed while preparing the binding.');
  if (configDigest(loadLocalBindings(root)) !== configDigest(plan.before)) throw new WorkspaceError('PROJECT_BINDING_CONFLICT', 'Local bindings changed while preparing the binding.');
  // Projections remain the last installed result until install succeeds.
  saveLocalBindings(root, plan.next);
  return { action: 'bind', profiles: plan.profiles, project: plan.name, location: plan.location, branchMatches: plan.registeredBranch === plan.actualBranch };
}
module.exports = { planProjectBinding, applyProjectBinding };
