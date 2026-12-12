const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { loadWorkspaceManifest, saveWorkspaceManifest, validateManifest } = require('../core/workspace-manifest');
const { resolveProjectProfile, writeProfile, profileFile, captureSources } = require('../core/project-profiles');
const { loadLocalBindings } = require('../core/local-bindings');
const { loadConfig, loadState } = require('../core/config');
const { planWorkspaceInstall, applyWorkspaceInstall } = require('../core/installer');
const cli = path.resolve(__dirname, '../../bin/code-workspace.js');
function temp() { return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'codew-profile-test-'))); }
function run(root, ...args) {
  const result = spawnSync(process.execPath, [cli, ...args, '--json'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.stderr, '', result.stderr);
  return { status: result.status, ...JSON.parse(result.stdout) };
}
function ok(root, ...args) { const result = run(root, ...args); assert.equal(result.status, 0, JSON.stringify(result)); return result; }
function init() { const root = temp(); ok(root, 'init', '--tools', 'claude,codex', '--yes'); return root; }
function repo() { const root = temp(); assert.equal(spawnSync('git', ['init', '-b', 'main'], { cwd: root }).status, 0); return root; }
function add(root, location, name = 'backend') { return ok(root, 'project', 'add', location, '--name', name, '--type', 'node', '--context', 'context', '--yes'); }
function bytes(root, file) { return fs.readFileSync(path.join(root, file), 'utf8'); }

test('profile selection is local, writes target the selected source, and other profile bindings survive', () => {
  const root = init(), repository = repo(); add(root, repository); ok(root, 'install');
  ok(root, 'profile', 'create', 'business02', '--from', 'default', '--yes');
  assert.deepEqual(ok(root, 'project', 'bind', 'backend', repository, '--yes').data.profiles, ['default', 'business02']);
  const shared = bytes(root, 'codew.json'), original = bytes(root, 'codew-projects/default.yaml');
  ok(root, 'profile', 'use', 'business02', '--yes');
  assert.equal(bytes(root, 'codew.json'), shared);
  assert.equal(loadState(root).appliedProfile, 'default');
  assert(run(root, 'doctor').diagnostics.some(entry => entry.code === 'WORKSPACE_INSTALL_REQUIRED'));
  assert.equal(spawnSync('git', ['symbolic-ref', 'HEAD', 'refs/heads/business02'], { cwd: repository }).status, 0);
  assert.notEqual(run(root, 'install').status, 0);
  ok(root, 'project', 'branch', 'accept-actual', 'backend', '--yes');
  assert.equal(resolveProjectProfile(root).projects[0].branch, 'business02');
  assert.equal(bytes(root, 'codew-projects/default.yaml'), original);
  ok(root, 'install');
  assert.equal(loadState(root).appliedProfile, 'business02');
  ok(root, 'project', 'remove', 'backend', '--yes');
  assert.equal(loadLocalBindings(root).projects.backend.location, repository);
  assert.equal(resolveProjectProfile(root, { profile: 'default' }).projects.length, 1);
  assert(fs.existsSync(repository));
});

test('all local input routes save a binding before install', () => {
  for (const mode of ['path', 'project-file', 'projects-file', 'stdin']) {
    const root = init(), location = repo();
    const project = { name: 'backend', location, branch: 'main', type: 'node', context: 'context' };
    if (mode === 'path') add(root, location);
    else if (mode === 'stdin') {
      const result = spawnSync(process.execPath, [cli, 'project', 'add', '--stdin', '--yes', '--json'], { cwd: root, encoding: 'utf8', input: JSON.stringify({ schemaVersion: 1, projects: [project] }) });
      assert.equal(result.status, 0, result.stdout + result.stderr);
    } else {
      const file = path.join(root, 'input.json'); fs.writeFileSync(file, JSON.stringify(mode === 'project-file' ? project : { projects: [project] }));
      ok(root, 'project', 'add', `--${mode}`, file, '--yes');
    }
    assert.equal(loadLocalBindings(root).projects.backend.location, location);
    assert.equal(resolveProjectProfile(root).projects[0].location, undefined);
    ok(root, 'install');
  }
});

test('unknown local selection can be repaired without reading selected projects', () => {
  const root = init(); ok(root, 'profile', 'create', 'other', '--yes'); ok(root, 'profile', 'use', 'other', '--yes');
  const manifest = loadWorkspaceManifest(root); delete manifest.projects.profiles.other; saveWorkspaceManifest(root, manifest);
  assert.equal(run(root, 'install').diagnostics[0].code, 'PROJECT_PROFILE_NOT_FOUND');
  ok(root, 'profile', 'list'); ok(root, 'language'); ok(root, 'profile', 'use', 'default', '--yes'); ok(root, 'install');
});

test('profile imports strip paths, reject conflicting bindings and preserve source files', () => {
  const root = init(), location = repo(), second = repo();
  const file = path.join(root, 'old.yaml');
  const document = projectLocation => JSON.stringify({ schemaVersion: 1, projects: [{ name: 'backend', location: projectLocation, branch: 'main', type: 'node', context: 'old' }] });
  fs.writeFileSync(file, document(location));
  ok(root, 'profile', 'import', 'old', '--file', file, '--yes');
  assert.equal(resolveProjectProfile(root, { profile: 'old' }).projects[0].location, undefined);
  assert.equal(loadLocalBindings(root).projects.backend.location, location);
  assert.equal(fs.readFileSync(file, 'utf8'), document(location));
  fs.writeFileSync(file, document(second));
  const before = captureSources(root);
  assert.equal(run(root, 'profile', 'import', 'conflict', '--file', file, '--yes').diagnostics[0].code, 'PROJECT_BINDING_CONFLICT');
  assert.deepEqual(captureSources(root), before);
  assert(!fs.existsSync(path.join(root, 'codew-projects/conflict.yaml')));
});

test('v1 stays readable during install and init explicitly migrates with backup', () => {
  const root = temp(), source = init(), location = repo();
  const manifest = loadWorkspaceManifest(source);
  manifest.schemaVersion = 1; manifest.projects = [{ name: 'backend', branch: 'main', type: 'node', context: 'old' }];
  saveWorkspaceManifest(root, manifest);
  ok(root, 'project', 'bind', 'backend', location, '--yes');
  const before = bytes(root, 'codew.json'); ok(root, 'install'); assert.equal(bytes(root, 'codew.json'), before);
  const migrated = ok(root, 'init', '--profile', 'old', '--yes');
  assert.equal(loadWorkspaceManifest(root).schemaVersion, 2);
  assert.equal(resolveProjectProfile(root).name, 'old');
  assert.equal(loadConfig(root).projects[0].location, location);
  assert.equal(JSON.parse(bytes(root, migrated.data.migration.backup))['codew.json'], before);
});

test('source pointers and cross-profile repository identities are validated', () => {
  const root = init(), manifest = loadWorkspaceManifest(root);
  for (const ref of ['../other.yaml', '/tmp/other.yaml', 'codew-projects/../other.yaml']) {
    const value = structuredClone(manifest); value.projects.profiles.default.ref = ref;
    assert.throws(() => validateManifest(value));
  }
  assert.throws(() => profileFile(root, 'codew-projects/../other.yaml'));
  const outside = temp(); fs.symlinkSync(path.join(outside, 'a.yaml'), path.join(root, 'codew-projects/link.yaml'));
  assert.throws(() => profileFile(root, 'codew-projects/link.yaml'));
  const project = { name: 'backend', branch: 'main', type: 'node', context: 'context', repository: 'git@example.com:team/backend.git' };
  writeProfile(resolveProjectProfile(root).file, [project]);
  ok(root, 'profile', 'create', 'other', '--from', 'default', '--yes');
  const file = resolveProjectProfile(root, { profile: 'other' }).file;
  writeProfile(file, [{ ...project, repository: 'https://example.com/another/backend.git' }]);
  assert.equal(run(root, 'install').diagnostics[0].code, 'PROJECT_PROFILE_REPOSITORY_CONFLICT');
});

test('non-current context does not dirty installation while current sources invalidate plans', () => {
  const root = init(), location = repo(); add(root, location);
  ok(root, 'profile', 'create', 'other', '--from', 'default', '--yes'); ok(root, 'install');
  const other = resolveProjectProfile(root, { profile: 'other' });
  writeProfile(other.file, other.projects.map(project => ({ ...project, context: 'changed inactive context' })));
  assert.equal(run(root, 'doctor').status, 0);
  const plan = planWorkspaceInstall(root);
  const current = resolveProjectProfile(root); writeProfile(current.file, current.projects.map(project => ({ ...project, context: 'changed' })));
  assert.throws(() => applyWorkspaceInstall(plan), error => error.code === 'INSTALL_PLAN_STALE');
});

test('reference files remain visible to Git while local selection is ignored', () => {
  const root = init(); spawnSync('git', ['init'], { cwd: root });
  assert.equal(spawnSync('git', ['check-ignore', 'codew-projects/default.yaml'], { cwd: root }).status, 1);
  assert.equal(spawnSync('git', ['check-ignore', '.codew/local.json'], { cwd: root }).status, 0);
});

test('failed migration restores v1 sources and leaves no new profile', async () => {
  const source = init(), root = temp();
  const manifest = { ...loadWorkspaceManifest(source), schemaVersion: 1, projects: [] };
  saveWorkspaceManifest(root, manifest);
  const before = bytes(root, 'codew.json');
  await assert.rejects(require('../core/shared-initializer').initializeSharedWorkspace(root, {
    injectFailure(stage) { if (stage === 'after-shared-configuration') throw new Error('migration failed'); },
  }), /migration failed/);
  assert.equal(bytes(root, 'codew.json'), before);
  assert(!fs.existsSync(path.join(root, 'codew-projects')));
  assert(!fs.existsSync(path.join(root, '.codew')));
});

test('project rollback restores its source without overwriting unrelated concurrent profile edits', () => {
  const root = init(), location = repo(); add(root, location);
  ok(root, 'profile', 'create', 'other', '--from', 'default', '--yes');
  const current = resolveProjectProfile(root), other = resolveProjectProfile(root, { profile: 'other' });
  const before = fs.readFileSync(current.file, 'utf8');
  const config = loadConfig(root), next = { ...config, projects: config.projects.map(project => ({ ...project, context: 'attempt' })) };
  const permissions = require('../core/permissions').planPermissionChanges({ root, tools: [], grants: [] });
  assert.throws(() => require('../core/project-configuration').applyProjectConfiguration(root, next, permissions, {
    injectFailure(stage) {
      if (stage === 'after-config-save') {
        writeProfile(other.file, other.projects.map(project => ({ ...project, context: 'external edit' })));
        throw new Error('rollback');
      }
    },
  }), /rollback/);
  assert.equal(fs.readFileSync(current.file, 'utf8'), before);
  assert.equal(resolveProjectProfile(root, { profile: 'other' }).projects[0].context, 'external edit');
});
