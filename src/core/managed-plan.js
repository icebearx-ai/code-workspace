const fs = require('node:fs');
const path = require('node:path');
const { expandedSkillEntries } = require('./agent-skill-distribution');
const { planManagedFiles } = require('./managed-files');
const { sha256 } = require('./fs');
const { WorkspaceError } = require('./errors');
function expandedManifest(manifest) {
  return { ...manifest, managedFiles: expandedSkillEntries(manifest) };
}
function safeOwnedTarget(target) {
  return target === 'USER_GUIDE.md' || /^\.(?:claude|codex|cursor|windsurf|gemini|deepseek)\/(?:skills\/(?:codew-[a-z0-9-]+|code-workspace-cli)\/(?:SKILL\.md|agents\/openai\.yaml|references\/[a-z0-9-]+\.md)|commands\/codew\/[a-z0-9-]+\.md)$/.test(target);
}
function planAllManagedFiles(root, manifest, tools, options = {}) {
  const result = planManagedFiles(root, manifest, tools, options);
  const known = new Set(manifest.managedFiles.map((entry) => entry.target));
  for (const plan of result.plans) {
    if (plan.reason === 'unknown' && !result.state.managedFiles?.[plan.entry.target]) throw new WorkspaceError('MANAGED_FILE_UNKNOWN', `Refusing to overwrite an unowned file: ${plan.entry.target}`);
  }
  for (const [target, record] of Object.entries(result.state.managedFiles || {})) {
    if (known.has(target) || !safeOwnedTarget(target)) continue;
    const file = path.join(root, target);
    const previous = fs.existsSync(file) ? fs.readFileSync(file) : null;
    if (previous && sha256(previous) !== (record.installedSha256 || record.sha256) && !options.force) throw new WorkspaceError('MANAGED_FILE_UNKNOWN', `Removed managed file has local changes: ${target}`, { target });
    result.plans.push({ entry: { target }, target: file, action: previous ? 'remove' : 'forget', previous, reason: 'obsolete-definition' });
  }
  return result;
}
module.exports = { expandedManifest, planAllManagedFiles, safeOwnedTarget };
