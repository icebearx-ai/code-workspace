const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { Readable } = require("node:stream");
const test = require("node:test");

const { loadConfig, saveConfig, updateProjectBranch } = require("../core/config");
const { doctorWorkspace } = require("../core/doctor");
const { sha256 } = require("../core/fs");
const { MANIFEST_FILE, loadInitManifest } = require("../core/init");
const { INITIALIZATION_STAGE_IDS, initializeWorkspace } = require("../core/initializer");
const { applyPermissionPlan, planPermissionChanges } = require("../core/permissions");
const { executeProject } = require("../cli/commands/project");
const { applyAcceptActual, batchAcceptActual, batchUseRegistered } = require("../cli/commands/project-branch");
const { applyProjectConfiguration } = require("../core/project-configuration");
const { updateWorkspace } = require("../cli/commands/update");
const { failure } = require("../cli/result");
const { renderResult } = require("../cli/renderer");

function temporaryRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "openspec-runtime-failure-"));
}

function forbiddenRun(command, args = []) {
  throw new Error(`Unexpected command: ${command} ${args.join(" ")}`);
}

function prepareBaseline(root) {
  fs.mkdirSync(path.join(root, "openspec", "specs"), { recursive: true });
  const desired = "schema: user-owned\n";
  fs.writeFileSync(path.join(root, "openspec", "config.yaml"), desired);
  return desired;
}

function writeStaleReleaseState(root, mutate = () => {}) {
  const stateFile = path.join(root, ".codew", "state.json");
  const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
  state.appliedReleaseVersion = `${loadInitManifest().releaseVersion}-stale`;
  state.appliedManifestSha256 = "stale-manifest";
  mutate(state);
  fs.writeFileSync(stateFile, `${JSON.stringify(state, null, 2)}\n`);
  return stateFile;
}

test("init restores tracked workspace state after every stable stage", async () => {
  const root = temporaryRoot();
  const baseline = prepareBaseline(root);
  for (const stageId of Object.values(INITIALIZATION_STAGE_IDS)) {
    let failure;
    await assert.rejects(initializeWorkspace(root, {
      nodeVersion: "24.0.0",
      tools: [],
      interactive: false,
      run: forbiddenRun,
      injectFailure: (current) => {
        if (current === stageId) throw new Error(`injected ${stageId}`);
      },
    }), (error) => {
      failure = error;
      return error.message === `injected ${stageId}`;
    });
    assert.equal(failure.details.workspaceRolledBack, true, stageId);
    assert.equal(fs.readFileSync(path.join(root, "openspec", "config.yaml"), "utf8"), baseline, stageId);
    assert.equal(fs.existsSync(path.join(root, ".codew")), false, stageId);
    assert.equal(fs.existsSync(path.join(root, "USER_GUIDE.md")), false, stageId);
    assert.equal(fs.existsSync(path.join(root, "openspec", "schemas")), false, stageId);
  }
});

test("update restores config, state, and managed files after each apply stage", async () => {
  const root = temporaryRoot();
  prepareBaseline(root);
  await initializeWorkspace(root, {
    nodeVersion: "24.0.0",
    tools: [],
    interactive: false,
    run: forbiddenRun,
    language: "zh-CN",
  });
  const stateFile = writeStaleReleaseState(root);
  const files = [
    path.join(root, ".codew", "config.yaml"),
    stateFile,
    path.join(root, "USER_GUIDE.md"),
    path.join(root, "openspec", "config.yaml"),
  ];
  const baseline = new Map(files.map((file) => [file, fs.readFileSync(file)]));
  const stages = [
    "after-obsolete-cleanup",
    "after-managed-install",
    "after-config-save",
    "after-state-save",
    "after-verify",
  ];
  for (const stageId of stages) {
    let failure;
    assert.throws(() => updateWorkspace(root, {
      tools: "none",
      language: "en-US",
      run: forbiddenRun,
      injectFailure: (current) => {
        if (current === stageId) throw new Error(`injected ${stageId}`);
      },
    }), (error) => {
      failure = error;
      return error.message === `injected ${stageId}`;
    });
    assert.equal(failure.details.workspaceRolledBack, true, stageId);
    for (const [file, content] of baseline) assert.deepEqual(fs.readFileSync(file), content, `${stageId}: ${file}`);
  }
});

