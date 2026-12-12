const path = require('node:path');
const { WorkspaceError } = require('./errors');
const { loadWorkspaceManifest } = require('./workspace-manifest');
const { loadLocalBindings } = require('./local-bindings');
const { resolveProjectProfile, validateProfileName } = require('./project-profiles');
const { resolveEffectiveConfig } = require('./effective-config');
const { planProjectAcquisition } = require('./project-acquisition');
const {
  inspectProjectBranch,
  planProjectBranchSwitch,
  switchProjectToRegisteredBranch,
} = require('./project');

function diagnosticFromError(error, details = {}) {
  details = { ...details, ...error?.details };
  return {
    code: error?.code || 'PROFILE_APPLY_FAILED',
    severity: 'error',
    message: error?.message || String(error),
    ...(details && Object.keys(details).length ? { details } : {}),
  };
}

function branchOperationOptions(options = {}) {
  return {
    ...options,
    includeRemoteBranchCandidates: true,
    allowRemote: options.allowRemote ?? options['allow-remote'] ?? false,
    remote: options.remote,
  };
}

function publicProject(project) {
  if (project.action === 'blocked') {
    return {
      name: project.name,
      location: project.location || null,
      action: 'blocked',
      error: diagnosticFromError(project.error),
    };
  }
  return {
    name: project.name,
    location: project.location || null,
    ...(project.target ? { target: project.target } : {}),
    action: project.action,
    ...(project.registeredBranch ? { registeredBranch: project.registeredBranch } : {}),
    ...(project.actualBranch ? { actualBranch: project.actualBranch } : {}),
    ...(project.worktreeClean !== undefined ? { worktreeClean: project.worktreeClean } : {}),
    ...(project.registeredBranchExists !== undefined ? { registeredBranchExists: project.registeredBranchExists } : {}),
    ...(project.acquisition ? { acquisition: project.acquisition } : {}),
  };
}

function publicPlan(plan) {
  return {
    profile: plan.profile,
    projects: plan.projects.map(publicProject),
    preflight: {
      ok: plan.preflight.ok,
      diagnostics: plan.preflight.diagnostics,
      writeScope: plan.preflight.writeScope,
      workspacePath: plan.root,
    },
  };
}

function planProfileApplication(root, name, options = {}) {
  validateProfileName(name);
  const manifest = loadWorkspaceManifest(root);
  if (manifest.schemaVersion !== 2) {
    throw new WorkspaceError('PROJECT_PROFILE_MIGRATION_REQUIRED', 'Run codew init --yes to migrate before applying profiles.');
  }

  const bindings = loadLocalBindings(root);
  const previousProfile = bindings.activeProfile || manifest.projects.defaultProfile;
  const profile = resolveProjectProfile(root, { manifest, bindings, profile: name });
  const config = resolveEffectiveConfig(root, { manifest, bindings, profile: name });
  const acquisition = planProjectAcquisition(root, config, {
    ...options,
    assumeBranchesMatched: true,
    collectErrors: true,
  });
  const acquisitionByName = new Map(acquisition.plans.map(entry => [entry.project.name, entry]));
  const operationOptions = branchOperationOptions(options);
  const diagnostics = [...(acquisition.diagnostics || [])];
  const projects = config.projects.map(project => {
    const acquired = acquisitionByName.get(project.name);
    if (!acquired) {
      return {
        name: project.name,
        location: project.location,
        action: 'blocked',
        error: new WorkspaceError('PROJECT_ACQUISITION_PLAN_MISSING', `Could not plan local acquisition for project ${project.name}.`),
      };
    }
    if (acquired.action !== 'reuse') {
      return {
        name: project.name,
        location: null,
        target: acquired.target,
        action: 'acquire',
        acquisition: acquired,
        writeScope: { project: project.name, paths: [path.dirname(acquired.target)], requiresNetwork: acquired.requiresNetwork },
      };
    }
    try {
      const branchPlan = planProjectBranchSwitch(config, project.name, operationOptions);
      diagnostics.push(...branchPlan.blockers.map(error => diagnosticFromError(error, { project: project.name })));
      return {
        name: project.name,
        location: branchPlan.project.location,
        action: branchPlan.blockers.length ? 'blocked' : branchPlan.matches ? 'skip' : 'switch',
        error: branchPlan.blockers[0],
        registeredBranch: branchPlan.registeredBranch,
        actualBranch: branchPlan.actualBranch,
        worktreeClean: branchPlan.worktreeClean,
        registeredBranchExists: branchPlan.registeredBranchExists,
        acquisition: branchPlan.acquisition,
        writeScope: branchPlan.writeScope,
        plan: branchPlan,
      };
    } catch (error) {
      diagnostics.push(diagnosticFromError(error, { project: project.name }));
      return {
        name: project.name,
        location: project.location,
        action: 'blocked',
        error,
      };
    }
  });

  return {
    root,
    profile: {
      name,
      previousProfile,
      defaultProfile: manifest.projects.defaultProfile,
      file: profile.file,
    },
    config,
    acquisition,
    projects,
    preflight: {
      ok: projects.every(project => project.action !== 'blocked')
        && !diagnostics.some(entry => entry.severity === 'error'),
      diagnostics,
      writeScope: projects.flatMap(project => project.writeScope ? [project.writeScope] : []),
    },
  };
}

function summarizeBranchResults(results) {
  return {
    total: results.length,
    switched: results.filter(entry => entry.ok && entry.action === 'switch').length,
    skipped: results.filter(entry => entry.ok && entry.action === 'skip').length,
    acquired: results.filter(entry => entry.ok && entry.action === 'acquire').length,
    failed: results.filter(entry => !entry.ok).length,
  };
}

function applyProfileBranches(plan, options = {}) {
  if (!plan.preflight.ok) {
    throw new WorkspaceError('PROFILE_APPLY_PREFLIGHT_FAILED', 'Profile application cannot start until all preflight issues are resolved.', {
      diagnostics: plan.preflight.diagnostics,
    });
  }
  const operationOptions = branchOperationOptions(options);
  const results = [];
  for (const project of plan.projects) {
    if (project.action === 'acquire' || project.action === 'skip') {
      results.push({
        project: project.name,
        ok: true,
        action: project.action,
        data: publicProject(project),
      });
      continue;
    }
    try {
      const applied = switchProjectToRegisteredBranch(project.plan, operationOptions);
      results.push({
        project: project.name,
        ok: true,
        action: applied.action,
        data: applied,
      });
    } catch (error) {
      results.push({
        project: project.name,
        ok: false,
        action: 'failed',
        error,
        diagnostics: [diagnosticFromError(error, { project: project.name, stage: 'branch' })],
      });
    }
  }
  return results;
}

function verifyProfileBranches(plan, options = {}) {
  return plan.projects
    .filter(project => project.action !== 'acquire' && project.action !== 'blocked')
    .map(project => {
      try {
        const observed = inspectProjectBranch(plan.config, project.name, {
          ...options,
          includeRemoteBranchCandidates: true,
        });
        return {
          project: observed.project,
          ok: observed.matches,
          registeredBranch: observed.registeredBranch,
          actualBranch: observed.actualBranch,
          worktreeClean: observed.worktreeClean,
        };
      } catch (error) {
        return {
          project: { name: project.name, location: project.location || null },
          ok: false,
          error,
          diagnostic: diagnosticFromError(error, { project: project.name, stage: 'branch-verify' }),
        };
      }
    });
}

module.exports = {
  applyProfileBranches,
  diagnosticFromError,
  planProfileApplication,
  publicPlan,
  summarizeBranchResults,
  verifyProfileBranches,
};
