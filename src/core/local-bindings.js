const fs = require('node:fs');
const path = require('node:path');
const { WorkspaceError } = require('./errors');
const { readJsonDocument, writeJsonIfChanged } = require('./workspace-manifest');
const localBindingsPath = (root) => path.join(root, '.codew', 'local.json');
function validateBindings(value) {
  const fail = () => { throw new WorkspaceError('LOCAL_BINDINGS_INVALID', 'local.json must contain schemaVersion 1 or 2 and projects mapping names to absolute locations; v2 may include activeProfile.'); };
  if (!value || ![1, 2].includes(value.schemaVersion) || !value.projects || typeof value.projects !== 'object' || Array.isArray(value.projects) || Object.keys(value).some((key) => !['schemaVersion', 'projects', ...(value.schemaVersion === 2 ? ['activeProfile'] : [])].includes(key))) fail();
  if (value.activeProfile !== undefined) require('./project-profiles').validateProfileName(value.activeProfile);
  for (const [name, binding] of Object.entries(value.projects)) {
    if (['__proto__', 'constructor', 'prototype'].includes(name) || !binding || typeof binding !== 'object' || Array.isArray(binding) || Object.keys(binding).some((key) => key !== 'location') || typeof binding.location !== 'string' || !path.isAbsolute(binding.location)) fail();
  }
  return value;
}
function loadLocalBindings(root) {
  const file = localBindingsPath(root);
  return fs.existsSync(file) ? validateBindings(readJsonDocument(file, 'LOCAL_BINDINGS_INVALID')) : { schemaVersion: 1, projects: {} };
}
function saveLocalBindings(root, value) { return writeJsonIfChanged(localBindingsPath(root), validateBindings({ ...value, schemaVersion: 2 })); }
module.exports = { localBindingsPath, validateBindings, loadLocalBindings, saveLocalBindings };
