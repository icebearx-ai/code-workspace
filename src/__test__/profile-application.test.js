const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const yaml = require('js-yaml');
const { loadLocalBindings } = require('../core/local-bindings');
const { loadState } = require('../core/config');
const { resolveProjectProfile } = require('../core/project-profiles');

const cli = path.resolve(__dirname, '../../bin/code-workspace.js');

function temp() {
  return fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'codew-profile-apply-')));
}

function run(root, ...args) {
  const invocation = args.includes('--json') ? args : ['--json', ...args];
  const result = spawnSync(process.execPath, [cli, ...invocation], { cwd: root, encoding: 'utf8' });
  assert.equal(result.stderr, '', result.stderr);
  return { status: result.status, ...JSON.parse(result.stdout) };
}

function ok(root, ...args) {
  const result = run(root, ...args);
  assert.equal(result.status, 0, JSON.stringify(result));
  return result;
}

function git(cwd, ...args) {
  const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function repository() {
  const root = temp();
  git(root, 'init', '-b', 'main');
  fs.writeFileSync(path.join(root, 'tracked.txt'), 'initial\n');
  git(root, 'add', 'tracked.txt');
  git(root, '-c', 'user.name=Code Workspace', '-c', 'user.email=workspace@example.invalid', 'commit', '-m', 'initial');
  git(root, 'branch', 'feature/work');
  return root;
}

function initWorkspace(repo) {
  const root = temp();
  ok(root, 'init', '--tools', 'claude,codex', '--yes');
  ok(root, 'project', 'add', repo, '--name', 'backend', '--type', 'node', '--context', 'context', '--yes');
  ok(root, 'install');
  return root;
}

function setProfileBranch(root, profile, branch) {
  const file = resolveProjectProfile(root, { profile }).file;
  const document = yaml.load(fs.readFileSync(file, 'utf8'));
  document.projects = document.projects.map(project => project.name === 'backend' ? { ...project, branch } : project);
  fs.writeFileSync(file, yaml.dump(document, { lineWidth: -1, noRefs: true }));
}

test('profile apply previews, switches branches, selects the profile, installs, and is idempotent', () => {
  const repo = repository();
  const root = initWorkspace(repo);
  ok(root, 'profile', 'create', 'business02', '--from', 'default', '--yes');
  setProfileBranch(root, 'business02', 'feature/work');

  const dryRun = ok(root, 'profile', 'apply', 'business02', '--dry-run');
  assert.equal(dryRun.data.action, 'plan');
  assert.equal(dryRun.data.activeProfileApplied, false);
  assert.equal(dryRun.data.installationApplied, false);
  assert.equal(dryRun.data.installation.action, 'plan');
  assert.equal(dryRun.data.projects[0].action, 'switch');
  assert.equal(git(repo, 'branch', '--show-current'), 'main');
  assert.equal(loadLocalBindings(root).activeProfile, undefined);

  const unconfirmed = run(root, 'profile', 'apply', 'business02');
  assert.equal(unconfirmed.status, 1);
  assert.equal(unconfirmed.diagnostics[0].code, 'CLI_CONFIRMATION_REQUIRED');
  assert.equal(git(repo, 'branch', '--show-current'), 'main');
  assert.equal(loadLocalBindings(root).activeProfile, undefined);

  const applied = ok(root, 'profile', 'apply', 'business02', '--yes');
  assert.equal(applied.data.branchesVerified, true);
  assert.equal(applied.data.activeProfileApplied, true);
  assert.equal(applied.data.installationApplied, true);
  assert.deepEqual(applied.data.branchSummary, { total: 1, switched: 1, skipped: 0, acquired: 0, failed: 0 });
  assert.equal(git(repo, 'branch', '--show-current'), 'feature/work');
  assert.equal(loadLocalBindings(root).activeProfile, 'business02');
  assert.equal(loadState(root).appliedProfile, 'business02');

  const repeated = ok(root, 'profile', 'apply', 'business02', '--yes');
  assert.deepEqual(repeated.data.branchSummary, { total: 1, switched: 0, skipped: 1, acquired: 0, failed: 0 });
  assert.equal(repeated.data.installation.action, 'skip');
  assert.equal(git(repo, 'branch', '--show-current'), 'feature/work');
});

test('profile apply preflight reports every blocked project and leaves selection and branches unchanged', () => {
  const repo = repository();
  const root = initWorkspace(repo);
  ok(root, 'profile', 'create', 'business02', '--from', 'default', '--yes');
  setProfileBranch(root, 'business02', 'feature/work');
  ok(root, 'profile', 'apply', 'business02', '--yes');

  fs.writeFileSync(path.join(repo, 'dirty.txt'), 'dirty\n');
  const blocked = run(root, 'profile', 'apply', 'default', '--yes');
  assert.equal(blocked.status, 1);
  assert.equal(blocked.ok, false);
  assert.equal(blocked.data.projects[0].action, 'blocked');
  assert.equal(blocked.data.activeProfileApplied, false);
  assert.equal(blocked.data.installationApplied, false);
  assert(blocked.diagnostics.some(entry => entry.code === 'PROJECT_WORKTREE_DIRTY'));
  assert.equal(git(repo, 'branch', '--show-current'), 'feature/work');
  assert.equal(loadLocalBindings(root).activeProfile, 'business02');
});

test('profile apply blocks before branch switching when the install preview detects a conflict', () => {
  const repo = repository();
  const root = initWorkspace(repo);
  ok(root, 'profile', 'create', 'business02', '--from', 'default', '--yes');
  setProfileBranch(root, 'business02', 'feature/work');
  fs.appendFileSync(path.join(root, '.codew', 'config.yaml'), '\n# modified derived configuration\n');

  const blocked = run(root, 'profile', 'apply', 'business02', '--yes');
  assert.equal(blocked.status, 1);
  assert.equal(blocked.data.action, 'blocked');
  assert.equal(blocked.data.activeProfileApplied, false);
  assert.equal(blocked.data.installationApplied, false);
  assert.equal(git(repo, 'branch', '--show-current'), 'main');
  assert.equal(loadLocalBindings(root).activeProfile, undefined);
});

test('profile preflight provides an offline retry from the target profile without selecting it first', () => {
  const repo = repository();
  const root = initWorkspace(repo);
  ok(root, 'profile', 'create', 'business02', '--from', 'default', '--yes');
  setProfileBranch(root, 'business02', 'feature/work');
  git(repo, 'remote', 'add', 'origin', path.join(root, 'nonexistent.git'));
  git(repo, 'update-ref', 'refs/remotes/origin/feature/work', 'refs/heads/feature/work');
  git(repo, 'branch', '-D', 'feature/work');
  const lock = path.join(repo, '.git', 'index.lock');
  fs.writeFileSync(lock, 'existing lock');

  const blocked = run(root, 'profile', 'apply', 'business02', '--yes');
  assert.equal(blocked.status, 1);
  const [missing, locked] = blocked.diagnostics.filter(entry => entry.severity === 'error');
  assert.equal(missing.code, 'PROJECT_REGISTERED_BRANCH_MISSING');
  assert.equal(locked.code, 'PROJECT_GIT_INDEX_LOCKED');
  assert.equal(locked.path, lock);
  assert.equal(locked.safeToRetryAfterResolution, true);
  assert.deepEqual(blocked.data.preflight.writeScope, [{ project: 'backend', paths: [repo, path.join(repo, '.git')], requiresNetwork: false }]);
  assert.equal(loadLocalBindings(root).activeProfile, undefined);
  assert.equal(git(repo, 'branch', '--show-current'), 'main');
  git(repo, 'remote', 'set-url', 'origin', 'https://example.invalid/backend.git');
  const explicitRemote = run(root, 'profile', 'apply', 'business02', '--remote', 'origin', '--dry-run');
  assert.equal(explicitRemote.diagnostics.find(entry => entry.code === 'PROJECT_GIT_INDEX_LOCKED').authorization.requiresNetwork, true);
  fs.unlinkSync(lock);

  const { argv, command } = missing.retry;
  assert.match(command, /^codew profile apply --allow-remote /);
  const applied = run(root, ...argv);
  assert.equal(applied.status, 0, JSON.stringify(applied));
  assert.equal(applied.data.installationApplied, true);
  assert.equal(git(repo, 'branch', '--show-current'), 'feature/work');
  assert.equal(loadState(root).appliedProfile, 'business02');
});
