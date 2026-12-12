const fs = require('node:fs');
const path = require('node:path');
const { WorkspaceError } = require('./errors');
const { atomicWrite, sha256 } = require('./fs');
const { createFileTransaction } = require('./transaction');
const { acquireInitLock } = require('./init-lock');
const { loadInitManifest, compareVersions, minimumFromRange } = require('./init');
const { loadState, statePath, saveState } = require('./config');
const { manifestPath, loadWorkspaceManifest, assertCodewVersion, configDigest } = require('./workspace-manifest');
const { localBindingsPath, loadLocalBindings, saveLocalBindings } = require('./local-bindings');
const { resolveEffectiveConfig } = require('./effective-config');
const { projectionContents, assertProjectionUnmodified } = require('./shared-configuration');
const { expandedManifest, planAllManagedFiles } = require('./managed-plan');
const { definitionSha256 } = require('./managed-files');
const { planAgentHooks, inspectAgentHooks } = require('./agent-hooks');
const { planPermissionChanges, inspectProjectPermissions } = require('./permissions');
const { filterPermissionCapable } = require('./agent-tools');
const { validateProjects } = require('./validation');
const { workspaceGuide } = require('./language');
const { planObsoleteAssets } = require('./assets');

function fingerprint(file) { return fs.existsSync(file) ? sha256(fs.readFileSync(file)) : null; }
function assertSafeFile(root, file) {
  const relative = path.relative(root, file);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw new WorkspaceError('INSTALL_TARGET_INVALID', `Invalid install target: ${file}`);
  let current = root;
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part);
    if (fs.existsSync(current) && fs.lstatSync(current).isSymbolicLink()) throw new WorkspaceError('INSTALL_TARGET_INVALID', `Install target traverses a symbolic link: ${current}`);
  }
}
function planWorkspaceInstall(rootInput, options = {}) {
  const root = path.resolve(rootInput);
  const declaration = loadWorkspaceManifest(root);
  assertCodewVersion(declaration);
  const manifest = expandedManifest(loadInitManifest());
  if (compareVersions(process.versions.node, minimumFromRange(manifest.requirements.node)) < 0) throw new WorkspaceError('NODE_VERSION_UNSUPPORTED', `Node ${manifest.requirements.node} is required.`);
  const bindings = loadLocalBindings(root);
  const config = resolveEffectiveConfig(root, {
    manifest: declaration,
    bindings,
    ...(options.profile ? { profile: options.profile } : {}),
  });
  if (options.projectLocations) config.projects = config.projects.map(project => ({ ...project, location: project.location || options.projectLocations[project.name] || null }));
  const missing = config.projects.filter((project) => !project.location).map((project) => project.name);
  if (missing.length) throw new WorkspaceError('PROJECT_BINDING_MISSING', `Bind local directories for: ${missing.join(', ')}`, { projects: missing, remediation: 'Run codew project bind <name> <path> --yes, then codew install.' });
  const validation = options.projectLocations
    ? require('./validation').validateProjectRegistry(root, config)
    : validateProjects(root, config, { assumeBranchesMatched: options.assumeBranchesMatched === true });
  if (validation.errors.length) throw new WorkspaceError('INSTALL_PROJECT_INVALID', validation.errors.join('; '), { diagnostics: validation.diagnostics });
  const state = loadState(root) || {};
  const variables = { WORKSPACE_LANGUAGE: declaration.workspace.language, WORKSPACE_USER_GUIDE: workspaceGuide(declaration.workspace.language) };
  // Check paths before any planner reads a managed target.
  for (const entry of manifest.managedFiles) assertSafeFile(root, path.join(root, entry.target));
  const managed = planAllManagedFiles(root, manifest, declaration.tools, { ...options, variables });
  const hooks = planAgentHooks(root, declaration.tools, { previousTools: state.tools || [] });
  const permissions = planPermissionChanges({ root, tools: filterPermissionCapable(declaration.tools), grants: config.projects.map((project) => project.location) });
  const projections = projectionContents(root, config);
  assertProjectionUnmodified(root, projections, options);
  const operations = new Map();
  const put = (file, content, kind) => {
    assertSafeFile(root, file);
    operations.set(file, { file, content: content === null ? null : Buffer.from(content), kind, fingerprint: fingerprint(file) });
  };
  for (const plan of managed.plans) {
    if (plan.action === 'write') put(plan.target, plan.content, 'managed');
    if (plan.action === 'remove') put(plan.target, null, 'managed');
  }
  const obsolete = planObsoleteAssets(root, declaration.tools, { force: options.force });
  for (const plan of obsolete) if (plan.action === "remove") put(path.join(root, plan.target), null, "obsolete");
  for (const operation of hooks.operations) if (operation.action !== 'skip') put(operation.file, operation.content, 'hook');
  for (const permission of permissions.plans) {
    if (permission.action !== 'write') continue;
    const existing = operations.get(permission.target);
    if (existing?.kind === 'hook' && permission.tool === 'claude') {
      const content = JSON.parse((existing.content || Buffer.from('{}')).toString());
      content.permissions = JSON.parse(permission.desiredContent).permissions;
      put(permission.target, `${JSON.stringify(content, null, 2)}\n`, 'hook-permission');
    } else put(permission.target, permission.desiredContent, 'permission');
  }
  for (const [file, content] of projections) put(file, content, 'projection');
  for (const [file, operation] of operations) {
    if ((operation.content === null && operation.fingerprint === null) || (operation.content !== null && sha256(operation.content) === operation.fingerprint)) operations.delete(file);
  }
  const generatedConfig = Object.fromEntries([...projections].map(([file, content]) => [path.relative(root, file).split(path.sep).join('/'), sha256(content)]));
  const nextManaged = { ...(state.managedFiles || {}) };
  for (const plan of obsolete) delete nextManaged[plan.target];
  for (const plan of managed.plans) {
    if (['remove', 'forget'].includes(plan.action)) delete nextManaged[plan.entry.target];
    else nextManaged[plan.entry.target] = { artifactId: plan.entry.id, definitionSha256: definitionSha256(plan.entry), installedSha256: plan.desiredSha256 };
  }
  const nextState = {
    ...state, schemaVersion: 2, status: 'healthy', tools: declaration.tools,
    appliedReleaseVersion: manifest.releaseVersion,
    appliedManifestSha256: sha256(fs.readFileSync(require('./managed-files').MANIFEST_FILE)),
    ...require('./project-profiles').installationDigests(root, {
      manifest: declaration,
      bindings,
      ...(options.profile ? { profile: options.profile } : {}),
    }),
    managedFiles: nextManaged, generatedConfig,
    agentHooks: { tools: hooks.tools, configs: hooks.tools.map((tool) => {
      const adapter = require('./command-adapters').ADAPTERS.get(tool);
      return { toolId: tool, target: adapter.hook.configPath.split(path.sep).join('/'), event: adapter.hook.event };
    }) },
  };
  delete nextState.workspaceLanguage;
  const inputs = new Map([...require('./project-profiles').sourceInputs(root), statePath(root), ...manifest.managedFiles.map((entry) => path.join(root, entry.target)), ...hooks.targets, ...permissions.targets, ...projections.keys(), ...operations.keys()].map((file) => [file, fingerprint(file)]));
  const desiredLocations = new Set(config.projects.map((project) => project.location));
  const diagnostics = [...validation.diagnostics, ...config.projects.flatMap(project => require('./project-repositories').repositoryDiagnostics(options.projectLocations ? { ...project, location: null } : project)), ...(!options.projectLocations ? config.projects.flatMap(require('./project-acquisition').preparationDiagnostics) : []), ...require("./generated-ignore").trackedGeneratedDiagnostics(root), ...require("./generated-ignore").sharedSourceIgnoreDiagnostics(root)];
  for (const inspection of inspectProjectPermissions({ root, tools: filterPermissionCapable(declaration.tools), projects: config.projects })) {
    const extra = inspection.directories.filter((directory) => !desiredLocations.has(directory));
    if (extra.length) diagnostics.push({ severity: 'warning', code: 'WORKSPACE_PERMISSION_EXTRA', message: `Review additional ${inspection.tool} authorizations; install does not revoke them.`, directories: extra });
  }
  return { preview: !!options.projectLocations, root, declaration, manifest, config, bindings, managed, hooks, obsolete, operations: [...operations.values()], inputs, nextState, diagnostics };
}
function assertInputsCurrent(plan) {
  for (const [file, expected] of plan.inputs) if (fingerprint(file) !== expected) throw new WorkspaceError('INSTALL_PLAN_STALE', `File changed after installation planning: ${file}`, { file });
}
function summarizePlan(plan) {
  return {
    root: plan.root,
    profile: plan.nextState.appliedProfile,
    workspace: plan.declaration.workspace,
    language: plan.declaration.workspace.language,
    tools: plan.declaration.tools,
    managedFiles: plan.managed.plans.map((entry) => ({ target: entry.entry.target, action: entry.action })),
    agentHooks: {
      state: plan.nextState.agentHooks,
      files: plan.hooks.operations.map((entry) => ({ target: entry.target, action: entry.action })),
    },
    obsoleteFiles: plan.obsolete,
    forcedUnknown: plan.managed.plans.filter((entry) => entry.reason === 'unknown').map((entry) => entry.entry.target),
    files: plan.operations.map((entry) => ({
      target: path.relative(plan.root, entry.file),
      action: entry.content === null ? 'remove' : 'write',
      kind: entry.kind,
    })),
    diagnostics: plan.diagnostics,
  };
}

