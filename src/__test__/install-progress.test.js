const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const test = require('node:test');
const { createInstallProgress } = require('../cli/install-progress');

function capture(isTTY = false, columns = 100) {
  const chunks = [];
  return { chunks, stream: { isTTY, columns, write: chunk => chunks.push(chunk) } };
}

test('terminal progress keeps animating during a wait and stops on completion or failure', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  for (const status of ['install', 'failed']) {
    const { stream, chunks } = capture(true);
    const progress = createInstallProgress({ stream, env: {} });
    progress.update({ stage: 'projects', completed: 1, total: 3, reused: 1, action: 'clone', project: 'backend' });
    assert.match(chunks[0], /Projects: 1\/3 ready, 1 reused; Cloning backend/);
    t.mock.timers.tick(300);
    assert(chunks.length >= 4);
    assert.notEqual(chunks[0], chunks[1]);
    progress.finish(status);
    assert.match(chunks.at(-1), status === 'failed' ? /Install failed after .*s\n$/ : /Done in .*s\n$/);
    const count = chunks.length;
    t.mock.timers.tick(20000);
    progress.update({ stage: 'saving' });
    progress.finish(status);
    assert.equal(chunks.length, count);
  }
});

test('plain logs report phases and periodic waiting status without terminal escapes', (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  for (const [isTTY, env] of [[false, {}], [true, { CI: 'true' }], [true, { TERM: 'dumb' }]]) {
    const { stream, chunks } = capture(isTTY);
    const progress = createInstallProgress({ stream, env });
    progress.update({ stage: 'planning' });
    t.mock.timers.tick(9900);
    assert.equal(chunks.length, 1);
    t.mock.timers.tick(100);
    assert.equal(chunks.length, 2);
    progress.finish('plan');
    assert.match(chunks.at(-1), /Dry run complete/);
    assert.doesNotMatch(chunks.join(''), /[\r\x1b]/);
    assert(chunks.every(chunk => chunk.endsWith('\n')));
    const count = chunks.length;
    t.mock.timers.tick(20000);
    assert.equal(chunks.length, count);
  }
});

test('JSON mode is silent and terminal labels cannot inject lines or escape sequences', () => {
  const { stream, chunks } = capture(true, 45);
  const silent = createInstallProgress({ stream, json: true });
  silent.update({ stage: 'planning' });
  silent.finish('failed');
  assert.deepEqual(chunks, []);
  const progress = createInstallProgress({ stream, env: {} });
  try {
    progress.update({ stage: 'projects', completed: 0, total: 1, reused: 0, action: 'clone', project: '\x1b[31m\n' + '后端'.repeat(30) });
    assert.doesNotMatch(chunks[0], /\n|\x1b\[31m/);
    assert(chunks[0].endsWith('...'));
  } finally { progress.finish('failed'); }
});

test('install CLI reports text progress, distinguishes dry runs and failures, and preserves JSON output', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codew-progress-'));
  const cli = path.resolve(__dirname, '../../bin/code-workspace.js');
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf8' });
  const failed = run('install');
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /Preparing workspace/);
  assert.match(failed.stderr, /Install failed after/);
  assert.doesNotMatch(failed.stderr, /Done in/);
  const initialized = run('init', '--yes', '--tools', 'none', '--json');
  assert.equal(initialized.status, 0, initialized.stdout);
  for (const args of [[], ['--dry-run']]) {
    const result = run('install', ...args);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /Checking configuration and projects/);
    assert.doesNotMatch(result.stderr, /[\r\x1b]/);
    if (args.length) {
      assert.match(result.stderr, /Dry run complete/);
      assert.doesNotMatch(result.stderr, /Applying|Saving|Done in/);
    } else {
      assert.match(result.stderr, /Projects: 0\/0 ready/);
      assert.match(result.stderr, /Applying 0 file changes/);
      assert.match(result.stderr, /Verifying files/);
      assert.match(result.stderr, /Done in/);
    }
    const json = run('install', ...args, '--json');
    assert.equal(json.status, 0, json.stdout);
    assert.equal(json.stderr, '');
    assert.equal(JSON.parse(json.stdout).ok, true);
  }
});
