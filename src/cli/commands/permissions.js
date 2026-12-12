const { loadState } = require("../../core/config");
const { WorkspaceError } = require("../../core/errors");
const { loadInitManifest } = require("../../core/init");
const { applyPermissionPlan, formatPermissionPlan, planPermissionChanges } = require("../../core/permissions");
const { filterPermissionCapable } = require("../../core/agent-tools");
const { resolveWorkspaceTools } = require("../../core/tools");
const { selectProjects, validateProjectRegistry, validateProjectSelection, validateProjects } = require("../../core/validation");
const { confirm } = require("../confirmation");
const { fromDiagnostics, success } = require("../result");

function permissionScope(invocation) {
  const names = [...new Set(invocation.args || [])];
  const all = invocation.options.all === true;
  if (all && names.length > 0) {
    throw new WorkspaceError("CLI_OPTION_CONFLICT", "permissions apply cannot combine project names with --all.", {
      options: ["all"],
      arguments: names,
      remediation: "Use either project names or --all.",
    });
  }
  if (!all && names.length === 0) {
    throw new WorkspaceError("CLI_PROJECT_SCOPE_REQUIRED", "permissions apply requires project names or --all.", {
      remediation: "Pass one or more project names, or use --all explicitly.",
    });
  }
  return { all, names };
}

async function executePermissions(invocation) {
  const command = "permissions.apply";
  const scope = permissionScope(invocation);
  const validation = scope.all
    ? validateProjects(invocation.root, invocation.config)
    : (() => {
        const registry = validateProjectRegistry(invocation.root, invocation.config);
        if (registry.errors.length > 0) return registry;
        return validateProjectSelection(invocation.root, invocation.config, scope.names);
      })();
  if (validation.errors.length > 0) return fromDiagnostics(command, validation);
  const selected = scope.all
    ? invocation.config.projects
    : selectProjects(invocation.config, scope.names);
  const toolSelection = resolveWorkspaceTools({
    explicit: invocation.options.tools ?? (require("../../core/workspace-manifest").hasWorkspaceManifest(invocation.root) ? require("../../core/workspace-manifest").loadWorkspaceManifest(invocation.root).tools : undefined),
    state: loadState(invocation.root),
    manifestTools: loadInitManifest().tools,
  });
  const plan = planPermissionChanges({
    root: invocation.root,
    tools: filterPermissionCapable(toolSelection.tools),
    grants: selected.map((project) => project.location),
  });
  const planText = formatPermissionPlan(plan);
  if (plan.action === "write" && !(await confirm(`${planText}\nApply these Agent authorization changes?`, invocation.options))) {
    const error = new Error("Agent authorization changes cancelled.");
    error.code = "CLI_CANCELLED";
    throw error;
  }
  const result = applyPermissionPlan(plan, invocation.options.dependencies);
  return success(command, {
    scope: scope.all ? "all" : "selection",
    projects: selected.map((project) => project.name),
    ...result,
    toolSelection,
  }, plan.action === "skip" ? planText : `${planText}\nAgent authorization changes applied and verified.`, validation.diagnostics);
}

module.exports = { executePermissions, permissionScope };