function applyWorkspaceInstall(plan, options = {}) {
  if (plan.preview) throw new WorkspaceError('INSTALL_PREVIEW_ONLY', 'A prospective plan cannot be applied. Replan after acquiring projects.');
  options.injectFailure?.('before-apply', plan);
  assertInputsCurrent(plan);
  const transaction = createFileTransaction([...plan.operations.map((entry) => entry.file), statePath(plan.root)]);
  try {
    options.onProgress?.({ stage: 'applying', total: plan.operations.length });
    for (const operation of plan.operations) {
      if (operation.content === null) fs.unlinkSync(operation.file);
      else atomicWrite(operation.file, operation.content);
      options.injectFailure?.(`after-${operation.kind}`, operation);
    }
    options.onProgress?.({ stage: 'verifying' });
    // Shared sources are never part of the transaction: don't roll back concurrent edits.
    for (const file of require('./project-profiles').sourceInputs(plan.root)) if (fingerprint(file) !== plan.inputs.get(file)) throw new WorkspaceError('INSTALL_PLAN_STALE', `Configuration changed during install: ${file}`);
    for (const operation of plan.operations) if (fingerprint(operation.file) !== (operation.content === null ? null : sha256(operation.content))) throw new WorkspaceError('INSTALL_VERIFY_FAILED', `Could not verify ${operation.file}`);
    const hooks = inspectAgentHooks(plan.root, plan.declaration.tools);
    const permissions = inspectProjectPermissions({ root: plan.root, tools: filterPermissionCapable(plan.declaration.tools), projects: plan.config.projects });
    if (!hooks.ok || permissions.some((entry) => entry.missing.length)) throw new WorkspaceError('INSTALL_VERIFY_FAILED', 'Agent integration verification failed.');
    const inspected = require('./managed-files').inspectManagedFiles(plan.root, plan.manifest, plan.declaration.tools, {
      WORKSPACE_LANGUAGE: plan.declaration.workspace.language,
      WORKSPACE_USER_GUIDE: workspaceGuide(plan.declaration.workspace.language),
    });
    if (inspected.current.length !== inspected.files.length) throw new WorkspaceError('INSTALL_VERIFY_FAILED', 'Managed file verification failed.');
    options.injectFailure?.('before-state', plan);
    options.onProgress?.({ stage: 'saving' });
    saveState(plan.root, plan.nextState);
    options.injectFailure?.('after-state', plan);
    transaction.commit();
    return { ...summarizePlan(plan), action: plan.operations.length ? 'install' : 'skip', installationApplied: true };
  } catch (error) {
    options.onProgress?.({ stage: 'rollback' });
    transaction.rollback(error);
    throw error;
  }
}
async function installWorkspace(root, options = {}) {
  options.onProgress?.({ stage: 'locking' });
  const release = options.lockHeld ? null : await acquireInitLock(root);
  const retained = [];
  try {
    options.onProgress?.({ stage: 'planning' });
    const { planProjectAcquisition, acquireProject } = require('./project-acquisition');
    const { captureSources, assertSources } = require('./project-profiles');
    assertCodewVersion(loadWorkspaceManifest(root));
    let expected = captureSources(root);
    const acquisition = planProjectAcquisition(root, resolveEffectiveConfig(root, {
      ...(options.profile ? { profile: options.profile } : {}),
    }), options);
    const pending = acquisition.plans.filter(entry => entry.action !== 'reuse');
    const projects = acquisition.plans.map(entry => ({ name: entry.project.name, action: entry.action, target: entry.target, ...(entry.remoteVerified === false ? { remoteVerified: false } : {}) }));
    const preview = planWorkspaceInstall(root, { ...options, ...(pending.length ? { projectLocations: Object.fromEntries(acquisition.plans.map(entry => [entry.project.name, entry.target])) } : {}) });
    assertSources(expected);
    if (options.dryRun) return { ...summarizePlan(preview), projects, action: 'plan', installationApplied: false };
    const reused = acquisition.plans.length - pending.length;
    let completed = reused;
    const reportProjects = (entry) => options.onProgress?.({ stage: 'projects', completed, total: acquisition.plans.length, reused, ...(entry ? { project: entry.project.name, action: entry.action } : {}) });
    reportProjects();
    for (const entry of pending) {
      reportProjects(entry);
      const project = await acquireProject(root, entry, { ...options, assertCurrent: () => assertSources(expected) });
      retained.push({ kind: 'project-acquisition', project: project.name, target: project.location, verified: true });
      assertSources(expected);
      const bindings = loadLocalBindings(root);
      saveLocalBindings(root, { ...bindings, projects: { ...bindings.projects, [project.name]: { location: project.location } } });
      assertSources(Object.fromEntries(Object.entries(expected).filter(([file]) => file !== localBindingsPath(root))));
      expected = { ...expected, [localBindingsPath(root)]: fingerprint(localBindingsPath(root)) };
      options.injectFailure?.('after-binding', project);
      completed++;
      reportProjects();
    }
    assertSources(expected);
    if (pending.length) options.onProgress?.({ stage: 'replanning' });
    const plan = pending.length ? planWorkspaceInstall(root, options) : preview;
    return { ...applyWorkspaceInstall(plan, options), projects };
  } catch (error) {
    error.details = { ...error.details, installationApplied: false };
    throw require('./transaction').attachRetainedEffects(error, retained);
  } finally { if (release) await release(); }
}

module.exports = { planWorkspaceInstall, applyWorkspaceInstall, installWorkspace, summarizePlan };
