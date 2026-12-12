const { loadConfigProjection, requireWorkspaceRoot } = require("./core/config");
const { normalizeTools } = require("./core/tools");
const { WorkspaceError } = require("./core/errors");
const { parse } = require("./cli/parser");
const { failure } = require("./cli/result");
const { executeCompletion } = require("./cli/commands/completion");
const { executeHelp, executeVersion } = require("./cli/commands/help");
const { executeHookSessionStart } = require("./cli/commands/hook");
const { executeInstall } = require("./cli/commands/install");
const { acquireInitLock } = require("./core/init-lock");
const { executeInit } = require("./cli/commands/init");
const { executePermissions } = require("./cli/commands/permissions");
const { executeProject } = require("./cli/commands/project");
const { executeProjectBranch } = require("./cli/commands/project-branch");
const { executeProjectBranchUpdateLatest } = require("./cli/commands/project-branch-update");
const { executeUpdate, updateWorkspace } = require("./cli/commands/update");
const {
  executeDoctor,
  executeLanguage,
} = require("./cli/commands/workspace");

async function dispatch(invocation) {
  const key = invocation.definition.path.join(" ");
  if (key === "init") return executeInit(invocation);
  if (key === "install") return executeInstall(invocation);
  if (key === "project branch update-latest") return executeProjectBranchUpdateLatest(invocation);
  if (key.startsWith("project branch ")) return executeProjectBranch(invocation);
  if (key.startsWith("profile ")) return require("./cli/commands/profile").executeProfile(invocation);
  if (key.startsWith("project ")) return executeProject(invocation);
  if (key === "update") return executeUpdate(invocation);
  if (key === "language") return executeLanguage(invocation);
  if (key === "permissions apply") return executePermissions(invocation);
  if (key === "doctor") return executeDoctor(invocation);
  if (key === "hook session-start") return executeHookSessionStart(invocation);
  if (key === "completion") return executeCompletion(invocation);
  if (key === "help") return executeHelp();
  if (key === "version") return executeVersion();
  throw Object.assign(new Error(`No handler is registered for command: ${key}`), { code: "CLI_HANDLER_MISSING" });
}

async function main(argv) {
  let command = null;
  try {
    const parsed = parse(argv);
    command = parsed.command?.path || null;
    if (parsed.options.version || parsed.command?.path[0] === "version") return executeVersion();
    if (parsed.options.help || !parsed.command || parsed.command.path[0] === "help") return executeHelp();
    const root = parsed.command.workspace === "required" ? requireWorkspaceRoot(process.cwd()) : process.cwd();
    // Serialize declaration, binding, permission and branch writes using the same root lock.
    // init/install acquire their own target lock; projections are loaded only after locking.
    const ownsLock = parsed.command.effects !== "read-only" && parsed.command.workspace === "required";
    const release = ownsLock ? await acquireInitLock(root) : null;
    try {
      const sourceSnapshot = require('./core/workspace-manifest').hasWorkspaceManifest(root) && ownsLock ? require('./core/project-profiles').captureSources(root) : null;
      const config = parsed.command.config.length > 0 && parsed.command.path[0] !== "doctor"
        ? loadConfigProjection(root, parsed.command.config) : null;
      if (sourceSnapshot) require('./core/project-profiles').assertSources(sourceSnapshot);
      return await dispatch({ sourceSnapshot, definition: parsed.command, args: parsed.args, options: parsed.options, root, config, lockHeld: ownsLock });
    } finally { if (release) await release(); }

  } catch (error) {
    if (error.code !== "CLI_UNKNOWN_COMMAND") command ||= error.details?.command || null;
    if (!error.code && command) {
      const commandText = Array.isArray(command) ? command.join("_") : String(command).replace(/\./g, "_");
      const code = `${commandText.replace(/[^a-z0-9_]/gi, "_").toUpperCase()}_FAILED`;
      error = new WorkspaceError(code, error.message, { cause: error.name });
    }
    return failure(error, command);
  }
}

function toolsOption(value) {
  return value === undefined ? ["claude", "codex"] : normalizeTools(value, "cli");
}

module.exports = { dispatch, main, parse, toolsOption, updateWorkspace };
