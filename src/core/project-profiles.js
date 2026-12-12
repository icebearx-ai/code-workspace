const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const { WorkspaceError } = require('./errors');
const { atomicWrite, sha256 } = require('./fs');
const { loadWorkspaceManifest, manifestPath, configDigest, validateProjectDeclarations } = require('./workspace-manifest');
const { loadLocalBindings, localBindingsPath, saveLocalBindings } = require('./local-bindings');
const { repositoryIdentity } = require('./project-repositories');

function validateProfileName(name) {
  if (typeof name !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(name) || ['constructor', 'prototype', '__proto__'].includes(name)) throw new WorkspaceError('PROJECT_PROFILE_INVALID', 'Profile names must contain 1-64 letters, digits, underscores or hyphens.');
  return name;
}
function profileFile(root, ref) {
  if (typeof ref !== 'string' || !/^codew-projects\/[a-zA-Z0-9][a-zA-Z0-9_.-]*\.ya?ml$/.test(ref) || /\.{2}/.test(ref)) throw new WorkspaceError('PROJECT_PROFILE_REFERENCE_INVALID', 'Profile references must name a YAML file inside codew-projects/.');
  if (root === null) return ref;
  let current = root;
  for (const part of ref.split('/')) {
    current = path.join(current, part);
    try { if (fs.lstatSync(current).isSymbolicLink()) throw new WorkspaceError('PROJECT_PROFILE_REFERENCE_INVALID', `Profile reference traverses a symlink: ${current}`); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return current;
}
function readProfile(file) {
  try {
    if (!fs.lstatSync(file).isFile()) throw new Error('Expected a regular file');
    const value = yaml.load(fs.readFileSync(file, 'utf8'));
    if (!value || value.schemaVersion !== 1 || Object.keys(value).some(key => !['schemaVersion', 'projects'].includes(key))) throw new Error('Expected schemaVersion: 1 and projects');
    validateProjectDeclarations(value.projects);
    return value.projects;
  } catch (error) { throw new WorkspaceError('PROJECT_PROFILE_INVALID', `Cannot read ${file}: ${error.message}`, { file }); }
}
function writeProfile(file, projects) {
  validateProjectDeclarations(projects);
  const content = yaml.dump({ schemaVersion: 1, projects }, { lineWidth: -1, noRefs: true });
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== content) atomicWrite(file, content);
}
function loadProfileCatalog(root, manifest = loadWorkspaceManifest(root), replacements = {}) {
  const catalog = manifest.schemaVersion === 1
    ? [{ name: 'default', file: manifestPath(root), projects: replacements.default || manifest.projects }]
    : Object.entries(manifest.projects.profiles).map(([name, value]) => {
      const file = profileFile(root, value.ref);
      return { name, file, projects: replacements[name] || readProfile(file) };
    });
  const sources = new Map();
  for (const profile of catalog) {
    validateProjectDeclarations(profile.projects);
    for (const project of profile.projects) {
      if (!project.repository) continue;
      const identity = repositoryIdentity(project.repository), previous = sources.get(project.name);
      if (previous && previous.identity !== identity) throw new WorkspaceError('PROJECT_PROFILE_REPOSITORY_CONFLICT', `Project ${project.name} has different repositories in ${previous.profile} and ${profile.name}.`, { project: project.name, profiles: [previous.profile, profile.name], file: profile.file });
      sources.set(project.name, { identity, profile: profile.name });
    }
  }
  return catalog;
}
function resolveProjectProfile(root, options = {}) {
  const manifest = options.manifest || loadWorkspaceManifest(root);
  const bindings = options.bindings || loadLocalBindings(root);
  const name = options.profile || bindings.activeProfile || (manifest.schemaVersion === 1 ? 'default' : manifest.projects.defaultProfile);
  const catalog = loadProfileCatalog(root, manifest, options.replacements);
  const profile = catalog.find(entry => entry.name === name);
  if (!profile) throw new WorkspaceError('PROJECT_PROFILE_NOT_FOUND', `Unknown selected profile: ${name}. Run codew profile list, then codew profile use <name> --yes.`, { profile: name });
  return { ...profile, catalog, manifest, bindings };
}
function selectProfile(root, name, options = {}) {
  validateProfileName(name);
  const manifest = options.manifest || loadWorkspaceManifest(root);
  const bindings = options.bindings || loadLocalBindings(root);
  const catalog = loadProfileCatalog(root, manifest);
  if (!catalog.some(entry => entry.name === name)) {
    throw new WorkspaceError('PROJECT_PROFILE_NOT_FOUND', `Unknown profile: ${name}`);
  }
  if (options.expectedSources) assertSources(options.expectedSources);
  saveLocalBindings(root, { ...bindings, activeProfile: name });
  return name;
}
function sourceInputs(root) {
  const manifest = loadWorkspaceManifest(root);
  return [...new Set([manifestPath(root), localBindingsPath(root), ...loadProfileCatalog(root, manifest).map(entry => entry.file)])];
}
function captureSources(root) {
  return Object.fromEntries(sourceInputs(root).map(file => [file, fs.existsSync(file) ? sha256(fs.readFileSync(file)) : null]));
}
function assertSources(expected) {
  for (const [file, digest] of Object.entries(expected)) if ((fs.existsSync(file) ? sha256(fs.readFileSync(file)) : null) !== digest) throw new WorkspaceError('PROJECT_CONFIGURATION_CONFLICT', `Configuration changed while preparing the operation: ${file}`, { file });
}
function installationDigests(root, options = {}) {
  const profile = resolveProjectProfile(root, options);
  if (profile.manifest.schemaVersion === 1) return { appliedProfile: 'default', appliedConfigSha256: configDigest(profile.manifest), appliedLocalSha256: configDigest(profile.bindings) };
  return {
    appliedProfile: profile.name,
    appliedConfigSha256: configDigest({ manifest: profile.manifest, profile: profile.name, projects: profile.projects }),
    appliedLocalSha256: configDigest({ profile: profile.name, projects: Object.fromEntries(profile.projects.map(project => [project.name, profile.bindings.projects[project.name] || null])) }),
  };
}
function profileSummaries(root) {
  const manifest = loadWorkspaceManifest(root), bindings = loadLocalBindings(root);
  return loadProfileCatalog(root, manifest).map(profile => ({
    name: profile.name, file: profile.file,
    projects: profile.projects.map(project => ({ name: project.name, repositoryConfigured: !!project.repository, bound: !!bindings.projects[project.name], recovery: bindings.projects[project.name] ? 'bound' : project.repository ? 'install' : 'bind-required' })),
  }));
}
module.exports = { profileSummaries, validateProfileName, profileFile, readProfile, writeProfile, loadProfileCatalog, resolveProjectProfile, selectProfile, sourceInputs, captureSources, assertSources, installationDigests };
