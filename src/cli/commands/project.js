const fs = require("node:fs");
const path = require("node:path");
const yaml = require("js-yaml");

const { WorkspaceError } = require("../../core/errors");
const { formatPermissionPlan, planPermissionChanges } = require("../../core/permissions");
const { inspectGitWorktree, inspectProject } = require("../../core/project");
const { applyProjectConfiguration, projectPermissionTools } = require("../../core/project-configuration");
const { validateProject, validateProjectRegistry, validateProjectSelection } = require("../../core/validation");
const { confirm } = require("../confirmation");
const { fromDiagnostics, selectionResult, success } = require("../result");

const PROJECT_REQUIRED_FIELDS = ["name", "location", "branch", "type", "context"];
const PROJECT_FIELDS = [...PROJECT_REQUIRED_FIELDS, "allowUpdateLatest", "repository"];
const PROJECT_STDIN_MAX_BYTES = 1024 * 1024;

function projectError(code, message, details = {}) {
  return new WorkspaceError(code, message, details);
}

function assertNoProjectConflict(config, project) {
  const conflict = config.projects.find((current) =>
    current.name === project.name || (current.location && path.resolve(current.location) === project.location)
  );
  if (!conflict) return;
  if (PROJECT_FIELDS.every((field) => conflict[field] === project[field])) return "skip";
  throw projectError("PROJECT_CONFLICT", `Project conflicts with existing local entry: ${conflict.name}`, { project: project.name, conflict: conflict.name });
}

function parseJsonText(content, label, details = {}) {
  try {
    return JSON.parse(content);
  } catch (error) {
    throw projectError("PROJECT_INPUT_READ_FAILED", `Cannot parse ${label}: ${error.message}`, details);
  }
}

function readJsonFile(input, label) {
  const file = path.resolve(input);
  let content;
  try {
    content = fs.readFileSync(file, "utf8");
  } catch (error) {
    throw projectError("PROJECT_INPUT_READ_FAILED", `Cannot read ${label} ${file}: ${error.message}`, { file });
  }
  return parseJsonText(content, `${label} ${file}`, { file });
}

async function readStdinJson(input = process.stdin) {
  if (input.isTTY === true) {
    throw projectError("PROJECT_STDIN_TTY_UNSUPPORTED", "project add --stdin cannot safely read a large JSON document from a PTY.", {
      input: "stdin",
      remediation: "Write the JSON document with the Agent's native file-write capability, then run project add --projects-file <path> --yes --json.",
    });
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of input) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > PROJECT_STDIN_MAX_BYTES) {
      throw projectError("PROJECT_INPUT_TOO_LARGE", `--stdin input exceeds ${PROJECT_STDIN_MAX_BYTES} bytes.`, {
        input: "stdin",
        limitBytes: PROJECT_STDIN_MAX_BYTES,
        actualBytesAtLeast: size,
      });
    }
    chunks.push(bytes);
  }
  if (size === 0) throw projectError("PROJECT_INPUT_EMPTY", "--stdin requires a non-empty JSON document.", { input: "stdin" });
  const content = Buffer.concat(chunks).toString("utf8");
  if (content.trim() === "") throw projectError("PROJECT_INPUT_EMPTY", "--stdin requires a non-empty JSON document.", { input: "stdin" });
  return parseJsonText(content, "--stdin input", { input: "stdin" });
}

function readTextFile(input, label) {
  const file = path.resolve(input);
  try {
    return fs.readFileSync(file, "utf8").trim();
  } catch (error) {
    throw projectError("PROJECT_INPUT_READ_FAILED", `Cannot read ${label} ${file}: ${error.message}`, { file });
  }
}

