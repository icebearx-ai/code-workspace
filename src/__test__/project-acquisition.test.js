const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { resolveProjectProfile, writeProfile } = require('../core/project-profiles');
const { loadLocalBindings } = require('../core/local-bindings');
const { installWorkspace } = require('../core/installer');
const { acquireProject, cloneTarget, planProjectAcquisition } = require('../core/project-acquisition');
const { loadConfig } = require('../core/config');
const cli = path.resolve(__dirname, '../../bin/code-workspace.js');
const temp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'codew-acquire-test-')));
function git(root, ...args) { const result = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8' }); assert.equal(result.status, 0, result.stderr); return result.stdout.trim(); }
function fixture() {
  const parent = temp(), root = path.join(parent, 'workspace'), seed = path.join(parent, 'seed'), remotes = path.join(parent, 'remotes');
  fs.mkdirSync(root); fs.mkdirSync(seed); fs.mkdirSync(remotes);
  git(seed, 'init', '-b', 'main'); fs.writeFileSync(path.join(seed, 'readme.txt'), 'test\n'); git(seed, 'add', '.'); git(seed, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'initial'); git(seed, 'branch', 'business02');
  git(parent, 'clone', '--bare', seed, path.join(remotes, 'backend.git'));
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: `url.${remotes}/.insteadOf`, GIT_CONFIG_VALUE_0: 'https://codew.test/' };
  const run = (...args) => {
    const result = spawnSync(process.execPath, [cli, ...args, '--json'], { cwd: root, env, encoding: 'utf8' });
    assert.equal(result.stderr, '', result.stderr);
    return { status: result.status, ...JSON.parse(result.stdout) };
  };
  const ok = (...args) => { const result = run(...args); assert.equal(result.status, 0, JSON.stringify(result)); return result; };
  ok('init', '--tools', 'claude,codex', '--yes');
  const project = { name: 'backend', repository: 'https://codew.test/backend.git', branch: 'main', type: 'node', context: 'backend' };
  const declare = (projects = [project]) => writeProfile(resolveProjectProfile(root).file, projects);
  const clone = async (url, branch, destination) => {
    const result = spawnSync('git', ['clone', '--branch', branch, '--', url, destination], { env, encoding: 'utf8' });
    if (result.status !== 0) throw new Error('test clone failed');
  };
  return { root, parent, seed, env, run, ok, project, declare, clone };
}
function snapshot(directory) {
  if (!fs.existsSync(directory)) return null;
  return Object.fromEntries(fs.readdirSync(directory, { recursive: true }).sort().map(relative => {
    const file = path.join(directory, relative); return [relative, fs.lstatSync(file).isDirectory() ? 'directory' : require('node:crypto').createHash('sha256').update(fs.readFileSync(file)).digest('hex')];
  }));
}

test('dry-run plans sibling clones without writes; install acquires and repeat install preserves work', () => {
  const f = fixture(); f.declare();
  const before = snapshot(f.root), target = cloneTarget(f.root, 'backend');
  const plan = f.ok('install', '--dry-run');
  assert.equal(plan.data.projects[0].target, target); assert.equal(plan.data.projects[0].remoteVerified, false);
  assert.deepEqual(snapshot(f.root), before); assert(!fs.existsSync(path.dirname(target)));
  f.ok('install'); assert.equal(loadLocalBindings(f.root).projects.backend.location, target);
  assert.equal(git(target, 'branch', '--show-current'), 'main');
  const declaration = fs.readFileSync(resolveProjectProfile(f.root).file, 'utf8');
  fs.appendFileSync(path.join(target, 'readme.txt'), 'local work\n');
  const head = git(target, 'rev-parse', 'HEAD'), installed = snapshot(f.root);
  f.ok('install'); assert.equal(git(target, 'rev-parse', 'HEAD'), head);
  assert(fs.readFileSync(path.join(target, 'readme.txt'), 'utf8').includes('local work'));
  assert.equal(fs.readFileSync(resolveProjectProfile(f.root).file, 'utf8'), declaration);
  assert.deepEqual(snapshot(f.root), installed);
});

