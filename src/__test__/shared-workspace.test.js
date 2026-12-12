const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { planWorkspaceInstall, applyWorkspaceInstall, installWorkspace } = require('../core/installer');
const { loadWorkspaceManifest, saveWorkspaceManifest, validateManifest } = require('../core/workspace-manifest');
const { loadConfig, saveConfig } = require('../core/config');
const { initializeWorkspace } = require('../core/initializer');
const { resolveProjectProfile, writeProfile } = require('../core/project-profiles');
const cli = path.resolve(__dirname, '../../bin/code-workspace.js');
const temporary = () => fs.mkdtempSync(path.join(os.tmpdir(), 'codew-shared-'));
const read = (root, file) => fs.readFileSync(path.join(root, file), 'utf8');
const json = (root, file) => JSON.parse(read(root, file));
function run(root, ...args) {
  const result = spawnSync(process.execPath, [cli, ...args, '--json'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.stderr, '', result.stderr);
  return { status: result.status, ...JSON.parse(result.stdout) };
}
function ok(root, ...args) { const result = run(root, ...args); assert.equal(result.status, 0, JSON.stringify(result)); return result; }
function init(root, ...args) { return ok(root, 'init', '--yes', '--tools', 'claude,codex', ...args); }
function project(parent, name) {
  const root = path.join(parent, name); fs.mkdirSync(root);
  const result = spawnSync('git', ['init', '-b', 'main'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return fs.realpathSync(root);
}
function copySources(source, target) {
  fs.copyFileSync(path.join(source, 'codew.json'), path.join(target, 'codew.json'));
  fs.copyFileSync(path.join(source, '.gitignore'), path.join(target, '.gitignore'));
  if (fs.existsSync(path.join(source, 'codew-projects'))) fs.cpSync(path.join(source, 'codew-projects'), path.join(target, 'codew-projects'), { recursive: true });
}
function snapshot(root) {
  const entries = {};
  function walk(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(file);
      else entries[path.relative(root, file)] = fs.readFileSync(file).toString('base64');
    }
  }
  walk(root); return entries;
}

test('team clone, bind, install, language pull and repeat install preserve shared declarations', () => {
  const a = temporary(), b = temporary(), repos = temporary();
  init(a, '--workspace-name', 'shared-team', '--language', 'zh-CN');
  const projectA = project(repos, 'a'), projectB = project(repos, 'b');
  ok(a, 'project', 'add', projectA, '--name', 'backend', '--type', 'node', '--context', 'shared context', '--yes');
  assert.equal(resolveProjectProfile(a).projects[0].location, undefined);
  copySources(a, b);
  const missing = run(b, 'install');
  assert.equal(missing.diagnostics[0].code, 'PROJECT_BINDING_MISSING');
  assert.equal(fs.existsSync(path.join(b, '.codew')), false);
  assert.equal(ok(b, 'project', 'list').data.projects[0].location, null);
  const declaration = read(b, 'codew.json');
  ok(b, 'project', 'bind', 'backend', projectB, '--yes');
  ok(b, 'install');
  assert.equal(read(b, 'codew.json'), declaration);
  assert.equal(loadConfig(b).workspace.uuid, loadConfig(a).workspace.uuid);
  assert.equal(loadConfig(b).projects[0].location, projectB);
  assert.deepEqual(json(b, '.claude/settings.local.json').permissions.additionalDirectories, [projectB]);
  ok(b, 'doctor');
  init(a, '--language', 'en-US');
  copySources(a, b);
  assert(run(b, 'doctor').diagnostics.some((entry) => entry.code === 'WORKSPACE_INSTALL_REQUIRED'));
  ok(b, 'install');
  assert.equal(loadConfig(b).workspace.language, 'en-US');
  assert.equal(read(b, 'USER_GUIDE.md'), read(a, 'USER_GUIDE.md'));
  const before = snapshot(b);
  const time = fs.statSync(path.join(b, '.codew/state.json')).mtimeMs;
  assert.equal(ok(b, 'install').data.files.length, 0);
  assert.deepEqual(snapshot(b), before);
  assert.equal(fs.statSync(path.join(b, '.codew/state.json')).mtimeMs, time);
});

test('install rejects configuration options, exact version mismatches and missing declarations without writes', () => {
  const root = temporary();
  assert.equal(run(root, 'install').diagnostics[0].code, 'WORKSPACE_MANIFEST_MISSING');
  assert.deepEqual(fs.readdirSync(root), []);
  init(root);
  for (const option of ['--language', '--tools', '--workspace-name']) assert.equal(run(root, 'install', option, 'x').diagnostics[0].code, 'CLI_UNKNOWN_OPTION');
  const manifest = loadWorkspaceManifest(root);
  manifest.codewVersion = manifest.codewVersion === '0.0.0' ? '0.0.1' : '0.0.0';
  saveWorkspaceManifest(root, manifest);
  const before = snapshot(root);
  assert.equal(run(root, 'install', '--force').diagnostics[0].code, 'CODEW_VERSION_MISMATCH');
  assert.deepEqual(snapshot(root), before);
});

test('init saves edited configuration on install conflict and install force can retry owned files', () => {
  const root = temporary(); init(root);
  fs.appendFileSync(path.join(root, 'USER_GUIDE.md'), '\ncustom\n');
  const result = run(root, 'init', '--language', 'en-US', '--yes');
  assert.equal(result.status, 1);
  assert.equal(result.diagnostics[0].configurationSaved, true);
  assert.match(result.diagnostics[0].message, /Configuration saved to codew.json; local installation is incomplete/);
  assert.equal(result.diagnostics[0].installationApplied, false);
  assert.equal(json(root, 'codew.json').workspace.language, 'en-US');
  assert(read(root, 'USER_GUIDE.md').endsWith('custom\n'));
  ok(root, 'install', '--force');
  assert(!read(root, 'USER_GUIDE.md').endsWith('custom\n'));
});

test('dry-run, missing-file repair and all-tool removal use the same managed plan', () => {
  const root = temporary(); ok(root, 'init', '--tools', 'all', '--yes');
  const before = snapshot(root);
  fs.unlinkSync(path.join(root, '.cursor/skills/codew-add-projects/SKILL.md'));
  const deleted = snapshot(root);
  const plan = ok(root, 'install', '--dry-run');
  assert(plan.data.files.some((entry) => entry.target === '.cursor/skills/codew-add-projects/SKILL.md'));
  assert.deepEqual(snapshot(root), deleted);
  ok(root, 'install'); assert.deepEqual(snapshot(root), before);
  const manifest = loadWorkspaceManifest(root); manifest.tools = []; saveWorkspaceManifest(root, manifest);
  ok(root, 'install');
  assert.equal(fs.existsSync(path.join(root, '.cursor/skills/codew-add-projects/SKILL.md')), false);
  assert.equal(fs.existsSync(path.join(root, '.claude/settings.local.json')), false);
  assert.deepEqual(json(root, '.codew/state.json').tools, []);
});

test('install rollback covers distributed skills, hooks, projection and state', async () => {
  for (const stage of ['after-managed', 'after-hook', 'after-projection', 'before-state', 'after-state']) {
    const root = temporary(); init(root);
    const manifest = loadWorkspaceManifest(root); manifest.tools.push('cursor'); manifest.workspace.language = 'en-US'; saveWorkspaceManifest(root, manifest);
    const before = snapshot(root);
    await assert.rejects(installWorkspace(root, { injectFailure: (current) => { if (current === stage) throw new Error(stage); } }), new RegExp(stage));
    assert.deepEqual(snapshot(root), before, stage);
    await installWorkspace(root);
  }
});

test('CLI reference resources install for every adapter with working links and managed ownership', () => {
  const { ADAPTERS } = require('../core/command-adapters');
  const root = temporary(); ok(root, 'init', '--tools', 'all', '--yes');
  const state = json(root, '.codew/state.json');
  for (const adapter of ADAPTERS.values()) {
    const directory = `${adapter.skillsDir}/code-workspace-cli`;
    const entry = read(root, `${directory}/SKILL.md`);
    const links = [...entry.matchAll(/\]\((references\/[^)]+)\)/g)].map((match) => match[1]);
    assert.equal(links.length, 2);
    for (const resource of ['SKILL.md', 'agents/openai.yaml', ...links]) {
      const target = `${directory}/${resource}`;
      assert.equal(read(root, target), fs.readFileSync(path.resolve(__dirname, '../../artifacts/templates/agent/code-workspace-cli', resource), 'utf8'));
      assert(state.managedFiles[target]?.installedSha256, target);
      assert(!read(root, '.gitignore').includes(target), target);
    }
    const metadata = require('js-yaml').load(read(root, `${directory}/agents/openai.yaml`));
    assert.notEqual(metadata.policy?.allow_implicit_invocation, false);
    const addMetadata = require('js-yaml').load(read(root, `${adapter.skillsDir}/codew-add-projects/agents/openai.yaml`));
    assert.equal(addMetadata.policy.allow_implicit_invocation, true);
  }
  const before = snapshot(root);
  assert.equal(ok(root, 'install').data.files.length, 0);
  assert.deepEqual(snapshot(root), before);
});

