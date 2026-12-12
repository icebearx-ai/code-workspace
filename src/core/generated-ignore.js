const fs = require('node:fs');
const path = require('node:path');
const { atomicWrite } = require('./fs');
const START = '# BEGIN codew generated files';
const END = '# END codew generated files';
function ensureGeneratedIgnore(root) {
  const file = path.join(root, '.gitignore');
  const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  // Only local workspace state is ignored automatically; teams choose which
  // generated guides, Skills and Agent settings to share.
  const block = `${START}\n/.codew/\n${END}\n`;
  const pattern = /# BEGIN codew generated files\n[\s\S]*?# END codew generated files\n?/;
  const next = pattern.test(current) ? current.replace(pattern, block) : `${current}${current && !current.endsWith('\n') ? '\n' : ''}${current ? '\n' : ''}${block}`;
  if (next === current) return 'skip';
  atomicWrite(file, next);
  return 'write';
}
function trackedGeneratedDiagnostics(root) {
  const file = path.join(root, '.gitignore');
  if (!fs.existsSync(file)) return [];
  const block = fs.readFileSync(file, 'utf8').match(/# BEGIN codew generated files\n([\s\S]*?)# END codew generated files/)?.[1];
  if (!block) return [];
  const targets = block.split(/\r?\n/).filter((line) => line.startsWith('/')).map((line) => line.slice(1));
  const result = require('node:child_process').spawnSync('git', ['-C', root, 'ls-files', '-z', '--', ...targets], { encoding: 'utf8', timeout: 5000 });
  if (result.status !== 0) return [];
  const files = result.stdout.split('\0').filter(Boolean);
  return files.length ? [{ severity: 'warning', code: 'GENERATED_FILES_TRACKED', message: 'Generated files are still tracked by Git; ignore rules do not untrack them.', files, remediation: 'Review these paths and remove generated files from the Git index while retaining local copies.' }] : [];
}
function sharedSourceIgnoreDiagnostics(root) {
  if (!require('./workspace-manifest').hasWorkspaceManifest(root)) return [];
  const files = require('./project-profiles').sourceInputs(root).filter(file => !file.startsWith(path.join(root, '.codew') + path.sep));
  const result = require('node:child_process').spawnSync('git', ['-C', root, 'check-ignore', '--no-index', '--', ...files], { encoding: 'utf8', timeout: 5000 });
  if (result.status !== 0) return [];
  return [{ severity: 'warning', code: 'SHARED_SOURCE_IGNORED', message: 'Shared configuration is ignored by Git. Review your ignore rules before sharing the workspace.', files: result.stdout.trim().split(/\r?\n/) }];
}
module.exports = { ensureGeneratedIgnore, trackedGeneratedDiagnostics, sharedSourceIgnoreDiagnostics };