test.skip("update rolls back the AGENT.md to AGENTS.md migration as one transaction", async () => {
  const root = temporaryRoot();
  prepareBaseline(root);
  await initializeWorkspace(root, {
    nodeVersion: "24.0.0",
    tools: ["codex"],
    interactive: false,
    run: forbiddenRun,
    language: "zh-CN",
  });
  const stateFile = path.join(root, ".codew", "state.json");
  const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
  const legacyContent = Buffer.from("legacy managed Codex instructions\n");
  delete state.managedFiles["AGENTS.md"];
  state.managedFiles["AGENT.md"] = {
    artifactId: "workspace-codex-instructions",
    installedSha256: sha256(legacyContent),
  };
  fs.unlinkSync(path.join(root, "AGENTS.md"));
  fs.writeFileSync(path.join(root, "AGENT.md"), legacyContent);
  fs.writeFileSync(stateFile, `${JSON.stringify(state, null, 2)}\n`);
  const stateBefore = fs.readFileSync(stateFile);

  let failure;
  assert.throws(() => updateWorkspace(root, {
    tools: "codex",
    run: forbiddenRun,
    injectFailure: (stage) => {
      if (stage === "after-managed-install") throw new Error("injected migration failure");
    },
  }), (error) => {
    failure = error;
    return error.message === "injected migration failure";
  });
  assert.equal(failure.details.workspaceRolledBack, true);
  assert.deepEqual(fs.readFileSync(path.join(root, "AGENT.md")), legacyContent);
  assert.equal(fs.existsSync(path.join(root, "AGENTS.md")), false);
  assert.deepEqual(fs.readFileSync(stateFile), stateBefore);
});

test("update verifies managed-file postconditions before committing release state", async () => {
  const root = temporaryRoot();
  prepareBaseline(root);
  await initializeWorkspace(root, {
    nodeVersion: "24.0.0",
    tools: [],
    interactive: false,
    run: forbiddenRun,
    language: "zh-CN",
  });
  const files = [
    path.join(root, ".codew", "config.yaml"),
    path.join(root, ".codew", "state.json"),
    path.join(root, "USER_GUIDE.md"),
    path.join(root, "openspec", "config.yaml"),
  ];
  const baseline = new Map(files.map((file) => [file, fs.readFileSync(file)]));

  let injected = false;
  assert.throws(() => updateWorkspace(root, {
    tools: "none",
    language: "en-US",
    run: forbiddenRun,
    injectFailure: (stage) => {
      if (stage === "after-managed-install" && !injected) {
        injected = true;
        fs.appendFileSync(path.join(root, "USER_GUIDE.md"), "\npost-write drift\n");
      }
    },
  }), (error) => error.code === "UPDATE_POSTCONDITION_FAILED");

  for (const [file, content] of baseline) assert.deepEqual(fs.readFileSync(file), content, file);
});

test("update commits release metadata while preserving initialized workspace state", async () => {
  const root = temporaryRoot();
  prepareBaseline(root);
  await initializeWorkspace(root, {
    nodeVersion: "24.0.0",
    tools: [],
    interactive: false,
    run: forbiddenRun,
    language: "zh-CN",
  });

  const config = loadConfig(root);
  const expectedProjects = [{
    name: "service",
    location: "/tmp/service",
    branch: "main",
    type: "backend",
    context: "preserve this project context",
  }];
  saveConfig(root, { ...config, projects: expectedProjects });

  let expectedManagedFiles;
  const stateFile = writeStaleReleaseState(root, (previous) => {
    expectedManagedFiles = structuredClone(previous.managedFiles);
    delete previous.appliedManifestSha256;
    previous.workspaceLanguage = "zh-CN";
    previous.customState = { preserve: true };
  });

  const manifest = loadInitManifest();
  const result = updateWorkspace(root, { run: forbiddenRun });
  const state = JSON.parse(fs.readFileSync(stateFile, "utf8"));
  assert.equal(state.appliedReleaseVersion, manifest.releaseVersion);
  assert.equal(state.appliedManifestSha256, sha256(fs.readFileSync(MANIFEST_FILE)));
  assert.equal(state.status, "healthy");
  assert.equal(state.workspaceLanguage, undefined);
  assert.deepEqual(state.customState, { preserve: true });
  assert.deepEqual(state.tools, []);
  assert.deepEqual(state.managedFiles, expectedManagedFiles);
  assert.deepEqual(loadConfig(root).projects, expectedProjects);
  assert.equal(loadConfig(root).workspace.uuid, config.workspace.uuid);
  assert.equal(loadConfig(root).workspace.language, "zh-CN");
  assert.deepEqual(result.tools, { tools: [], source: "workspace-state" });

  const committed = fs.readFileSync(stateFile);
  updateWorkspace(root, { run: forbiddenRun });
  assert.deepEqual(fs.readFileSync(stateFile), committed);
});

