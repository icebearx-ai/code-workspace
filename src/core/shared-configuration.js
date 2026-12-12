const fs = require('node:fs');
const path = require('node:path');
const { atomicWrite, sha256 } = require('./fs');
const { manifestPath, loadWorkspaceManifest, saveWorkspaceManifest } = require('./workspace-manifest');
const { localBindingsPath, loadLocalBindings, saveLocalBindings } = require('./local-bindings');
const { WorkspaceError } = require('./errors');
function projectionContents(root, config) {
  const { configPath, projectConfigPath, renderConfig, renderProjectConfig } = require('./config');
  return new Map([
    [configPath(root), renderConfig(config)],
    [projectConfigPath(root), renderProjectConfig(config.projects)],
  ]);
}
function configurationWriteTargets(root) {
  const { configPath, resolveProjectConfigPath, statePath } = require('./config');
  const sources = require('./workspace-manifest').hasWorkspaceManifest(root) ? [require('./project-profiles').resolveProjectProfile(root).file] : [];
  return [...sources, manifestPath(root), localBindingsPath(root), configPath(root), resolveProjectConfigPath(root), statePath(root)];
}
function assertProjectionUnmodified(root, desired, options = {}) {
  const { loadState } = require('./config');
  const state = loadState(root);
  for (const [file, content] of desired) {
    if (!fs.existsSync(file)) continue;
    const actual = sha256(fs.readFileSync(file));
    const previous = state?.generatedConfig?.[path.relative(root, file).split(path.sep).join('/')];
    if (actual === sha256(content) || actual === previous) continue;
    if (options.adoptLegacy === true || options.force === true && previous) continue;
    throw new WorkspaceError('GENERATED_CONFIG_MODIFIED', `Generated configuration has unrecognized changes: ${path.relative(root, file)}`, { file, remediation: 'Edit codew.json or local.json; review the generated file before restoring it.' });
  }
}
function writeProjection(root, config, options = {}) {
  const { loadState, saveState } = require('./config');
  const contents = projectionContents(root, config);
  const hashes = {};
  for (const [file, content] of contents) {
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== content) atomicWrite(file, content);
    hashes[path.relative(root, file).split(path.sep).join('/')] = sha256(content);
  }
  if (options.record !== false) saveState(root, { ...(loadState(root) || { schemaVersion: 2 }), generatedConfig: hashes });
  return hashes;
}
function saveSharedConfiguration(root, config) {
  const { resolveEffectiveConfig } = require('./effective-config');
  const current = loadWorkspaceManifest(root);
  assertProjectionUnmodified(root, projectionContents(root, resolveEffectiveConfig(root)));
  const bindings = loadLocalBindings(root);
  const projects = config.projects.map(({ location, ...project }) => project);
  const { resolveProjectProfile, loadProfileCatalog, writeProfile } = require('./project-profiles');
  const profile = resolveProjectProfile(root, { manifest: current, bindings });
  const catalog = loadProfileCatalog(root, current, { [profile.name]: projects });
  const retained = new Set(catalog.flatMap(entry => entry.projects.map(project => project.name)));
  const nextBindings = { ...bindings, schemaVersion: 2, projects: Object.fromEntries(Object.entries(bindings.projects).filter(([name]) => retained.has(name))) };
  for (const project of config.projects) {
    const location = project.location || bindings.projects[project.name]?.location;
    if (location) Object.defineProperty(nextBindings.projects, project.name, { value: { location }, enumerable: true, writable: true, configurable: true });
  }
  if (current.schemaVersion === 2) writeProfile(profile.file, projects);
  saveWorkspaceManifest(root, { ...current, workspace: config.workspace, projects: current.schemaVersion === 1 ? projects : current.projects });
  saveLocalBindings(root, nextBindings);
  writeProjection(root, config);
}
module.exports = { projectionContents, configurationWriteTargets, assertProjectionUnmodified, writeProjection, saveSharedConfiguration };
