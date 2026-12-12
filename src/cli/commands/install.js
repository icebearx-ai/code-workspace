const path = require('node:path');
const { findWorkspaceRoot } = require('../../core/config');
const { installWorkspace } = require('../../core/installer');
const { success } = require('../result');
const { createInstallProgress } = require('../install-progress');
async function executeInstall(invocation) {
  const root = invocation.args[0] ? path.resolve(invocation.args[0]) : findWorkspaceRoot(invocation.root) || invocation.root;
  const progress = createInstallProgress({ json: invocation.options.json });
  let data;
  try {
    data = await installWorkspace(root, { force: invocation.options.force === true, dryRun: invocation.options['dry-run'] === true, lockHeld: invocation.lockHeld === true, onProgress: progress.update });
    progress.finish(data.action);
  } catch (error) {
    progress.finish('failed');
    throw error;
  }
  return success('install', data, data.action === 'plan' ? `Installation plan (${data.profile}): ${data.files.length} file changes.\n${data.projects.map(project => `${project.action} ${project.name}: ${project.target}`).join("\n")}` : `Workspace configuration applied (${data.profile}, ${data.files.length} file changes).\n${data.projects.filter(project => project.action !== "reuse").map(project => `Acquired ${project.name}: ${project.target}`).join("\n")}`, data.diagnostics);
}
module.exports = { executeInstall };