test("update clears the release mismatch reported by doctor", async () => {
  const root = temporaryRoot();
  prepareBaseline(root);
  await initializeWorkspace(root, {
    nodeVersion: "24.0.0",
    tools: [],
    interactive: false,
    run: forbiddenRun,
    language: "zh-CN",
  });
  const stateFile = writeStaleReleaseState(root);

  const manifest = loadInitManifest();
  const before = doctorWorkspace(root, manifest, { run: forbiddenRun });
  assert(before.diagnostics.some((entry) => entry.code === "INIT_RELEASE_OUTDATED"));

  updateWorkspace(root, { run: forbiddenRun });
  const after = doctorWorkspace(root, manifest, { run: forbiddenRun });
  assert.equal(after.diagnostics.some((entry) => entry.code === "INIT_RELEASE_OUTDATED"), false);
  assert.deepEqual(after.errors, []);
});

test("update never manufactures a healthy state and rejects missing initialization state", async () => {
  const root = temporaryRoot();
  prepareBaseline(root);
  await initializeWorkspace(root, {
    nodeVersion: "24.0.0",
    tools: [],
    interactive: false,
    run: forbiddenRun,
    language: "zh-CN",
  });
  const stateFile = writeStaleReleaseState(root, (state) => {
    state.status = "needs-repair";
  });

  updateWorkspace(root, { run: forbiddenRun });
  const updated = JSON.parse(fs.readFileSync(stateFile, "utf8"));
  assert.equal(updated.status, "needs-repair");
  assert.equal(updated.appliedReleaseVersion, loadInitManifest().releaseVersion);

  fs.unlinkSync(stateFile);
  assert.throws(
    () => updateWorkspace(root, { run: forbiddenRun }),
    (error) => error.code === "UPDATE_STATE_MISSING" && /codew init/.test(error.details.remediation)
  );
  assert.equal(fs.existsSync(stateFile), false);
});

test("project configuration restores config and permissions at each write boundary", () => {
  const root = temporaryRoot();
  const config = {
    schemaVersion: 2,
    workspace: { name: "failure-test", uuid: "123e4567-e89b-42d3-a456-426614174000", language: "en-US" },
    monitor: { enable: false, url: "http://127.0.0.1:3211" },
    projects: [],
  };
  saveConfig(root, config);
  const codexPermissionsFile = path.join(root, ".codex", "config.toml");
  const claudePermissionsFile = path.join(root, ".claude", "settings.local.json");
  fs.mkdirSync(path.dirname(codexPermissionsFile), { recursive: true });
  fs.mkdirSync(path.dirname(claudePermissionsFile), { recursive: true });
  fs.writeFileSync(codexPermissionsFile, "# user configuration\n");
  fs.writeFileSync(claudePermissionsFile, '{"user":true}\n');
  const configFile = path.join(root, ".codew", "config.yaml");
  const projectConfigFile = path.join(root, ".codew", "config-projects.yaml");
  const baselineConfig = fs.readFileSync(configFile);
  const baselineProjectConfig = fs.readFileSync(projectConfigFile);
  const baselineCodexPermissions = fs.readFileSync(codexPermissionsFile);
  const baselineClaudePermissions = fs.readFileSync(claudePermissionsFile);
  const next = {
    ...config,
    projects: [{ name: "service", location: "/tmp/service", branch: "main", type: "backend", context: "service" }],
  };
  for (const stageId of ["after-config-save", "after-claude-permission-write", "after-claude-permission-verify", "after-codex-permission-write", "after-codex-permission-verify", "after-permissions-sync"]) {
    let failure;
    assert.throws(() => applyProjectConfiguration(root, next, {
      injectFailure: (current) => {
        if (current === stageId) throw new Error(`injected ${stageId}`);
      },
    }), (error) => {
      failure = error;
      return error.code === "PROJECT_CONFIGURATION_UPDATE_FAILED";
    });
    assert.equal(failure.details.workspaceRolledBack, true, stageId);
    assert.deepEqual(fs.readFileSync(configFile), baselineConfig, stageId);
    assert.deepEqual(fs.readFileSync(projectConfigFile), baselineProjectConfig, stageId);
    assert.deepEqual(fs.readFileSync(codexPermissionsFile), baselineCodexPermissions, stageId);
    assert.deepEqual(fs.readFileSync(claudePermissionsFile), baselineClaudePermissions, stageId);
  }
});

