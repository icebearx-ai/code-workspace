const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');
const { WorkspaceError } = require('../../core/errors');
const { loadWorkspaceManifest, saveWorkspaceManifest } = require('../../core/workspace-manifest');
const { loadLocalBindings, saveLocalBindings, localBindingsPath } = require('../../core/local-bindings');
const { loadState } = require('../../core/config');
const { loadProfileCatalog, resolveProjectProfile, selectProfile, validateProfileName, profileFile, writeProfile, captureSources, assertSources } = require('../../core/project-profiles');
const { applyProfileBranches, diagnosticFromError, planProfileApplication, publicPlan, summarizeBranchResults, verifyProfileBranches } = require('../../core/profile-application');
const { installWorkspace } = require('../../core/installer');
const { createFileTransaction } = require('../../core/transaction');
const { inspectGitWorktree } = require('../../core/project');
const { confirm } = require('../confirmation');
const { createInstallProgress } = require('../install-progress');
const { commandResult, remoteTrackingRetry, success } = require('../result');

async function executeProfile(invocation) {
  const { root, definition, args, options } = invocation;
  const action = definition.path[1], manifest = loadWorkspaceManifest(root), bindings = loadLocalBindings(root);
  const catalog = loadProfileCatalog(root, manifest);
  const defaultProfile = manifest.schemaVersion === 1 ? 'default' : manifest.projects.defaultProfile;
  const desiredProfile = bindings.activeProfile || defaultProfile, appliedProfile = loadState(root)?.appliedProfile || null;
  if (action === 'list') return success('profile.list', { defaultProfile, desiredProfile, appliedProfile, profiles: require("../../core/project-profiles").profileSummaries(root) }, catalog.map(entry => `${entry.name}${entry.name === desiredProfile ? ' [selected]' : ''}${entry.name === defaultProfile ? ' [default]' : ''}${entry.name === appliedProfile ? ' [installed]' : ''}`).join('\n'));
  if (action === 'show') {
    const profile = resolveProjectProfile(root, { profile: args[0] || desiredProfile });
    return success('profile.show', { profile: profile.name, file: profile.file, projects: profile.projects }, yaml.dump({ profile: profile.name, projects: profile.projects }));
  }
  if (action === 'apply') return executeProfileApply(invocation);
  const name = validateProfileName(args[0]), expected = captureSources(root);
  if (action === 'use') {
    if (!catalog.some(entry => entry.name === name)) throw new WorkspaceError('PROJECT_PROFILE_NOT_FOUND', `Unknown profile: ${name}`);
    if (!(await confirm(`Select ${name} locally? Existing Git branches are unchanged.`, options))) throw new WorkspaceError('CLI_CANCELLED', 'Profile selection cancelled.');
    selectProfile(root, name, { manifest, bindings, expectedSources: expected });
    return success('profile.use', { profile: name, installationApplied: false }, `Selected ${name}. Coordinate existing branches, then run codew install.`);
  }
  if (manifest.schemaVersion !== 2) throw new WorkspaceError('PROJECT_PROFILE_MIGRATION_REQUIRED', 'Run codew init --yes to migrate before creating or importing profiles.');
  if (catalog.some(entry => entry.name.toLowerCase() === name.toLowerCase())) throw new WorkspaceError('PROJECT_PROFILE_CONFLICT', `Profile already exists: ${name}`);
  let projects = [];
  const nextBindings = { ...bindings, projects: { ...bindings.projects } };
  if (action === 'create' && options.from) projects = resolveProjectProfile(root, { profile: options.from }).projects;
  if (action === 'import') {
    const file = path.resolve(options.file);
    let document;
    try { document = yaml.load(fs.readFileSync(file, 'utf8')); } catch { throw new WorkspaceError('PROJECT_PROFILE_INVALID', `Cannot read ${file}.`); }
    if (!document || document.schemaVersion !== 1 || !Array.isArray(document.projects)) throw new WorkspaceError('PROJECT_PROFILE_INVALID', 'Expected schemaVersion: 1 and projects.');
    projects = document.projects.map(({ location, ...project }) => {
      if (location !== undefined) {
        if (typeof location !== 'string' || !path.isAbsolute(location)) throw new WorkspaceError('PROJECT_BINDING_INVALID', `Invalid location for ${project.name}`);
        const actual = inspectGitWorktree(location);
        const previous = nextBindings.projects[project.name];
        if (previous && fs.realpathSync(previous.location) !== actual.realPath) throw new WorkspaceError('PROJECT_BINDING_CONFLICT', `Imported path conflicts with binding for ${project.name}`);
        Object.defineProperty(nextBindings.projects, project.name, { value: { location: actual.realPath }, enumerable: true, configurable: true, writable: true });
      }
      return project;
    });
  }
  const ref = `codew-projects/${name}.yaml`, file = profileFile(root, ref);
  if (fs.existsSync(file)) throw new WorkspaceError('PROJECT_PROFILE_CONFLICT', `File already exists: ${file}`);
  const next = { ...manifest, projects: { ...manifest.projects, profiles: { ...manifest.projects.profiles, [name]: { ref } } } };
  require('../../core/workspace-manifest').validateManifest(next);
  loadProfileCatalog(root, next, { [name]: projects });
  if (!(await confirm(`${action === 'import' ? 'Import' : 'Create'} profile ${name}?`, options))) throw new WorkspaceError('CLI_CANCELLED', 'Profile creation cancelled.');
  assertSources(expected);
  const transaction = createFileTransaction([require('../../core/workspace-manifest').manifestPath(root), localBindingsPath(root), file]);
  try {
    writeProfile(file, projects);
    saveWorkspaceManifest(root, next);
    saveLocalBindings(root, nextBindings);
    transaction.commit();
  } catch (error) { transaction.rollback(error); throw error; }
  return success(`profile.${action}`, { profile: name, file, projects }, `Created ${name}. Current profile remains ${desiredProfile}.`);
}

