const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { WorkspaceError } = require('./errors');
const { createFileTransaction } = require('./transaction');
const { configPath, projectConfigPath, resolveProjectConfigPath, loadConfig, loadState, saveState, statePath } = require('./config');
const { manifestPath, hasWorkspaceManifest, loadWorkspaceManifest, saveWorkspaceManifest, validateManifest, writeJsonIfChanged, configDigest } = require('./workspace-manifest');
const { localBindingsPath, loadLocalBindings, saveLocalBindings } = require('./local-bindings');
const { DEFAULT_WORKSPACE_LANGUAGE, resolveWorkspaceLanguage } = require('./language');
const { normalizeTools } = require('./agent-tools');
const { ensureGeneratedIgnore } = require('./generated-ignore');
const { sha256 } = require('./fs');
const { installWorkspace } = require('./installer');

function prepareSharedConfiguration(root, options = {}) {
  const shared = hasWorkspaceManifest(root);
  const legacy = !shared && fs.existsSync(configPath(root));
  const state = loadState(root);
  const language = options.language || (shared ? loadWorkspaceManifest(root).workspace.language : resolveWorkspaceLanguage(root, { allowLegacy: true, defaultLanguage: DEFAULT_WORKSPACE_LANGUAGE }));
  const existing = shared ? loadWorkspaceManifest(root) : null;
  const oldConfig = legacy ? loadConfig(root, { defaultLanguage: language }) : null;
  const workspace = existing?.workspace || oldConfig?.workspace || { name: 'code-workspace', uuid: options.workspaceUuid || randomUUID(), language };
  const profileName = require('./project-profiles').validateProfileName(options.profile || 'default');
  if (existing?.schemaVersion === 2 && options.profile) throw new WorkspaceError('PROJECT_PROFILE_OPTION_INVALID', 'Use codew profile use to select an existing profile.');
  const profileRef = `codew-projects/${profileName}.yaml`;
  const profileProjects = existing?.schemaVersion === 1 ? existing.projects : (oldConfig?.projects || []).map(({ location, ...project }) => project);
  const profileTarget = existing?.schemaVersion === 2 ? null : require('./project-profiles').profileFile(root, profileRef);
  if (profileTarget && fs.existsSync(profileTarget)) throw new WorkspaceError('PROJECT_PROFILE_CONFLICT', `Profile file already exists: ${profileTarget}`);
  const manifest = validateManifest({
    schemaVersion: 2,
    codewVersion: options.codewVersion || existing?.codewVersion || require('../../package.json').version,
    workspace: { ...workspace, name: options.workspaceName || workspace.name, language },
    tools: normalizeTools(options.tools ?? existing?.tools ?? state?.tools ?? ['claude', 'codex']),
    projects: existing?.schemaVersion === 2 ? existing.projects : { defaultProfile: profileName, profiles: { [profileName]: { ref: profileRef } } },
  });
  const bindings = shared ? loadLocalBindings(root) : { schemaVersion: 1, projects: Object.fromEntries((oldConfig?.projects || []).map((project) => [project.name, { location: project.location }])) };
  if (existing?.schemaVersion === 1 && bindings.activeProfile === 'default') bindings.activeProfile = profileName;
  const backup = legacy || existing?.schemaVersion === 1 ? Object.fromEntries([...new Set([manifestPath(root), localBindingsPath(root), configPath(root), ...(legacy ? [resolveProjectConfigPath(root)] : []), projectConfigPath(root), statePath(root)])].filter((file) => fs.existsSync(file)).map((file) => [path.relative(root, file), fs.readFileSync(file, 'utf8')])) : null;
  // Unknown root fields cannot be silently lost when changing the configuration source.
  if (oldConfig) {
    const unknown = Object.keys(oldConfig).filter((key) => !['schemaVersion', 'workspace', 'projects'].includes(key));
    if (unknown.length) throw new WorkspaceError('WORKSPACE_MIGRATION_UNSUPPORTED_FIELDS', `Review legacy configuration fields before migration: ${unknown.join(', ')}`, { fields: unknown });
  }
  return { manifest, bindings, backup, legacy, shared, profileTarget, profileProjects };
}
async function initializeSharedWorkspace(root, options = {}) {
  if (!options.lockHeld) {
    const release = await require('./init-lock').acquireInitLock(root);
    try { return await initializeSharedWorkspace(root, { ...options, lockHeld: true }); }
    finally { await release(); }
  }
  fs.mkdirSync(root, { recursive: true });
  const prepared = prepareSharedConfiguration(root, options);
  const backupFile = prepared.backup ? path.join(root, '.codew', 'backups', `legacy-${configDigest(prepared.backup)}.json`) : null;
  const targets = [...(prepared.profileTarget ? [prepared.profileTarget] : []), manifestPath(root), localBindingsPath(root), statePath(root), path.join(root, '.gitignore'), ...(backupFile ? [backupFile] : [])];
  const transaction = createFileTransaction(targets);
  try {
    if (backupFile) writeJsonIfChanged(backupFile, prepared.backup);
    if (prepared.profileTarget) require('./project-profiles').writeProfile(prepared.profileTarget, prepared.profileProjects);
    require('./project-profiles').loadProfileCatalog(root, prepared.manifest);
    saveWorkspaceManifest(root, prepared.manifest);
    saveLocalBindings(root, prepared.bindings);
    if (prepared.legacy) {
      const generatedConfig = Object.fromEntries(Object.entries(prepared.backup).filter(([file]) => file.endsWith('.yaml') || file.endsWith('.yml')).map(([file, content]) => [file.split(path.sep).join('/'), sha256(content)]));
      saveState(root, { ...(loadState(root) || { schemaVersion: 2 }), generatedConfig });
    }
    const gitignore = ensureGeneratedIgnore(root);
    options.injectFailure?.("after-shared-configuration", prepared);
    transaction.commit();
    try {
      const installed = await installWorkspace(root, { ...options, lockHeld: options.lockHeld === true });
      return { ...installed, configurationSaved: true, migration: prepared.backup ? { action: 'migrate', backup: path.relative(root, backupFile) } : null, gitignore };
    } catch (error) {
      error.message = `${error.message} Configuration saved to codew.json; local installation is incomplete.`;
      error.details = { ...(error.details || {}), configurationSaved: true, installationApplied: false, remediation: `${error.details?.remediation || 'Resolve the reported issue.'} Then run codew install.` };
      throw error;
    }
  } catch (error) { transaction.rollback(error); throw error; }
}
module.exports = { prepareSharedConfiguration, initializeSharedWorkspace };