test('CLI reference repair, update and tool removal preserve ownership and dry-run semantics', () => {
  const root = temporary(); ok(root, 'init', '--tools', 'all', '--yes');
  const target = '.cursor/skills/code-workspace-cli/references/commands.md';
  const original = read(root, target);
  fs.unlinkSync(path.join(root, target));
  const missing = snapshot(root);
  assert(ok(root, 'install', '--dry-run').data.files.some((entry) => entry.target === target));
  assert.deepEqual(snapshot(root), missing);
  ok(root, 'install'); assert.equal(read(root, target), original);

  // A previous installed version is upgraded through its recorded checksum.
  const old = 'previous managed command reference\n';
  fs.writeFileSync(path.join(root, target), old);
  const state = json(root, '.codew/state.json');
  state.managedFiles[target].installedSha256 = require('../core/fs').sha256(old);
  fs.writeFileSync(path.join(root, '.codew/state.json'), JSON.stringify(state));
  ok(root, 'install'); assert.equal(read(root, target), original);

  fs.appendFileSync(path.join(root, target), '\nuser edit\n');
  const edited = snapshot(root);
  for (const flags of [[], ['--dry-run']]) {
    assert.equal(run(root, 'install', ...flags).diagnostics[0].code, 'MANAGED_FILE_UNKNOWN');
    assert.deepEqual(snapshot(root), edited);
  }
  fs.writeFileSync(path.join(root, target), original);
  const custom = path.join(root, '.cursor/skills/custom/SKILL.md');
  fs.mkdirSync(path.dirname(custom), { recursive: true }); fs.writeFileSync(custom, 'user skill');
  const manifest = loadWorkspaceManifest(root); manifest.tools = ['codex']; saveWorkspaceManifest(root, manifest);
  ok(root, 'install');
  assert(!fs.existsSync(path.join(root, target)));
  assert(!fs.existsSync(path.join(root, '.cursor/skills/code-workspace-cli/SKILL.md')));
  assert(!json(root, '.codew/state.json').managedFiles[target]);
  assert.equal(fs.readFileSync(custom, 'utf8'), 'user skill');
  assert.equal(read(root, '.codex/skills/code-workspace-cli/references/commands.md'), original);
});