function normalizeProjectRecord(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw projectError("PROJECT_INPUT_INVALID", "Project input must be a JSON object.");
  }
  const unknown = Object.keys(value).filter((field) => !PROJECT_FIELDS.includes(field));
  if (unknown.length > 0) throw projectError("PROJECT_INPUT_UNKNOWN_FIELD", `Project input contains unknown fields: ${unknown.join(", ")}`, { fields: unknown });
  const project = {};
  for (const field of PROJECT_REQUIRED_FIELDS) {
    if (field === "location" && value.location == null && value.repository) { project.location = null; continue; }
    if (typeof value[field] !== "string" || !value[field].trim()) {
      throw projectError("PROJECT_INPUT_FIELD_REQUIRED", `Project input requires a non-empty ${field}.`, { field });
    }
    project[field] = value[field].trim();
  }
  if (value.allowUpdateLatest !== undefined && typeof value.allowUpdateLatest !== "boolean") {
    throw projectError("PROJECT_ALLOW_UPDATE_LATEST_INVALID", "Project input allowUpdateLatest must be a boolean when present.", {
      field: "allowUpdateLatest",
      actual: value.allowUpdateLatest,
    });
  }
  project.allowUpdateLatest = value.allowUpdateLatest ?? true;
  if (value.repository !== undefined) project.repository = require("../../core/project-repositories").validateRepository(value.repository);
  if (project.location === null) return project;
  if (!path.isAbsolute(project.location)) {
    throw projectError("PROJECT_LOCATION_NOT_ABSOLUTE", `Project location must be absolute: ${project.location}`, { location: project.location });
  }
  const actual = inspectGitWorktree(project.location);
  if (project.branch !== actual.branch) {
    throw projectError("PROJECT_BRANCH_MISMATCH", `Project ${project.name} registered branch ${project.branch} does not match actual branch ${actual.branch}.`, {
      project: project.name,
      registeredBranch: project.branch,
      actualBranch: actual.branch,
      location: actual.realPath,
    });
  }
  project.location = actual.realPath;
  const repository = require("../../core/project-repositories").selectRepository(project.location, { repository: project.repository });
  if (repository) project.repository = repository;
  return project;
}

function normalizeBatchInput(input, label) {
  if (input === null || typeof input !== "object") {
    throw projectError("PROJECT_INPUT_INVALID", `${label} must contain a project object or projects array.`, { input: label });
  }
  if (input.schemaVersion != null && input.schemaVersion !== 1) {
    throw projectError("PROJECT_INPUT_SCHEMA_UNSUPPORTED", `Unsupported project input schemaVersion: ${input.schemaVersion}`, { version: input.schemaVersion });
  }
  const projects = Array.isArray(input) ? input : input.projects;
  if (!Array.isArray(projects) || projects.length === 0) {
    throw projectError("PROJECT_INPUT_INVALID", `${label} must contain a non-empty projects array.`, { input: label });
  }
  return projects.map(normalizeProjectRecord);
}

async function projectRecordsFromInput(args, options, dependencies = {}) {
  const inputModes = [
    options["project-file"] ? "--project-file" : null,
    options["projects-file"] ? "--projects-file" : null,
    options.stdin ? "--stdin" : null,
    args.length > 0 ? "project path" : null,
  ].filter(Boolean);
  if (inputModes.length > 1) {
    throw projectError("PROJECT_INPUT_MODE_CONFLICT", `Use only one project input source: ${inputModes.join(", ")}.`, {
      inputs: inputModes,
    });
  }
  if ((options.stdin || options['project-file'] || options['projects-file']) && ['branch', 'repository', 'remote'].some(key => options[key] !== undefined)) throw projectError('PROJECT_INPUT_MODE_CONFLICT', 'Set branch and repository inside JSON input, not as positional metadata options.');
  if (options.stdin) {
    if (options.yes !== true) {
      throw projectError("CLI_CONFIRMATION_REQUIRED", "project add --stdin requires --yes to confirm the batch non-interactively.", {
        remediation: "Re-run the command with --yes.",
      });
    }
    return normalizeBatchInput(await readStdinJson(dependencies.input || process.stdin), "--stdin");
  }
  if (options["project-file"]) {
    const input = readJsonFile(options["project-file"], "--project-file");
    if (input.schemaVersion != null && input.schemaVersion !== 1) {
      throw projectError("PROJECT_INPUT_SCHEMA_UNSUPPORTED", `Unsupported project input schemaVersion: ${input.schemaVersion}`, { version: input.schemaVersion });
    }
    const project = input.project || (input.schemaVersion == null ? input : Object.fromEntries(
      Object.entries(input).filter(([field]) => field !== "schemaVersion")
    ));
    return [normalizeProjectRecord(project)];
  }
  if (options["projects-file"]) {
    const input = readJsonFile(options["projects-file"], "--projects-file");
    return normalizeBatchInput(input, "--projects-file");
  }
  const location = args[0];
  if (!location) throw projectError("PROJECT_PATH_REQUIRED", "project add requires a project path or project JSON file.");
  if (options.context && options["context-file"]) throw projectError("PROJECT_INPUT_MODE_CONFLICT", "Use only one of --context or --context-file.");
  const context = options["context-file"] ? readTextFile(options["context-file"], "--context-file") : options.context;
  const remoteInput = /^(?:https:\/\/|ssh:\/\/|(?:[^/@:]+@)?[A-Za-z0-9.-]+:)/.test(location) && !path.isAbsolute(location) && !/^[A-Za-z]:[\\/]/.test(location);
  if (remoteInput && (options.remote || options.repository)) throw projectError('PROJECT_INPUT_MODE_CONFLICT', 'A remote source cannot be combined with --remote or --repository.');
  const actual = remoteInput ? null : inspectGitWorktree(location);
  const repository = remoteInput ? location : require('../../core/project-repositories').selectRepository(actual.realPath, { repository: options.repository, remote: options.remote });
  return [normalizeProjectRecord({
    name: options.name,
    location: actual?.realPath ?? null,
    branch: options.branch || actual?.branch,
    ...(repository ? { repository } : {}),
    type: options.type,
    context,
    allowUpdateLatest: true,
  })];
}