test('remote add and batch JSON obtain a directory then register only the current profile', () => {
  const f = fixture(); f.ok('profile', 'create', 'business02', '--yes'); f.ok('profile', 'use', 'business02', '--yes');
  f.ok('project', 'add', f.project.repository, '--name', 'backend', '--branch', 'business02', '--type', 'node', '--context', 'remote backend', '--yes');
  assert.equal(resolveProjectProfile(f.root).projects[0].branch, 'business02');
  assert.deepEqual(resolveProjectProfile(f.root, { profile: 'default' }).projects, []);
  f.ok('install');
  const file = path.join(f.root, 'batch.json'); fs.writeFileSync(file, JSON.stringify({ projects: [{ ...f.project, name: 'other' }] }));
  f.ok('project', 'add', '--projects-file', file, '--yes');
  assert(loadLocalBindings(f.root).projects.other);
});

test('explicit local bindings take precedence, and stale or occupied targets never get overwritten', () => {
  const f = fixture(); f.declare();
  f.ok('project', 'bind', 'backend', f.seed, '--yes'); f.ok('install');
  assert(!fs.existsSync(path.dirname(cloneTarget(f.root, 'backend'))));
  fs.renameSync(f.seed, `${f.seed}-moved`);
  assert.notEqual(f.run('install', '--force').status, 0);
  const g = fixture(); g.declare(); const target = cloneTarget(g.root, 'backend'); fs.mkdirSync(target, { recursive: true });
  assert.equal(g.run('install', '--force').diagnostics[0].code, 'PROJECT_CLONE_TARGET_EXISTS'); assert.deepEqual(fs.readdirSync(target), []);
});

test('static missing bindings block all clones; wrong remote branch fails without registration', () => {
  const f = fixture(); f.declare([f.project, { name: 'local', branch: 'main', type: 'node', context: 'local' }]);
  assert.equal(f.run('install').diagnostics[0].code, 'PROJECT_BINDING_MISSING');
  assert(!fs.existsSync(path.dirname(cloneTarget(f.root, 'backend'))));
  f.declare([{ ...f.project, branch: 'missing' }]);
  assert.equal(f.run('install').diagnostics[0].code, 'PROJECT_CLONE_FAILED');
  assert.deepEqual(loadLocalBindings(f.root).projects, {});
});

test('successful acquisition checkpoints survive later failure and resume after promotion interruption', async () => {
  const f = fixture(); f.declare([f.project, { ...f.project, name: 'other', repository: 'https://codew.test/missing.git' }]);
  const result = f.run('install'); assert.equal(result.status, 1); assert(loadLocalBindings(f.root).projects.backend);
  assert(result.diagnostics[0].effects.retained.some(entry => entry.project === 'backend'));
  f.declare([f.project]); f.ok('install');
  const g = fixture(); g.declare();
  await assert.rejects(installWorkspace(g.root, { cloneRepository: g.clone, injectFailure(stage) { if (stage === 'after-promotion') throw new Error('interrupted'); } }), /interrupted/);
  assert.deepEqual(loadLocalBindings(g.root).projects, {});
  assert(fs.existsSync(cloneTarget(g.root, 'backend')));
  g.ok('install'); assert(loadLocalBindings(g.root).projects.backend);
});

test('artifact rollback retains repositories and bindings without updating installed state', async () => {
  const f = fixture(); f.declare(); const state = fs.readFileSync(path.join(f.root, '.codew/state.json'), 'utf8');
  const progress = [];
  await assert.rejects(installWorkspace(f.root, { onProgress: event => progress.push(event), cloneRepository: f.clone, injectFailure(stage) { if (stage === 'after-projection') throw new Error('projection failed'); } }), /projection failed/);
  assert.equal(progress.at(-1).stage, 'rollback');
  assert(!progress.some(event => event.stage === 'saving'));
  assert(loadLocalBindings(f.root).projects.backend);
  assert.equal(fs.readFileSync(path.join(f.root, '.codew/state.json'), 'utf8'), state);
  f.ok('install');
});