test('obsolete CLI references are removed only from safe owned paths', () => {
  const { expandedManifest, planAllManagedFiles, safeOwnedTarget } = require('../core/managed-plan');
  const { loadManagedManifest } = require('../core/managed-files');
  const root = temporary(); init(root);
  const target = '.codex/skills/code-workspace-cli/references/obsolete.md';
  const file = path.join(root, target); fs.writeFileSync(file, 'old reference');
  const state = json(root, '.codew/state.json');
  state.managedFiles[target] = { installedSha256: require('../core/fs').sha256('old reference') };
  fs.writeFileSync(path.join(root, '.codew/state.json'), JSON.stringify(state));
  const manifest = expandedManifest(loadManagedManifest());
  assert(planAllManagedFiles(root, manifest, ['claude', 'codex']).plans.some((entry) => entry.entry.target === target && entry.action === 'remove'));
  fs.appendFileSync(file, 'edited');
  assert.throws(() => planAllManagedFiles(root, manifest, ['claude', 'codex']), (error) => error.code === 'MANAGED_FILE_UNKNOWN');
  for (const unsafe of ['.codex/skills/custom/references/commands.md', '.codex/skills/code-workspace-cli/references/../outside.md']) assert.equal(safeOwnedTarget(unsafe), false);
});

test('legacy initialization tracks complete skill resources and rolls them back on failure', async () => {
  const root = temporary();
  await assert.rejects(initializeWorkspace(root, {
    tools: ['cursor'],
    injectFailure(stage) { if (stage === 'distribute-agent-skills') throw new Error('injected skill failure'); },
  }), /injected skill failure/);
  assert.deepEqual(snapshot(root), {});
  await initializeWorkspace(root, { tools: ['cursor'] });
  const target = '.cursor/skills/code-workspace-cli/references/commands.md';
  assert(json(root, '.codew/state.json').managedFiles[target]?.installedSha256);
  fs.appendFileSync(path.join(root, target), '\nuser changes\n');
  const before = snapshot(root);
  await assert.rejects(initializeWorkspace(root, { tools: ['cursor'] }), /unknown changes/);
  assert.deepEqual(snapshot(root), before);
});