function verifyProjectSelection(root, config, requested) {
  const names = [];
  const seen = new Set();
  const diagnostics = [];
  for (const name of requested) {
    if (!seen.has(name)) {
      seen.add(name);
      names.push(name);
    } else {
      diagnostics.push({
        code: "CLI_DUPLICATE_ARGUMENT",
        severity: "warning",
        message: `Project ${name} was provided more than once; later occurrences were ignored.`,
        project: name,
        argument: "name",
      });
    }
  }
  const results = names.map((name) => {
    const project = config.projects.find((entry) => entry?.name === name) || null;
    const output = validateProject(root, config, name);
    diagnostics.push(...output.diagnostics.map((entry) => ({
      ...entry,
      project: entry.project || entry.projectName || name,
    })));
    const ok = output.errors.length === 0;
    return {
      project: name,
      ok,
      action: ok ? "verify" : "failed",
      data: project ? { project } : null,
      message: ok ? "verification passed" : output.errors[0] || "verification failed",
    };
  });
  const succeeded = results.filter((entry) => entry.ok).length;
  const failed = results.length - succeeded;
  const text = [
    ...results.map((entry) => `${entry.ok ? "OK" : "FAILED"}\t${entry.project}\t${entry.message}`),
    `Summary\ttotal=${results.length}\tsucceeded=${succeeded}\tskipped=0\tfailed=${failed}`,
  ].join("\n");
  return selectionResult("project.verify", requested, results, { diagnostics, text });
}

