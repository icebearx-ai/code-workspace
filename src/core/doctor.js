const { CURRENT_CONFIG_VERSION, inspectConfigDomains, loadState } = require("./config");
const { planObsoleteAssets } = require("./assets");
const { add, result } = require("./diagnostics");
const { legacyExtensionDiagnostics } = require("./legacy-extensions");
const { inspectManagedFiles } = require("./managed-files");
const { DEFAULT_WORKSPACE_LANGUAGE, workspaceGuide } = require("./language");
const { inspectProjectPermissions } = require("./permissions");
const { validateProjects } = require("./validation");
const { resolveWorkspaceTools } = require("./tools");
const { filterPermissionCapable, SUPPORTED_TOOLS } = require("./agent-tools");
const { inspectAgentHooks } = require("./agent-hooks");

function merge(target, source) {
  target.errors.push(...source.errors);
  target.warnings.push(...source.warnings);
  target.diagnostics.push(...source.diagnostics);
}

function doctorWorkspace(root, manifest, options = {}) {
  const output = result();
  const shared = require("./workspace-manifest").hasWorkspaceManifest(root);
  let declaration = null;
  if (shared) {
    manifest = require("./managed-plan").expandedManifest(manifest);
    try {
      declaration = require("./workspace-manifest").loadWorkspaceManifest(root);
      require("./workspace-manifest").assertCodewVersion(declaration);
    } catch (error) { add(output, "error", error.code, error.message, error.details || {}); }
  }
  const inspection = inspectConfigDomains(root);
  const config = {
    schemaVersion: CURRENT_CONFIG_VERSION,
    workspace: inspection.identity.value
      ? { ...inspection.identity.value, ...(inspection.language.valid ? { language: inspection.language.value } : {}) }
      : null,
    projects: inspection.projects.value || [],
  };
  const domainErrors = [inspection.document, inspection.identity, inspection.language, inspection.projects]
    .flatMap((domain) => domain.diagnostics || []);
  for (const error of domainErrors) {
    add(output, "error", error.code || "LOCAL_CONFIG_INVALID", error.message, error.details || {});
  }
  if (inspection.projects.valid) {
    merge(output, validateProjects(root, config));
    for (const project of config.projects) for (const diagnostic of [...require('./project-repositories').repositoryDiagnostics(project), ...require('./project-acquisition').preparationDiagnostics(project)]) add(output, diagnostic.severity, diagnostic.code, diagnostic.message, diagnostic);
  }

  if (inspection.identity.valid && !config.workspace) {
    add(output, "error", "WORKSPACE_IDENTITY_MISSING", "Local workspace name and UUID are missing. Re-run `codew init .` to generate them.");
  }

  const toolSelection = options.toolSelection || resolveWorkspaceTools({
    explicit: options.tools,
    declaration,
    state: loadState(root),
    manifestTools: manifest.tools,
  });
  const tools = toolSelection.tools;
  if (toolSelection.unsupported?.length > 0) {
    add(output, "error", "AGENT_TOOL_UNSUPPORTED", `Workspace state selects Agent tools without adapters: ${toolSelection.unsupported.join(", ")}`, {
      tools: toolSelection.unsupported,
      supported: SUPPORTED_TOOLS,
      remediation: "Run codew init with a supported --tools selection to remove unsupported tools from workspace state.",
    });
  }
  const language = inspection.language.valid ? config.workspace?.language : null;
  try {
    if (!inspection.language.valid) {
      add(output, "warning", "MANAGED_FILE_CHECK_SKIPPED", "Managed file content verification was skipped because workspace.language is invalid.", {
        prerequisite: "workspace.language",
      });
    } else {
      const managed = inspectManagedFiles(root, manifest, tools, {
        WORKSPACE_LANGUAGE: language || DEFAULT_WORKSPACE_LANGUAGE,
        WORKSPACE_USER_GUIDE: workspaceGuide(language || DEFAULT_WORKSPACE_LANGUAGE),
      });
      for (const file of [...managed.managedOld, ...managed.replaceable]) {
        add(output, "error", "MANAGED_FILE_OUTDATED", `Managed file is not at the desired version: ${file}`);
      }
      for (const file of managed.missing) {
        add(output, "error", "MANAGED_FILE_MISSING", `Managed file target is missing: ${file}`);
      }
      for (const file of managed.unknown) {
        add(output, "error", "MANAGED_FILE_UNKNOWN", `Managed file contains unknown changes: ${file}`);
      }
      output.managedFileInspection = managed;
    }
  } catch (error) {
    add(output, "error", "MANAGED_FILE_MANIFEST_INVALID", error.message);
  }
  try {
    const agentHooks = inspectAgentHooks(root, tools);
    output.agentHookInspection = agentHooks;
    for (const target of agentHooks.missing) {
      add(output, "error", "AGENT_HOOK_MISSING", `Agent hook integration is missing: ${target}`, {
        file: target,
        remediation: "Run codew install to restore Workspace-managed Agent hooks.",
      });
    }
    for (const target of agentHooks.outdated) {
      add(output, "error", "AGENT_HOOK_OUTDATED", `Agent hook integration is not at the desired version: ${target}`, {
        file: target,
        remediation: "Run codew install to refresh Workspace-managed Agent hooks.",
      });
    }
    for (const entry of agentHooks.invalid) {
      add(output, "error", entry.code, entry.message, {
        file: entry.target,
        remediation: "Repair the hook configuration file and run codew install.",
      });
    }
    if (agentHooks.legacyClaudePlugin) {
      add(output, "error", "AGENT_HOOK_LEGACY_PLUGIN", `Legacy inline Claude plugin hook is still present: ${agentHooks.legacyClaudePlugin.target}`, {
        file: agentHooks.legacyClaudePlugin.target,
        remediation: "Run codew install to migrate the inline plugin hook to .claude/settings.local.json.",
      });
    }
  } catch (error) {
    add(output, "error", error.code || "AGENT_HOOK_INSPECTION_FAILED", error.message, error.details || {});
  }
  try {
    for (const entry of planObsoleteAssets(root, tools)) {
      add(output, "error", "LEGACY_MANAGED_ASSET_PRESENT", `Obsolete Workspace-managed asset is still present: ${entry.target}`, {
        file: entry.target,
        remediation: "Run codew install to remove verified legacy Workspace assets.",
      });
    }
  } catch (error) {
    add(output, "error", error.code || "LEGACY_MANAGED_ASSET_CHECK_FAILED", error.message, error.details || {});
  }
  if (inspection.projects.valid && config.projects.length > 0) {
    try {
      output.permissionInspection = inspectProjectPermissions({ root, tools: filterPermissionCapable(tools), projects: config.projects.filter((project) => project.location) });
      for (const tool of output.permissionInspection) {
        for (const directory of tool.missing) {
          add(output, "error", "WORKSPACE_PERMISSION_MISSING", `Registered project directory is not authorized for ${tool.tool}: ${directory}`, {
            tool: tool.tool,
            directory,
            file: tool.target,
            remediation: "Review and run codew permissions apply --yes.",
          });
        }
      }
    } catch (error) {
      add(output, "error", error.code || "WORKSPACE_PERMISSION_INSPECTION_FAILED", error.message, error.details || {});
    }
  }

  for (const diagnostic of legacyExtensionDiagnostics(root)) add(output, diagnostic.severity, diagnostic.code, diagnostic.message, diagnostic);

  if (shared && inspection.projects.valid) for (const diagnostic of require("./generated-ignore").sharedSourceIgnoreDiagnostics(root)) add(output, diagnostic.severity, diagnostic.code, diagnostic.message, diagnostic);
  const state = loadState(root);
  if (shared && declaration) {
    const { configDigest } = require("./workspace-manifest");
    try {
      const bindings = require("./local-bindings").loadLocalBindings(root);
      const digests = require('./project-profiles').installationDigests(root, { manifest: declaration, bindings });
      if (!state || state.appliedConfigSha256 !== digests.appliedConfigSha256 || state.appliedLocalSha256 !== digests.appliedLocalSha256) {
        add(output, "error", "WORKSPACE_INSTALL_REQUIRED", "Shared configuration or local bindings have not been installed. Run codew install.", { desiredProfile: digests.appliedProfile, appliedProfile: state?.appliedProfile || null });
      }
      const fs = require("node:fs");
      const path = require("node:path");
      const { sha256 } = require("./fs");
      const projections = require("./shared-configuration").projectionContents(root, require("./effective-config").resolveEffectiveConfig(root));
      for (const [file, content] of projections) {
        if (!fs.existsSync(file)) { add(output, "error", "GENERATED_CONFIG_MISSING", `Run codew install to generate ${file}.`, { file }); continue; }
        const actual = sha256(fs.readFileSync(file));
        const old = state?.generatedConfig?.[path.relative(root, file).split(path.sep).join("/")];
        if (actual !== sha256(content) && actual !== old) add(output, "error", "GENERATED_CONFIG_MODIFIED", `Generated configuration was edited: ${file}`, { file });
      }
    } catch (error) { add(output, "error", error.code || "WORKSPACE_INSTALL_CHECK_FAILED", error.message, error.details || {}); }
  }
  if (!options.allowIncompleteState) {
    if (!state || state.status !== "healthy") add(output, "error", "INIT_STATE_UNHEALTHY", "Local initialization state is missing or unhealthy.");
    else {
      if (state.appliedReleaseVersion !== manifest.releaseVersion) {
        add(output, "error", "INIT_RELEASE_OUTDATED", `Initialized release ${state.appliedReleaseVersion || "missing"} does not match package ${manifest.releaseVersion}.`);
      }
    }
  }

  return {
    ...output,
    config,
    tools,
    toolSelection,
    language,
    configInspection: inspection,
    profiles: shared && inspection.projects.valid ? require("./project-profiles").profileSummaries(root) : [],
    managedFiles: output.managedFileInspection?.files || [],
    agentHooks: output.agentHookInspection?.files || [],
    permissions: output.permissionInspection || [],
  };
}

module.exports = { doctorWorkspace, merge };