test('installation refuses stale plans and preserves newer shared input', () => {
  const root = temporary(); init(root);
  const plan = planWorkspaceInstall(root);
  const manifest = loadWorkspaceManifest(root); manifest.workspace.name = 'newer'; saveWorkspaceManifest(root, manifest);
  const before = snapshot(root);
  assert.throws(() => applyWorkspaceInstall(plan), (error) => error.code === 'INSTALL_PLAN_STALE');
  assert.deepEqual(snapshot(root), before);
});

test('legacy init migrates a custom project reference with backup and stable identity', async () => {
  const root = temporary(), repos = temporary(), repo = project(repos, 'backend');
  await initializeWorkspace(root, { tools: [], workspaceName: 'legacy', language: 'en-US' });
  const config = loadConfig(root);
  config.projects.push({ name: 'backend', location: repo, branch: 'main', type: 'node', context: 'legacy context', allowUpdateLatest: false });
  saveConfig(root, config, { ref: 'team-projects.yaml' });
  const original = read(root, '.codew/team-projects.yaml');
  const result = ok(root, 'init', '--yes');
  assert.equal(result.data.migration.action, 'migrate');
  assert.equal(json(root, 'codew.json').workspace.uuid, config.workspace.uuid);
  assert.equal(json(root, 'codew.json').workspace.language, 'en-US');
  assert.equal(resolveProjectProfile(root).projects[0].allowUpdateLatest, false);
  assert.equal(json(root, '.codew/local.json').projects.backend.location, repo);
  assert.equal(json(root, result.data.migration.backup)['.codew/team-projects.yaml'], original);
  ok(root, 'install');
});

test('derived YAML edits are reported instead of overwriting the shared source', () => {
  const root = temporary(); init(root);
  fs.appendFileSync(path.join(root, '.codew/config-projects.yaml'), '\n# manual\n');
  const before = snapshot(root);
  assert(run(root, 'doctor').diagnostics.some((entry) => entry.code === 'GENERATED_CONFIG_MODIFIED'));
  assert.equal(run(root, 'install').diagnostics[0].code, 'GENERATED_CONFIG_MODIFIED');
  assert.deepEqual(snapshot(root), before);
});

test('targeted project operations work before install while another shared project is unbound', () => {
  const root = temporary(), repos = temporary(), repo = project(repos, 'bound'); init(root);
  const manifest = loadWorkspaceManifest(root);
  writeProfile(resolveProjectProfile(root).file, ['a', 'b'].map((name) => ({ name, branch: 'main', type: 'node', context: name })));
  ok(root, 'project', 'bind', 'a', repo, '--yes');
  ok(root, 'project', 'verify', 'a');
  ok(root, 'permissions', 'apply', 'a', '--yes');
  assert.equal(run(root, 'install').diagnostics[0].code, 'PROJECT_BINDING_MISSING');
  ok(root, 'project', 'remove', 'b', '--yes');
  ok(root, 'install');
});