test('install reports acquisition before waiting, counts only completed bindings and reports reuse', async () => {
  const f = fixture(); f.declare();
  const events = [];
  const onProgress = event => events.push(event);
  await installWorkspace(f.root, { dryRun: true, onProgress });
  assert.deepEqual(events.map(event => event.stage), ['locking', 'planning']);
  events.length = 0;
  await installWorkspace(f.root, { onProgress, cloneRepository: async (...args) => {
    assert.deepEqual(events.at(-1), { stage: 'projects', completed: 0, total: 1, reused: 0, project: 'backend', action: 'clone' });
    assert.deepEqual(loadLocalBindings(f.root).projects, {});
    await new Promise(resolve => setImmediate(resolve));
    await f.clone(...args);
  } });
  assert(events.some(event => event.stage === 'projects' && event.completed === 1 && event.reused === 0));
  assert.deepEqual(events.slice(-4).map(event => event.stage), ['replanning', 'applying', 'verifying', 'saving']);
  events.length = 0;
  await installWorkspace(f.root, { onProgress });
  assert.deepEqual(events.find(event => event.stage === 'projects'), { stage: 'projects', completed: 1, total: 1, reused: 1 });
  assert(!events.some(event => event.project));
});

test('failed remote batch add leaves no partial declarations and reuses verified retained clones', () => {
  const f = fixture(); const file = path.join(f.root, 'batch.json');
  fs.writeFileSync(file, JSON.stringify({ projects: [f.project, { ...f.project, name: 'other', repository: 'https://codew.test/missing.git' }] }));
  assert.equal(f.run('project', 'add', '--projects-file', file, '--yes').status, 1);
  assert.deepEqual(resolveProjectProfile(f.root).projects, []); assert.deepEqual(loadLocalBindings(f.root).projects, {});
  assert(fs.existsSync(cloneTarget(f.root, 'backend')));
  fs.writeFileSync(file, JSON.stringify({ projects: [f.project, { ...f.project, name: 'other' }] }));
  f.ok('project', 'add', '--projects-file', file, '--yes'); f.ok('install');
});

test('repository selection handles missing and ambiguous remotes and supports explicit source repair', () => {
  const f = fixture();
  f.ok('project', 'add', f.seed, '--name', 'backend', '--type', 'node', '--context', 'local', '--yes');
  assert.equal(resolveProjectProfile(f.root).projects[0].repository, undefined);
  f.ok('project', 'repository', 'set', 'backend', f.project.repository, '--yes');
  assert.equal(git(f.seed, 'remote'), '');
  const g = fixture(); git(g.seed, 'remote', 'add', 'origin', 'https://example.com/upstream.git'); git(g.seed, 'remote', 'add', 'fork', 'git@example.com:personal/fork.git');
  const args = ['project', 'add', g.seed, '--name', 'backend', '--type', 'node', '--context', 'local', '--yes'];
  assert.equal(g.run(...args).diagnostics[0].code, 'PROJECT_REMOTE_AMBIGUOUS');
  g.ok(...args, '--remote', 'origin'); assert.equal(resolveProjectProfile(g.root).projects[0].repository, 'https://example.com/upstream.git');
});

test('clone path validation rejects nested bindings, symlinks, case collisions and unsafe directory names', () => {
  const f = fixture();
  for (const name of ['../escape', 'CON', 'backend.', 'a/b']) assert.throws(() => cloneTarget(f.root, name));
  f.declare(); const target = cloneTarget(f.root, 'backend');
  fs.symlinkSync(temp(), path.dirname(target));
  assert.equal(f.run('install').diagnostics[0].code, 'PROJECT_ACQUISITION_PATH_INVALID');
  const g = fixture(); const nested = path.join(g.root, 'nested'); fs.mkdirSync(nested); git(nested, 'init', '-b', 'main');
  assert.notEqual(g.run('project', 'add', nested, '--name', 'nested', '--type', 'node', '--context', 'nested', '--yes').status, 0);
});

test('target acquisition lock rejects concurrent writers', async () => {
  const f = fixture(); f.declare();
  const plan = planProjectAcquisition(f.root, loadConfig(f.root));
  const release = await require('../core/init-lock').acquireInitLock(plan.plans[0].target);
  try { await assert.rejects(acquireProject(f.root, plan.plans[0], { cloneRepository: f.clone }), error => error.code === 'INIT_ALREADY_RUNNING'); }
  finally { await release(); }
  assert(!fs.existsSync(plan.plans[0].target));
});