test("project add stdin restores the project registry when a write postcondition fails", async () => {
  const parent = temporaryRoot();
  const root = path.join(parent, "workspace");
  const repository = path.join(parent, "stdin-rollback");
  fs.mkdirSync(root);
  fs.mkdirSync(repository);
  spawnSync("git", ["init", "-b", "main"], { cwd: repository, stdio: "ignore" });
  saveConfig(root, {
    schemaVersion: 2,
    workspace: { name: "stdin-rollback", uuid: "123e4567-e89b-42d3-a456-426614174000", language: "en-US" },
    monitor: { enable: false, url: "http://127.0.0.1:3211" },
    projects: [],
  });
  const projectFile = path.join(root, ".codew", "config-projects.yaml");
  const before = fs.readFileSync(projectFile, "utf8");
  const batch = {
    schemaVersion: 1,
    projects: [{
      name: "stdin-rollback",
      location: fs.realpathSync(repository),
      branch: "main",
      type: "backend",
      context: "职责：回滚测试。",
    }],
  };

  await assert.rejects(executeProject({
    args: [],
    root,
    config: loadConfig(root),
    definition: { path: ["project", "add"] },
    options: {
      stdin: true,
      yes: true,
      tools: "none",
      dependencies: {
        input: Readable.from([JSON.stringify(batch)]),
        injectFailure: (stage) => {
          if (stage === "after-config-save") throw new Error("injected stdin add failure");
        },
      },
    },
  }), (error) => error.code === "PROJECT_CONFIGURATION_UPDATE_FAILED" && error.details.workspaceRolledBack === true);
  assert.equal(fs.readFileSync(projectFile, "utf8"), before);
});

test("project add rejects TTY stdin before waiting for or truncating input", async () => {
  const root = temporaryRoot();
  saveConfig(root, {
    schemaVersion: 2,
    workspace: { name: "stdin-tty", uuid: "123e4567-e89b-42d3-a456-426614174000", language: "en-US" },
    projects: [],
  });
  const input = Readable.from([JSON.stringify({ schemaVersion: 1, projects: [] })]);
  input.isTTY = true;

  await assert.rejects(executeProject({
    args: [],
    root,
    config: loadConfig(root),
    definition: { path: ["project", "add"] },
    options: {
      stdin: true,
      yes: true,
      tools: "none",
      dependencies: { input },
    },
  }), (error) => error.code === "PROJECT_STDIN_TTY_UNSUPPORTED"
    && /--projects-file/.test(error.details.remediation));
});