test('accept-actual writes the shared branch and removing a project removes its binding', () => {
  const root = temporary(), repos = temporary(), repo = project(repos, 'backend'); init(root);
  ok(root, 'project', 'add', repo, '--name', 'backend', '--type', 'node', '--context', 'context', '--yes');
  assert.equal(spawnSync('git', ['symbolic-ref', 'HEAD', 'refs/heads/feature'], { cwd: repo }).status, 0);
  ok(root, 'project', 'branch', 'accept-actual', 'backend', '--yes');
  assert.equal(resolveProjectProfile(root).projects[0].branch, 'feature');
  ok(root, 'project', 'remove', 'backend', '--yes');
  assert.deepEqual(resolveProjectProfile(root).projects, []);
  assert.deepEqual(json(root, '.codew/local.json').projects, {});
});

test('update is an installation alias but rejects configuration editing options', () => {
  const root = temporary(); init(root);
  const before = read(root, 'codew.json');
  const result = ok(root, 'update');
  assert(result.diagnostics.some((entry) => entry.code === 'COMMAND_DEPRECATED'));
  assert.equal(run(root, 'update', '--language', 'en-US').diagnostics[0].code, 'UPDATE_OPTIONS_DEPRECATED');
  assert.equal(read(root, 'codew.json'), before);
});

test('only root local state is ignored while generated files and Agent configuration remain visible', () => {
  const root = temporary();
  fs.mkdirSync(path.join(root, '.codex'));
  fs.writeFileSync(path.join(root, '.codex/config.toml'), 'model = "custom"\n');
  init(root);
  assert.equal(spawnSync('git', ['init'], { cwd: root }).status, 0);
  const ignored = (file) => spawnSync('git', ['-c', 'core.excludesFile=/dev/null', 'check-ignore', file], { cwd: root }).status === 0;
  assert(!ignored('USER_GUIDE.md'));
  assert(ignored('.codew/state.json'));
  assert(ignored('.codew/local.json'));
  assert(!ignored('nested/.codew/state.json'));
  assert(!ignored('.claude/settings.local.json'));
  assert(!ignored('codew.json'));
  assert(!ignored('.codex/config.toml'));
  assert(!ignored('AGENTS.md'));
  assert(!ignored('.codex/skills/custom/SKILL.md'));
  assert(!ignored('.codex/skills/codew-add-projects/SKILL.md'));
});

test('init narrows the old managed ignore block and preserves user rules on repeated runs', () => {
  const root = temporary(); init(root);
  const before = '# User rules\n/dist/\n/.codex/config.toml\n\n';
  const after = '\n# More user rules\n/.claude/settings.local.json\n';
  fs.writeFileSync(path.join(root, '.gitignore'), `${before}# BEGIN codew generated files\n/.codew/\n/USER_GUIDE.md\n/.codex/config.toml\n/.claude/settings.local.json\n/.codex/skills/codew-add-projects/SKILL.md\n# END codew generated files\n${after}`);
  init(root);
  const expected = `${before}# BEGIN codew generated files\n/.codew/\n# END codew generated files\n${after}`;
  assert.equal(read(root, '.gitignore'), expected);
  init(root);
  assert.equal(read(root, '.gitignore'), expected);
});

test('shared schema rejects absolute locations, unknown keys and invalid bindings', () => {
  const root = temporary(); init(root);
  const manifest = loadWorkspaceManifest(root);
  assert.throws(() => validateManifest({ ...manifest, extra: true }), (error) => error.code === 'WORKSPACE_MANIFEST_INVALID');
  assert.throws(() => validateManifest({ ...manifest, projects: [{ name: 'a', branch: 'main', type: 'node', context: 'x', location: '/tmp/a' }] }), (error) => error.code === 'WORKSPACE_MANIFEST_INVALID');
  fs.writeFileSync(path.join(root, '.codew/local.json'), JSON.stringify({ schemaVersion: 1, projects: { a: { location: '../a' } } }));
  assert.equal(run(root, 'install').diagnostics[0].code, 'LOCAL_BINDINGS_INVALID');
});

test('configuration formatting does not invalidate the applied digest', () => {
  const root = temporary(); init(root);
  const value = json(root, 'codew.json');
  fs.writeFileSync(path.join(root, 'codew.json'), JSON.stringify(Object.fromEntries(Object.entries(value).reverse())));
  ok(root, 'doctor');
  const before = snapshot(root);
  ok(root, 'install');
  assert.deepEqual(snapshot(root), before);
});

