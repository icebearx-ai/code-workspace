const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { spawn, spawnSync } = require('node:child_process');
const { WorkspaceError } = require('./errors');
const { sha256 } = require('./fs');
const { writeJsonIfChanged, loadWorkspaceManifest } = require('./workspace-manifest');
const { inspectGitWorktree } = require('./project');
const { validateProjectRegistry, validateProjectSelection } = require('./validation');
const { validateRepository } = require('./project-repositories');
const { acquireInitLock } = require('./init-lock');
const { attachRetainedEffects } = require('./transaction');

function exists(file) { try { fs.lstatSync(file); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } }
function safeDirectoryChain(file) {
  let current = path.parse(file).root;
  for (const part of path.relative(current, file).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    if (!exists(current)) continue;
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new WorkspaceError('PROJECT_ACQUISITION_PATH_INVALID', `Expected a real directory: ${current}`);
  }
}
function cloneTarget(root, name) {
  if (typeof name !== 'string' || name.length > 100 || !/^[\p{L}\p{N}_-][\p{L}\p{N}_.-]*$/u.test(name) || /[. ]$/.test(name) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)) throw new WorkspaceError('PROJECT_CLONE_NAME_INVALID', `Project ${name} needs a portable directory name or an explicit binding.`);
  const real = fs.realpathSync(root);
  if (path.dirname(real) === real) throw new WorkspaceError('PROJECT_ACQUISITION_PATH_INVALID', 'Cannot derive a sibling directory for a filesystem root.');
  const target = path.join(path.dirname(real), `${path.basename(real)}-projects`, name);
  safeDirectoryChain(target);
  return target;
}
function receiptFile(root, target) { return path.join(root, '.codew', 'acquisitions', `${sha256(target)}.json`); }
function readReceipt(root, project, target) {
  const file = receiptFile(root, target);
  if (!exists(file)) return null;
  try {
    if (!fs.lstatSync(file).isFile()) return null;
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (value.workspace !== fs.realpathSync(root) || value.uuid !== loadWorkspaceManifest(root).workspace.uuid || value.target !== target || value.repository !== project.repository || value.branch !== project.branch || value.name !== project.name || typeof value.token !== 'string' || !/^[0-9a-f-]{36}$/.test(value.token)) return null;
    if (value.staging !== path.join(path.dirname(target), `.codew-clone-${value.token}`)) return null;
    return value;
  } catch { return null; }
}
function ownsDirectory(file, identity) {
  if (!identity || !exists(file)) return false;
  const stat = fs.lstatSync(file);
  return stat.isDirectory() && !stat.isSymbolicLink() && stat.dev === identity.dev && stat.ino === identity.ino;
}
function directoryIdentity(file) { const { dev, ino } = fs.statSync(file); return { dev, ino }; }
function planProjectAcquisition(root, config, options = {}) {
  const registry = validateProjectRegistry(root, config);
  const bound = config.projects.filter(project => project.location);
  const validation = bound.length ? validateProjectSelection(root, config, bound.map(project => project.name), options) : { errors: [], diagnostics: [] };
  const diagnostics = [...registry.diagnostics, ...validation.diagnostics];
  const plans = [], targets = new Map();
  for (const project of config.projects) {
    if (project.location) { plans.push({ project, action: 'reuse', target: project.location }); continue; }
    try {
      if (!project.repository) throw new WorkspaceError('PROJECT_BINDING_MISSING', `Bind local directories for: ${project.name}`, { remediation: 'Run codew project bind <name> <path> --yes, then codew install.' });
      validateRepository(project.repository);
      const target = cloneTarget(root, project.name), key = target.toLocaleLowerCase('en-US');
      if (targets.has(key)) throw new WorkspaceError('PROJECT_CLONE_TARGET_CONFLICT', `Clone targets collide: ${project.name} and ${targets.get(key)}`);
      targets.set(key, project.name);
      const parent = path.dirname(target);
      if (exists(parent) && fs.readdirSync(parent).some(name => name.toLocaleLowerCase('en-US') === path.basename(target).toLocaleLowerCase('en-US') && name !== path.basename(target))) throw new WorkspaceError('PROJECT_CLONE_TARGET_CONFLICT', `Case-insensitive target collision: ${target}`);
      const receipt = readReceipt(root, project, target);
      if (exists(target) && !ownsDirectory(target, receipt?.finalIdentity)) throw new WorkspaceError('PROJECT_CLONE_TARGET_EXISTS', `Clone target already exists: ${target}`, { remediation: `Bind ${project.name} explicitly or move the conflicting directory.` });
      plans.push({ project, target, action: receipt ? 'recover' : 'clone', requiresNetwork: !receipt || receipt.stage === 'cloning', remoteVerified: false });
    } catch (error) { diagnostics.push({ severity: 'error', code: error.code, message: error.message, project: project.name, ...error.details }); }
  }
  const errors = diagnostics.filter(entry => entry.severity === 'error');
  if (errors.length && !options.collectErrors) throw new WorkspaceError(errors[0].code, errors.map(entry => entry.message).join('; '), { diagnostics, projects: errors.map(entry => entry.project).filter(Boolean), remediation: errors[0].remediation });
  if (!errors.length) {
    const desired = { ...config, projects: plans.map(entry => ({ ...entry.project, location: entry.target })) };
    const prospective = validateProjectRegistry(root, desired);
    if (prospective.errors.length && !options.collectErrors) throw new WorkspaceError('PROJECT_CLONE_TARGET_CONFLICT', prospective.errors.join('; '), { diagnostics: prospective.diagnostics });
    diagnostics.push(...prospective.diagnostics);
  }
  return { root, config, plans, diagnostics, errors: diagnostics.filter(entry => entry.severity === 'error') };
}
function cloneRepository(repository, branch, destination, options = {}) {
  return new Promise((resolve, reject) => {
    const sshConfig = spawnSync('git', ['config', '--get', 'core.sshCommand'], { encoding: 'utf8', timeout: 5000 });
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '/usr/bin/false', SSH_ASKPASS: '/usr/bin/false', GCM_INTERACTIVE: 'never', GIT_SSH_COMMAND: `${process.env.GIT_SSH_COMMAND || sshConfig.stdout?.trim() || 'ssh'} -oBatchMode=yes -oStrictHostKeyChecking=yes` };
    const child = spawn('git', ['clone', '--no-recurse-submodules', '--branch', branch, '--', repository, destination], { env, stdio: ['ignore', 'ignore', 'pipe'] });
    // Drain stderr without exposing credential-bearing Git diagnostics.
    child.stderr?.resume();
    let reason = null, killTimer;
    const cancel = (code) => { reason = code; child.kill('SIGTERM'); killTimer ||= setTimeout(() => child.kill('SIGKILL'), 2000); };
    const timeout = setTimeout(() => cancel('PROJECT_CLONE_TIMEOUT'), options.timeout || 120000);
    const abort = () => cancel('PROJECT_CLONE_CANCELLED');
    options.signal?.addEventListener('abort', abort, { once: true });
    process.once('SIGINT', abort); process.once('SIGTERM', abort);
    if (options.signal?.aborted) abort();
    let failure;
    child.on('error', error => { failure = error.code; });
    child.on('close', code => {
      clearTimeout(timeout); clearTimeout(killTimer); options.signal?.removeEventListener('abort', abort);
      process.removeListener('SIGINT', abort); process.removeListener('SIGTERM', abort);
      if (failure || reason || code !== 0) reject(new WorkspaceError(reason || 'PROJECT_CLONE_FAILED', 'Could not clone the declared branch. Check the repository, branch, and non-interactive Git credentials.', { exitCode: code, cause: failure }));
      else resolve();
    });
  });
}
function verifyClone(directory, project) {
  const actual = inspectGitWorktree(directory);
  if (actual.branch !== project.branch) throw new WorkspaceError('PROJECT_BRANCH_MISMATCH', `Expected ${project.branch}; found ${actual.branch}.`);
  const result = spawnSync('git', ['-C', directory, 'config', '--get', 'remote.origin.url'], { encoding: 'utf8', timeout: 5000 });
  if (result.status !== 0 || result.stdout.trim() !== project.repository) throw new WorkspaceError('PROJECT_CLONE_SOURCE_MISMATCH', 'Recovered repository source does not match its acquisition record.');
}
async function acquireProject(root, entry, options = {}) {
  root = fs.realpathSync(root);
  const { project, target } = entry;
  const release = await acquireInitLock(target);
  let receipt;
  try {
    options.assertCurrent?.();
    safeDirectoryChain(target);
    safeDirectoryChain(path.dirname(receiptFile(root, target)));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    receipt = readReceipt(root, project, target);
    if (!receipt) {
      if (exists(target)) throw new WorkspaceError('PROJECT_CLONE_TARGET_EXISTS', `Clone target already exists: ${target}`);
      const token = randomUUID();
      receipt = { workspace: fs.realpathSync(root), uuid: loadWorkspaceManifest(root).workspace.uuid, name: project.name, repository: project.repository, branch: project.branch, target, token, staging: path.join(path.dirname(target), `.codew-clone-${token}`), stage: 'cloning' };
    }
    const record = () => writeJsonIfChanged(receiptFile(root, target), receipt);
    if (exists(target) && !ownsDirectory(target, receipt.finalIdentity)) throw new WorkspaceError('PROJECT_CLONE_TARGET_EXISTS', `Clone target changed: ${target}`);
    if (receipt.stage === 'cloning') {
      if (exists(receipt.staging)) {
        if (!ownsDirectory(receipt.staging, receipt.stagingIdentity)) throw new WorkspaceError('PROJECT_CLONE_RECOVERY_REQUIRED', 'Cannot verify ownership of the staging directory.');
        fs.rmSync(receipt.staging, { recursive: true });
      }
      fs.mkdirSync(receipt.staging);
      receipt.stagingIdentity = directoryIdentity(receipt.staging); record();
      await (options.cloneRepository || cloneRepository)(project.repository, project.branch, receipt.staging, options);
      verifyClone(receipt.staging, project);
      receipt.stage = 'ready'; record();
      options.injectFailure?.('after-clone', entry);
    }
    options.assertCurrent?.();
    if (receipt.stage === 'ready') {
      if (!ownsDirectory(receipt.staging, receipt.stagingIdentity)) throw new WorkspaceError('PROJECT_CLONE_RECOVERY_REQUIRED', 'Staging ownership changed.');
      verifyClone(receipt.staging, project);
      // Exclusive mkdir prevents even an empty pre-existing directory being replaced.
      fs.mkdirSync(target);
      receipt.finalIdentity = directoryIdentity(target); receipt.stage = 'promoting'; record();
    }
    if (receipt.stage === 'promoting') {
      if (!ownsDirectory(target, receipt.finalIdentity) || !ownsDirectory(receipt.staging, receipt.stagingIdentity)) throw new WorkspaceError('PROJECT_CLONE_RECOVERY_REQUIRED', 'Cannot verify acquisition directories.');
      for (const name of fs.readdirSync(receipt.staging)) {
        if (exists(path.join(target, name))) throw new WorkspaceError('PROJECT_CLONE_TARGET_EXISTS', `Unexpected file in clone target: ${name}`);
        fs.renameSync(path.join(receipt.staging, name), path.join(target, name));
      }
      receipt.stage = 'complete'; record();
      fs.rmdirSync(receipt.staging);
    }
    verifyClone(target, project);
    options.injectFailure?.('after-promotion', entry);
    return { ...project, location: fs.realpathSync(target) };
  } catch (error) {
    error.details = { ...error.details, project: project.name, target, installationApplied: false };
    if (receipt) attachRetainedEffects(error, [{ kind: 'project-acquisition', project: project.name, target, staging: receipt.staging, status: 'possibly-applied' }]);
    throw error;
  } finally { await release(); }
}
function preparationDiagnostics(project) {
  if (!project.location) return [];
  const diagnostics = [];
  if (exists(path.join(project.location, '.gitmodules'))) diagnostics.push({ severity: 'warning', code: 'PROJECT_SUBMODULES_NOT_PREPARED', project: project.name, message: `${project.name}: submodules are not initialized by codew; prepare them separately.` });
  if (exists(path.join(project.location, '.gitattributes')) && fs.readFileSync(path.join(project.location, '.gitattributes'), 'utf8').includes('filter=lfs')) diagnostics.push({ severity: 'warning', code: 'PROJECT_LFS_CHECK_REQUIRED', project: project.name, message: `${project.name}: verify Git LFS content with your local Git LFS installation.` });
  return diagnostics;
}
module.exports = { cloneTarget, planProjectAcquisition, acquireProject, cloneRepository, receiptFile, preparationDiagnostics };