test("accepting an actual branch rolls back configuration at apply and verification boundaries", () => {
  const root = temporaryRoot();
  const project = {
    name: "service",
    location: "/tmp/service",
    branch: "main",
    type: "backend",
    context: "service",
  };
  saveConfig(root, {
    schemaVersion: 2,
    workspace: { name: "branch-accept", uuid: "123e4567-e89b-42d3-a456-426614174000", language: "en-US" },
    monitor: { enable: false, url: "http://127.0.0.1:3211" },
    projects: [project],
  });
  const configFile = path.join(root, ".codew", "config.yaml");
  const projectConfigFile = path.join(root, ".codew", "config-projects.yaml");
  const baseline = fs.readFileSync(configFile);
  const baselineProjectConfig = fs.readFileSync(projectConfigFile);
  const plan = {
    action: "update",
    project: { name: "service", location: "/tmp/service" },
    before: { registeredBranch: "main", actualBranch: "feature/work" },
    after: { registeredBranch: "feature/work", actualBranch: "feature/work" },
    worktreeClean: true,
    registeredBranchExists: true,
  };
  const inspectProjectBranch = (config) => {
    const current = config.projects.find((entry) => entry.name === "service");
    return {
      project: { name: "service", location: "/tmp/service" },
      registeredBranch: current.branch,
      actualBranch: "feature/work",
      matches: current.branch === "feature/work",
      worktreeClean: true,
      registeredBranchExists: true,
    };
  };

  for (const stageId of ["after-config-save", "after-verify"]) {
    let failure;
    assert.throws(() => applyAcceptActual(root, plan, {
      inspectProjectBranch,
      injectFailure: (stage) => {
        if (stage === stageId) throw new Error(`injected ${stageId}`);
      },
    }), (error) => {
      failure = error;
      return error.code === "PROJECT_BRANCH_ACCEPT_FAILED";
    });
    assert.equal(failure.details.workspaceRolledBack, true, stageId);
    assert.deepEqual(fs.readFileSync(configFile), baseline, stageId);
    assert.deepEqual(fs.readFileSync(projectConfigFile), baselineProjectConfig, stageId);
  }

  let inspections = 0;
  assert.throws(() => applyAcceptActual(root, plan, {
    inspectProjectBranch: (config) => {
      inspections += 1;
      const observed = inspectProjectBranch(config);
      return inspections === 1 ? observed : { ...observed, actualBranch: "feature/drift", matches: false };
    },
  }), (error) => {
    assert.equal(error.code, "PROJECT_BRANCH_ACCEPT_VERIFY_FAILED");
    assert.deepEqual(error.details.expectedState, plan.after);
    assert.deepEqual(error.details.observedState, { registeredBranch: "feature/work", actualBranch: "feature/drift" });
    assert.equal(error.details.workspaceRolledBack, true);
    return true;
  });
  assert.deepEqual(fs.readFileSync(configFile), baseline);
  assert.deepEqual(fs.readFileSync(projectConfigFile), baselineProjectConfig);
});

test("an accept-actual conflict preserves another writer's configuration", () => {
  const root = temporaryRoot();
  const base = {
    schemaVersion: 2,
    workspace: { name: "branch-conflict", uuid: "123e4567-e89b-42d3-a456-426614174000", language: "en-US" },
    monitor: { enable: false, url: "http://127.0.0.1:3211" },
    projects: [{ name: "service", location: "/tmp/service", branch: "main", type: "backend", context: "service" }],
  };
  saveConfig(root, base);
  const configFile = path.join(root, ".codew", "config.yaml");
  const projectConfigFile = path.join(root, ".codew", "config-projects.yaml");
  const baselineProjectConfig = fs.readFileSync(projectConfigFile);
  const plan = {
    action: "update",
    project: { name: "service", location: "/tmp/service" },
    before: { registeredBranch: "main", actualBranch: "feature/work" },
    after: { registeredBranch: "feature/work", actualBranch: "feature/work" },
    worktreeClean: true,
    registeredBranchExists: true,
  };
  const inspectProjectBranch = (config) => ({
    project: { name: "service", location: "/tmp/service" },
    registeredBranch: config.projects[0].branch,
    actualBranch: "feature/work",
    matches: false,
    worktreeClean: true,
    registeredBranchExists: true,
  });
  let concurrentContent;
  let concurrentProjectContent;
  assert.throws(() => applyAcceptActual(root, plan, {
    inspectProjectBranch,
    updateProjectBranch: () => {
      saveConfig(root, { ...base, projects: [{ ...base.projects[0], branch: "feature/concurrent" }] });
      concurrentContent = fs.readFileSync(configFile);
      concurrentProjectContent = fs.readFileSync(projectConfigFile);
      throw Object.assign(new Error("concurrent registry update"), {
        code: "PROJECT_BRANCH_ACCEPT_CONFLICT",
        details: {
          expectedState: plan.before,
          observedState: { registeredBranch: "feature/concurrent", actualBranch: "feature/work" },
        },
      });
    },
  }), (error) => error.code === "PROJECT_BRANCH_ACCEPT_CONFLICT");
  assert.deepEqual(fs.readFileSync(configFile), concurrentContent);
  assert.notDeepEqual(concurrentProjectContent, baselineProjectConfig);
  assert.deepEqual(fs.readFileSync(projectConfigFile), concurrentProjectContent);
});