test('a project mutation refuses newer configuration without overwriting it', () => {
  const root = temporary(); init(root);
  const { applyProjectConfiguration } = require('../core/project-configuration');
  const original = loadConfig(root);
  const declaration = loadWorkspaceManifest(root); declaration.workspace.name = 'changed elsewhere'; saveWorkspaceManifest(root, declaration);
  const before = snapshot(root);
  assert.throws(() => applyProjectConfiguration(root, original, { plans: [], targets: [] }, { expectedConfig: original }), (error) => error.code === 'PROJECT_CONFIGURATION_CONFLICT');
  assert.deepEqual(snapshot(root), before);
});

test('project write rollback restores the shared declaration, bindings, projections and permissions', () => {
  const root = temporary(), repos = temporary(), repo = project(repos, 'backend'); init(root);
  const { applyProjectConfiguration } = require('../core/project-configuration');
  const { planPermissionChanges } = require('../core/permissions');
  const current = loadConfig(root);
  const next = { ...current, projects: [{ name: 'backend', location: repo, branch: 'main', type: 'node', context: 'context' }] };
  const plan = planPermissionChanges({ root, tools: ['claude', 'codex'], grants: [repo] });
  const before = snapshot(root);
  assert.throws(() => applyProjectConfiguration(root, next, plan, { expectedConfig: current, injectFailure: (stage) => { if (stage === 'after-permissions-sync') throw new Error('injected'); } }), /rolled back/);
  assert.deepEqual(snapshot(root), before);
});

test('install and project writes share the workspace lock and can retry after release', async () => {
  const { acquireInitLock } = require('../core/init-lock');
  const root = temporary(); init(root);
  const before = snapshot(root);
  const release = await acquireInitLock(root);
  try {
    assert.equal(run(root, 'install').diagnostics[0].code, 'INIT_ALREADY_RUNNING');
    assert.equal(run(root, 'project', 'remove', 'any', '--yes').diagnostics[0].code, 'INIT_ALREADY_RUNNING');
    assert.deepEqual(snapshot(root), before);
  } finally { await release(); }
  const declaration = loadWorkspaceManifest(root); declaration.workspace.language = 'en-US'; saveWorkspaceManifest(root, declaration);
  assert.equal(ok(root, 'install').data.language, 'en-US');
  ok(root, 'doctor');
});

test('tracked local state is reported but shared generated files are allowed without modifying the Git index', () => {
  const root = temporary(); init(root);
  assert.equal(spawnSync('git', ['init'], { cwd: root }).status, 0);
  assert.equal(spawnSync('git', ['add', '-f', 'USER_GUIDE.md'], { cwd: root }).status, 0);
  assert(!ok(root, 'install').diagnostics.some((entry) => entry.code === 'GENERATED_FILES_TRACKED'));
  assert.equal(spawnSync('git', ['add', '-f', '.codew/local.json'], { cwd: root }).status, 0);
  const index = fs.readFileSync(path.join(root, '.git/index'));
  const output = ok(root, 'install');
  assert.deepEqual(output.diagnostics.find((entry) => entry.code === 'GENERATED_FILES_TRACKED')?.files, ['.codew/local.json']);
  assert.deepEqual(fs.readFileSync(path.join(root, '.git/index')), index);
});

test('force does not overwrite unowned files or traverse a generated-directory symlink', () => {
  const root = temporary(), source = temporary(); init(source);
  copySources(source, root);
  fs.writeFileSync(path.join(root, 'USER_GUIDE.md'), 'user owned guide');
  assert.equal(run(root, 'install', '--force').diagnostics[0].code, 'MANAGED_FILE_UNKNOWN');
  assert.equal(read(root, 'USER_GUIDE.md'), 'user owned guide');
  fs.unlinkSync(path.join(root, 'USER_GUIDE.md'));
  const outside = temporary();
  fs.symlinkSync(outside, path.join(root, '.codex'));
  assert.equal(run(root, 'install', '--force').diagnostics[0].code, 'INSTALL_TARGET_INVALID');
  assert.deepEqual(fs.readdirSync(outside), []);
});