function projectPlanText(project) {
  if (project.action === 'switch') return `switch  ${project.name}: ${project.actualBranch} -> ${project.registeredBranch}`;
  if (project.action === 'skip') return `skip    ${project.name}: already on ${project.actualBranch}`;
  if (project.action === 'acquire') return `acquire ${project.name}: ${project.target}`;
  return `blocked ${project.name}: ${project.error?.message || 'preflight failed'}`;
}

function renderProfileApplyPlan(plan, installation = null) {
  const lines = [
    `Profile ${plan.profile.name} (${plan.profile.previousProfile} -> ${plan.profile.name})`,
    'Projects:',
    ...plan.projects.map(project => `  ${projectPlanText(project)}`),
  ];
  if (!plan.preflight.ok) lines.push('Preflight failed; no branches or configuration were changed.');
  if (installation) lines.push(`Install preview: ${installation.action} (${installation.profile || plan.profile.name})`);
  return lines.join('\n');
}

function renderProfileApplyConfirmation(plan) {
  return [
    `Apply profile ${plan.profile.name}?`,
    ...plan.projects.map(project => `- ${projectPlanText(project)}`),
    'This will switch required branches, select the profile locally, and run codew install.',
  ].join('\n');
}

function publicBranchResults(results) {
  return results.map(({ error, ...entry }) => ({
    ...entry,
    ...(error ? { error: diagnosticFromError(error) } : {}),
  }));
}

function publicBranchVerification(results) {
  return results.map(({ error, diagnostic: _diagnostic, ...entry }) => ({
    ...entry,
    ...(error ? { error: diagnosticFromError(error) } : {}),
  }));
}

function branchDiagnostics(results) {
  return results.flatMap(entry => entry.diagnostics || (entry.diagnostic ? [entry.diagnostic] : []));
}

function renderProfileApplyResults(results) {
  return results.map(entry => `${entry.ok ? (entry.action === 'skip' ? 'SKIP' : 'OK') : 'FAILED'}\t${entry.project}\t${entry.action}`).join('\n');
}

async function runProfileInstall(root, installOptions, options, showProgress) {
  const progress = showProgress ? createInstallProgress({ json: options.json }) : { update() {}, finish() {} };
  try {
    const data = await installWorkspace(root, { ...installOptions, onProgress: progress.update });
    progress.finish(data.action);
    return data;
  } catch (error) {
    progress.finish('failed');
    throw error;
  }
}

