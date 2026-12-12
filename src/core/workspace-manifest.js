const fs = require('node:fs');
const path = require('node:path');
const { WorkspaceError } = require('./errors');
const { atomicWrite, sha256 } = require('./fs');
const { normalizeTools } = require('./agent-tools');
const { LANGUAGE_CODES } = require('../i18n');

const MANIFEST_NAME = 'codew.json';
const manifestPath = (root) => path.join(root, MANIFEST_NAME);
const hasWorkspaceManifest = (root) => fs.existsSync(manifestPath(root));
function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]));
}
const configDigest = (value) => sha256(JSON.stringify(canonicalize(value)));
function writeJsonIfChanged(file, value) {
  const content = `${JSON.stringify(value, null, 2)}\n`;
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === content) return false;
  atomicWrite(file, content);
  return true;
}
function readJsonDocument(file, code) {
  try {
    if (!fs.lstatSync(file).isFile()) throw new Error('Expected a regular file');
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new WorkspaceError(code, `Cannot read ${file}: ${error.message}`, { file });
  }
}
function object(value) { return value !== null && typeof value === 'object' && !Array.isArray(value); }
function validateManifest(value) {
  const fail = (message) => { throw new WorkspaceError('WORKSPACE_MANIFEST_INVALID', message); };
  const fields = (item, allowed, label) => {
    if (!object(item)) fail(`${label} must be an object`);
    const unknown = Object.keys(item).filter((key) => !allowed.includes(key));
    if (unknown.length) fail(`Unknown ${label} fields: ${unknown.join(', ')}`);
  };
  fields(value, ['schemaVersion', 'codewVersion', 'workspace', 'tools', 'projects'], 'codew.json');
  if (![1, 2].includes(value.schemaVersion)) fail('codew.json schemaVersion must be 1 or 2');
  if (typeof value.codewVersion !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(value.codewVersion)) fail('codewVersion must be an exact release version');
  fields(value.workspace, ['name', 'uuid', 'language'], 'workspace');
  const { name, uuid, language } = value.workspace;
  if (typeof name !== 'string' || !name.trim() || [...name].length > 64 || /[\u0000-\u001f\u007f]/.test(name)) fail('workspace.name must contain 1-64 printable characters');
  if (typeof uuid !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(uuid)) fail('workspace.uuid must be a UUID');
  if (!LANGUAGE_CODES.includes(language)) fail('workspace.language is unsupported');
  if (!Array.isArray(value.tools) || value.tools.some((tool) => typeof tool !== 'string') || new Set(value.tools).size !== value.tools.length) fail('tools must be an array of unique supported tools');
  normalizeTools(value.tools);
  if (value.schemaVersion === 1) validateProjectDeclarations(value.projects);
  else {
    fields(value.projects, ['defaultProfile', 'profiles'], 'projects');
    if (!object(value.projects.profiles) || !Object.keys(value.projects.profiles).length) fail('projects.profiles must be nonempty');
    const refs = new Set();
    for (const [name, entry] of Object.entries(value.projects.profiles)) {
      require('./project-profiles').validateProfileName(name);
      fields(entry, ['ref'], 'profile');
      require('./project-profiles').profileFile(null, entry.ref);
      const key = entry.ref.toLowerCase();
      if (refs.has(key)) fail('Profiles must reference distinct files');
      refs.add(key);
    }
    if (!Object.hasOwn(value.projects.profiles, value.projects.defaultProfile)) fail('defaultProfile must name a declared profile');
  }
  return value;
}
function validateProjectDeclarations(projects) {
  const fail = (message) => { throw new WorkspaceError('WORKSPACE_MANIFEST_INVALID', message); };
  const fields = (item, allowed, label) => {
    if (!object(item) || Object.keys(item).some(key => !allowed.includes(key))) fail(`Invalid ${label} fields`);
  };
  if (!Array.isArray(projects)) fail('projects must be an array');
  const names = new Set();
  for (const project of projects) {
    fields(project, ['name', 'repository', 'branch', 'type', 'context', 'allowUpdateLatest'], 'project');
    for (const key of ['name', 'branch', 'type', 'context']) if (typeof project[key] !== 'string' || !project[key].trim()) fail(`project.${key} must be non-empty`);
    if (['__proto__', 'constructor', 'prototype'].includes(project.name) || /[\u0000-\u001f\u007f]/.test(project.name)) fail('Invalid project name');
    if (names.has(project.name)) fail(`Duplicate project: ${project.name}`);
    names.add(project.name);
    if (project.repository !== undefined) require('./project-repositories').validateRepository(project.repository);
    if (project.allowUpdateLatest !== undefined && typeof project.allowUpdateLatest !== 'boolean') fail('allowUpdateLatest must be boolean');
  }
  return projects;
}

function loadWorkspaceManifest(root) {
  if (!hasWorkspaceManifest(root)) throw new WorkspaceError('WORKSPACE_MANIFEST_MISSING', 'Missing codew.json. Run codew init to create or migrate the workspace.', { file: manifestPath(root) });
  return validateManifest(readJsonDocument(manifestPath(root), 'WORKSPACE_MANIFEST_INVALID'));
}
function saveWorkspaceManifest(root, value) { return writeJsonIfChanged(manifestPath(root), validateManifest(value)); }
function assertCodewVersion(manifest) {
  const actual = require('../../package.json').version;
  if (manifest.codewVersion !== actual) throw new WorkspaceError('CODEW_VERSION_MISMATCH', `Workspace requires codew ${manifest.codewVersion}; running ${actual}.`, { expected: manifest.codewVersion, actual, remediation: `Install @icebearx-ai/code-workspace@${manifest.codewVersion}, then run codew install.` });
}
module.exports = { MANIFEST_NAME, manifestPath, hasWorkspaceManifest, canonicalize, validateProjectDeclarations, configDigest, writeJsonIfChanged, readJsonDocument, validateManifest, loadWorkspaceManifest, saveWorkspaceManifest, assertCodewVersion };