async function executeProject(invocation) {
  const { args, config, options, root } = invocation;
  const action = invocation.definition.path[1];
  const command = `project.${action}`;
  if (action === "bind") {
    const { planProjectBinding, applyProjectBinding } = require("../../core/project-bindings");
    const plan = planProjectBinding(root, args[0], args[1]);
    if (!(await confirm(`Bind ${plan.name} to ${plan.location}? Shared by profiles: ${plan.profiles.join(", ")}.`, options))) throw projectError("CLI_CANCELLED", "Project binding cancelled.");
    const data = applyProjectBinding(root, plan);
    return success(command, data, `Bound ${plan.name} to ${plan.location}. Run codew install to apply configuration.`,
      [...require("../../core/project-repositories").repositoryDiagnostics({ ...config.projects.find(project => project.name === plan.name), location: plan.location }), ...(data.branchMatches ? [] : [{ severity: "warning", code: "PROJECT_BRANCH_MISMATCH", message: `Expected ${plan.registeredBranch}; actual branch is ${plan.actualBranch}.` }])]);
  }
  if (action === 'repository') {
    const project = config.projects.find(entry => entry.name === args[0]);
    if (!project) throw projectError('PROJECT_NOT_FOUND', `Unknown project: ${args[0]}`);
    const repository = require('../../core/project-repositories').validateRepository(args[1]);
    const next = { ...config, projects: config.projects.map(entry => entry.name === project.name ? { ...entry, repository } : entry) };
    if (!(await confirm(`Set shared repository for ${project.name}?`, options))) throw projectError('CLI_CANCELLED', 'Repository update cancelled.');
    const permissions = planPermissionChanges({ root, tools: projectPermissionTools(root, options).tools, grants: [] });
    applyProjectConfiguration(root, next, permissions, { expectedConfig: config, expectedSources: invocation.sourceSnapshot });
    return success('project.repository.set', { project: project.name, repository }, `Updated shared repository for ${project.name}.`);
  }
  if (action === "inspect") {
    const inspection = inspectProject(args[0]);
    return success(command, { kind: "project-inspection", project: inspection }, yaml.dump(inspection, { lineWidth: -1, noRefs: true, sortKeys: false }));
  }
  if (action === "list") {
    const text = config.projects.length === 0
      ? "No local projects configured."
      : config.projects.map((project) => `${project.name}\t${project.type}\t${project.branch}\t${project.location || "<unbound>"}`).join("\n");
    return success(command, { projects: config.projects }, text);
  }
  if (action === "show") {
    const name = args[0];
    const project = config.projects.find((entry) => entry.name === name);
    if (!project) throw projectError("PROJECT_NOT_FOUND", `Unknown project in the selected profile: ${name}`, {
      project: name,
      remediation: "Check the selected business with codew profile list --json and relevant profile declarations if business identity is uncertain. If the project is undeclared, ask for its local path or remote source and use codew-add-projects after registration is authorized. Do not guess a path or substitute another project.",
    });
    return success(command, { project }, yaml.dump(project, { lineWidth: -1, noRefs: true, sortKeys: false, styles: { "!!str": "literal" } }));
  }
  if (action === "verify") {
    if (args.length === 0) throw projectError("CLI_ARGUMENT_REQUIRED", "project verify requires at least one project name.", { argument: "name" });
    if (args.length > 1) return verifyProjectSelection(root, config, args);
    const name = args[0];
    const project = config.projects.find((entry) => entry?.name === name);
    if (!project) throw projectError("PROJECT_NOT_FOUND", `Unknown project in the selected profile: ${name}`, {
      project: name,
      remediation: "Check the selected business with codew profile list --json and relevant profile declarations if business identity is uncertain. If the project is undeclared, ask for its local path or remote source and use codew-add-projects after registration is authorized. Do not guess a path or substitute another project.",
    });
    const output = validateProject(root, config, name);
    return fromDiagnostics(command, output, {
      scope: "project",
      project,
    }, `Local project verification passed: ${name}.`);
  }
  if (action === "add") {
    const candidates = await projectRecordsFromInput(args, options, options.dependencies);
    const names = new Set();
    for (const project of candidates) { if (names.has(project.name)) throw projectError('DUPLICATE_PROJECT_NAME', `Duplicate project name: ${project.name}`); names.add(project.name); }
    const additions = [], skipped = [], planned = [...config.projects];
    for (const project of candidates) {
      const status = assertNoProjectConflict({ ...config, projects: planned }, project);
      if (status === 'skip') skipped.push(project);
      else { additions.push(project); planned.push(project); }
    }
    if (!additions.length) return success(command, { action: 'skip', projects: [], skipped, permissions: null }, 'Projects already current.');
    const hasRemote = additions.some(project => !project.location);
    if (hasRemote && !require('../../core/workspace-manifest').hasWorkspaceManifest(root)) throw projectError('PROJECT_PROFILE_MIGRATION_REQUIRED', 'Run codew init --yes before adding remote projects.');
    const acquisition = require('../../core/project-acquisition');
    const acquisitionPlan = acquisition.planProjectAcquisition(root, { ...config, projects: additions });
    const proposed = { ...config, projects: [...config.projects, ...acquisitionPlan.plans.map(entry => ({ ...entry.project, location: entry.target }))] };
    const registry = validateProjectRegistry(root, proposed);
    if (registry.errors.length) return fromDiagnostics(command, registry, { projects: additions, skipped });
    if (invocation.sourceSnapshot) {
      const profile = require('../../core/project-profiles').resolveProjectProfile(root);
      require('../../core/project-profiles').loadProfileCatalog(root, profile.manifest, { [profile.name]: planned.map(({ location, ...project }) => project) });
    }
    const toolSelection = projectPermissionTools(root, options);
    const previewPermissions = planPermissionChanges({ root, tools: toolSelection.tools, grants: acquisitionPlan.plans.map(entry => entry.target) }, options.dependencies);
    if (!(await confirm(`Add projects ${additions.map(project => project.name).join(', ')}?\n${acquisitionPlan.plans.map(entry => `${entry.action}: ${entry.target}`).join('\n')}\n${formatPermissionPlan(previewPermissions)}`, options))) throw projectError('CLI_CANCELLED', 'Project addition cancelled.');
    const retained = [];
    try {
      const assertCurrent = () => { if (invocation.sourceSnapshot) require('../../core/project-profiles').assertSources(invocation.sourceSnapshot); };
      assertCurrent();
      const acquired = [];
      for (const entry of acquisitionPlan.plans) {
        const project = entry.action === 'reuse' ? entry.project : await acquisition.acquireProject(root, entry, { ...options.dependencies, assertCurrent });
        acquired.push(project);
        if (entry.action !== 'reuse') retained.push({ kind: 'project-acquisition', project: project.name, target: project.location, verified: true });
      }
      assertCurrent();
      const next = { ...config, projects: [...config.projects, ...acquired] };
      const validation = validateProjectSelection(root, next, acquired.map(project => project.name));
      if (validation.errors.length) throw projectError('PROJECT_CONFIGURATION_INVALID', validation.errors.join('; '), { diagnostics: validation.diagnostics });
      const permissionPlan = planPermissionChanges({ root, tools: toolSelection.tools, grants: acquired.map(project => project.location) }, options.dependencies);
      const permissions = applyProjectConfiguration(root, next, permissionPlan, { ...options.dependencies, expectedConfig: config, expectedSources: invocation.sourceSnapshot });
      return success(command, { action: 'add', project: acquired.length === 1 ? acquired[0] : null, projects: acquired, skipped, permissions, toolSelection }, acquired.map(project => `Added project: ${project.name}`).join('\n'), acquired.flatMap(project => [...require('../../core/project-repositories').repositoryDiagnostics(project), ...acquisition.preparationDiagnostics(project)]));
    } catch (error) { throw require('../../core/transaction').attachRetainedEffects(error, retained); }
  }
  if (action === "remove") {
    const name = args[0];
    const existing = config.projects.find((entry) => entry.name === name);
    if (!existing) throw projectError("PROJECT_NOT_FOUND", `Unknown project in the selected profile: ${name}`, {
      project: name,
      remediation: "Verify the registered project name with codew project list --json.",
    });
    const next = { ...config, projects: config.projects.filter((entry) => entry.name !== name) };
    const toolSelection = projectPermissionTools(root, options);
    const permissionPlan = planPermissionChanges({
      root,
      tools: toolSelection.tools,
      revokes: existing.location ? [existing.location] : [],
    }, options.dependencies);
    if (!(await confirm(`Remove local project ${name}?\n${formatPermissionPlan(permissionPlan)}`, options))) throw projectError("CLI_CANCELLED", "Project removal cancelled.");
    const permissions = applyProjectConfiguration(root, next, permissionPlan, { ...options.dependencies, expectedConfig: config, expectedSources: invocation.sourceSnapshot });
    return success(command, { action: "remove", project: existing, permissions, toolSelection }, `Removed local project: ${name}`);
  }
  throw projectError("CLI_UNKNOWN_COMMAND", `Unknown project command: ${action || "<missing>"}`);
}

module.exports = {
  PROJECT_FIELDS,
  applyProjectConfiguration,
  executeProject,
  normalizeProjectRecord,
  projectRecordsFromInput,
  projectPermissionTools,
  verifyProjectSelection,
};