test('two members restore shared sources and select different businesses without shared edits', () => {
  const f = fixture(); f.declare();
  f.ok('profile', 'create', 'business02', '--from', 'default', '--yes');
  writeProfile(resolveProjectProfile(f.root, { profile: 'business02' }).file, [{ ...f.project, branch: 'business02', context: 'second business' }]);
  const second = path.join(f.parent, 'member-two'); fs.mkdirSync(second);
  fs.copyFileSync(path.join(f.root, 'codew.json'), path.join(second, 'codew.json'));
  fs.cpSync(path.join(f.root, 'codew-projects'), path.join(second, 'codew-projects'), { recursive: true });
  const run = (...args) => {
    const result = spawnSync(process.execPath, [cli, ...args, '--json'], { cwd: second, env: f.env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stdout + result.stderr); return JSON.parse(result.stdout);
  };
  const shared = snapshot(path.join(second, 'codew-projects'));
  f.ok('install'); run('profile', 'use', 'business02', '--yes'); run('install');
  const firstLocation = loadLocalBindings(f.root).projects.backend.location, secondLocation = loadLocalBindings(second).projects.backend.location;
  assert.notEqual(firstLocation, secondLocation);
  assert.equal(git(firstLocation, 'branch', '--show-current'), 'main');
  assert.equal(git(secondLocation, 'branch', '--show-current'), 'business02');
  assert.deepEqual(snapshot(path.join(second, 'codew-projects')), shared);
  f.ok('profile', 'use', 'business02', '--yes');
  fs.writeFileSync(path.join(firstLocation, 'readme.txt'), 'unfinished business one work');
  assert.notEqual(f.run('install').status, 0);
  assert.equal(git(firstLocation, 'branch', '--show-current'), 'main');
  // A developer resolves their work before explicitly asking codew to switch.
  git(firstLocation, 'restore', 'readme.txt');
  f.ok('project', 'branch', 'use-registered', 'backend', '--remote', 'origin', '--yes');
  f.ok('install'); assert.equal(git(firstLocation, 'branch', '--show-current'), 'business02');
});

test('clone timeout and cancellation terminate a child before returning', () => {
  const directory = temp(), executable = path.join(directory, 'git');
  fs.writeFileSync(executable, `#!${process.execPath}\nif (process.argv.includes('config')) process.exit(1); setInterval(() => {}, 1000);\n`, { mode: 0o755 });
  const modulePath = path.resolve(__dirname, '../core/project-acquisition.js');
  for (const cancel of [false, true]) {
    const script = `const {cloneRepository}=require(${JSON.stringify(modulePath)});const controller=new AbortController();${cancel ? 'setTimeout(()=>controller.abort(),150);' : ''}cloneRepository('https://example.com/repo.git','main','unused',{timeout:${cancel ? 5000 : 150},signal:controller.signal}).then(()=>process.exit(2),error=>{console.log(error.code)});`;
    const result = spawnSync(process.execPath, ['-e', script], { env: { ...process.env, PATH: directory + path.delimiter + process.env.PATH }, encoding: 'utf8', timeout: 10000 });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout.trim(), cancel ? 'PROJECT_CLONE_CANCELLED' : 'PROJECT_CLONE_TIMEOUT');
  }
});

test('shared selection changes during clone do not overwrite local configuration', async () => {
  const f = fixture(); f.declare(); f.ok('profile', 'create', 'other', '--yes');
  await assert.rejects(installWorkspace(f.root, {
    cloneRepository: f.clone,
    injectFailure(stage) { if (stage === 'after-clone') require('../core/local-bindings').saveLocalBindings(f.root, { ...loadLocalBindings(f.root), activeProfile: 'other' }); },
  }), error => error.code === 'PROJECT_CONFIGURATION_CONFLICT');
  assert.equal(loadLocalBindings(f.root).activeProfile, 'other');
  assert.deepEqual(loadLocalBindings(f.root).projects, {});
});

test('an explicit workspace alias resolves the same safe sibling clone target', () => {
  const f = fixture(); f.declare(); const alias = path.join(f.parent, 'workspace-alias');
  fs.symlinkSync(f.root, alias);
  f.ok('install', alias);
  assert.equal(loadLocalBindings(f.root).projects.backend.location, cloneTarget(f.root, 'backend'));
});