test("batch branch application isolates failures and continues with later projects", async () => {
  const root = temporaryRoot();
  const projects = ["alpha", "beta"].map((name) => ({
    name,
    location: `/tmp/${name}`,
    branch: "main",
    type: "backend",
    context: name,
  }));
  const config = {
    schemaVersion: 2,
    workspace: { name: "branch-batch-failure", uuid: "123e4567-e89b-42d3-a456-426614174000", language: "en-US" },
    monitor: { enable: false, url: "http://127.0.0.1:3211" },
    projects,
  };
  saveConfig(root, config);
  const inspectProjectBranch = (current, name) => {
    const project = current.projects.find((entry) => entry.name === name);
    const actualBranch = `feature/${name}`;
    return {
      project: { name, location: project.location },
      registeredBranch: project.branch,
      actualBranch,
      matches: project.branch === actualBranch,
      worktreeClean: true,
      registeredBranchExists: true,
    };
  };

  const acceptDiagnostics = [];
  const accepted = await batchAcceptActual(root, config, ["alpha", "beta"], { yes: true }, {
    inspectProjectBranch,
    updateProjectBranch: (targetRoot, update) => {
      if (update.name === "alpha") {
        throw Object.assign(new Error("injected alpha conflict"), {
          code: "PROJECT_BRANCH_ACCEPT_CONFLICT",
          details: { project: "alpha" },
        });
      }
      return updateProjectBranch(targetRoot, update);
    },
  }, acceptDiagnostics);
  assert.deepEqual(accepted.map((entry) => [entry.project, entry.ok, entry.action]), [
    ["alpha", false, "failed"],
    ["beta", true, "update"],
  ]);
  assert.equal(acceptDiagnostics[0].code, "PROJECT_BRANCH_ACCEPT_CONFLICT");
  assert.deepEqual(loadConfig(root).projects.map((project) => [project.name, project.branch]), [
    ["alpha", "main"],
    ["beta", "feature/beta"],
  ]);

  const switchDiagnostics = [];
  const { results: switched } = await batchUseRegistered(config, ["alpha", "beta"], { yes: true }, {
    inspectProjectBranch,
    inspectBranchWriteAccess: () => ({ scope: null, blockers: [] }),
    switchProjectToRegisteredBranch: (plan) => {
      if (plan.project.name === "alpha") {
        throw Object.assign(new Error("injected alpha switch failure"), {
          code: "PROJECT_BRANCH_SWITCH_FAILED",
          details: { project: "alpha" },
        });
      }
      return {
        action: "switch",
        project: plan.project,
        before: { registeredBranch: plan.registeredBranch, actualBranch: plan.actualBranch },
        after: { registeredBranch: plan.registeredBranch, actualBranch: plan.registeredBranch },
        worktreeClean: true,
        registeredBranchExists: true,
      };
    },
  }, switchDiagnostics);
  assert.deepEqual(switched.map((entry) => [entry.project, entry.ok, entry.action]), [
    ["alpha", false, "failed"],
    ["beta", true, "switch"],
  ]);
  assert.equal(switchDiagnostics[0].code, "PROJECT_BRANCH_SWITCH_FAILED");
});

test("permission application verifies its atomic write with a stable JSON failure", () => {
  const root = temporaryRoot();
  const plan = planPermissionChanges({ root, tools: ["codex"], grants: ["/tmp/service"] });
  let verificationError;
  assert.throws(() => applyPermissionPlan(plan, {
    atomicWrite: (file, content) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content.replace("# END workspace-permissions:code-workspace", "# corrupted managed block"));
    },
  }), (error) => {
    verificationError = error;
    return error.code === "WORKSPACE_PERMISSION_VERIFY_FAILED";
  });
  assert.match(verificationError.details.remediation, /permissions apply/);

  let stdout = "";
  let stderr = "";
  const previousExitCode = process.exitCode;
  process.exitCode = 0;
  try {
    renderResult(failure(verificationError, "permissions.apply"), {
      json: true,
      stdout: { write: (value) => { stdout += value; } },
      stderr: { write: (value) => { stderr += value; } },
    });
    const envelope = JSON.parse(stdout);
    assert.equal(envelope.command, "permissions.apply");
    assert.equal(envelope.diagnostics[0].code, "WORKSPACE_PERMISSION_VERIFY_FAILED");
    assert.equal(stderr, "");
    assert.equal(process.exitCode, 1);
  } finally {
    process.exitCode = previousExitCode ?? 0;
  }
});