async function executeProfileApply(invocation) {
  const { root, args, options } = invocation;
  const name = validateProfileName(args[0]);
  const plan = planProfileApplication(root, name, {
    allowRemote: options['allow-remote'] === true,
    remote: options.remote,
    remoteTrackingRetry: remoteTrackingRetry(['profile', 'apply'], [name],
      ['yes', 'force', 'dry-run'].filter(flag => options[flag]).map(flag => `--${flag}`)),
  });
  const planData = publicPlan(plan);

  if (!plan.preflight.ok) {
    return commandResult('profile.apply', {
      ...planData,
      action: 'blocked',
      branchesVerified: false,
      activeProfileApplied: false,
      installationApplied: false,
    }, {
      ok: false,
      diagnostics: plan.preflight.diagnostics,
      text: renderProfileApplyPlan(plan),
      renderTextOnError: true,
    });
  }

  let installationPreview;
  try {
    installationPreview = await runProfileInstall(root, {
      dryRun: true,
      profile: name,
      assumeBranchesMatched: true,
      force: options.force === true,
      lockHeld: invocation.lockHeld === true,
    }, options, options['dry-run'] === true);
  } catch (error) {
    return commandResult('profile.apply', {
      ...planData,
      action: 'blocked',
      branchesVerified: false,
      activeProfileApplied: false,
      installationApplied: false,
    }, {
      ok: false,
      diagnostics: [diagnosticFromError(error, { stage: 'install-preview' })],
      text: 'Profile preflight could not produce a valid install plan; no branches or configuration were changed.',
      renderTextOnError: true,
    });
  }

  if (options['dry-run'] === true) {
    return success('profile.apply', {
      ...planData,
      action: 'plan',
      branchesVerified: false,
      activeProfileApplied: false,
      installationApplied: false,
      installation: installationPreview,
    }, renderProfileApplyPlan(plan, installationPreview));
  }

  if (!(await confirm(renderProfileApplyConfirmation(plan), options))) {
    throw new WorkspaceError('CLI_CANCELLED', 'Profile application was cancelled.');
  }

  assertSources(invocation.sourceSnapshot);
  const branchResults = applyProfileBranches(plan, {
    allowRemote: options['allow-remote'] === true,
    remote: options.remote,
  });
  const branchSummary = summarizeBranchResults(branchResults);
  if (branchSummary.failed > 0) {
    return commandResult('profile.apply', {
      ...planData,
      branchResults: publicBranchResults(branchResults),
      branchSummary,
      branchesVerified: false,
      activeProfileApplied: false,
      installationApplied: false,
    }, {
      ok: false,
      diagnostics: branchDiagnostics(branchResults),
      text: renderProfileApplyResults(branchResults),
      renderTextOnError: true,
    });
  }

  const verification = verifyProfileBranches(plan);
  if (verification.some(entry => !entry.ok)) {
    return commandResult('profile.apply', {
      ...planData,
      branchResults: publicBranchResults(branchResults),
      branchSummary,
      branchVerification: publicBranchVerification(verification),
      branchesVerified: false,
      activeProfileApplied: false,
      installationApplied: false,
    }, {
      ok: false,
      diagnostics: branchDiagnostics(verification),
      text: `${renderProfileApplyResults(branchResults)}\nBranch verification failed; profile selection and install were skipped.`,
      renderTextOnError: true,
    });
  }

  try {
    assertSources(invocation.sourceSnapshot);
    selectProfile(root, name, { expectedSources: invocation.sourceSnapshot });
  } catch (error) {
    return commandResult('profile.apply', {
      ...planData,
      branchResults: publicBranchResults(branchResults),
      branchSummary,
      branchVerification: publicBranchVerification(verification),
      branchesVerified: true,
      activeProfileApplied: false,
      installationApplied: false,
    }, {
      ok: false,
      diagnostics: [diagnosticFromError(error, { stage: 'profile-selection' })],
      text: 'Branches were coordinated, but selecting the profile failed. Fix the reported issue and run codew profile use, then codew install.',
      renderTextOnError: true,
    });
  }

  try {
    const installation = await runProfileInstall(root, {
      force: options.force === true,
      lockHeld: invocation.lockHeld === true,
    }, options, true);
    return success('profile.apply', {
      ...planData,
      branchResults: publicBranchResults(branchResults),
      branchSummary,
      branchVerification: publicBranchVerification(verification),
      branchesVerified: true,
      activeProfileApplied: true,
      installationApplied: true,
      installationPreview,
      installation,
    }, `${renderProfileApplyResults(branchResults)}\nProfile ${name} applied; installation: ${installation.action}.`);
  } catch (error) {
    return commandResult('profile.apply', {
      ...planData,
      branchResults: publicBranchResults(branchResults),
      branchSummary,
      branchVerification: publicBranchVerification(verification),
      branchesVerified: true,
      activeProfileApplied: true,
      installationApplied: false,
    }, {
      ok: false,
      diagnostics: [diagnosticFromError(error, { stage: 'install' })],
      text: `Profile ${name} is selected and branches are coordinated, but installation failed. Fix the reported issue and run codew install.`,
      renderTextOnError: true,
    });
  }
}
module.exports = { executeProfile };
