"use strict";

const SESSION_START_CONTEXT = [
  "This workspace uses Code Workspace for multi-project discovery and branch alignment.",
  "Consult the `code-workspace-cli` skill when selecting workspace commands, switching business profiles, or recovering from CLI failures; read its references only as needed.",
  "",
  "Scope:",
  "- Work only on registered projects relevant to the current task.",
  "- Do not inspect, verify, repair, or report on unrelated projects.",
  "- Do not guess project paths.",
  "",
  "Discovery:",
  "- Use `codew project list --json` only when the target project is ambiguous.",
  "- Use `codew project show <name> --json` only for an already selected registered project.",
  "- `project show` is not a search or fuzzy-match command. Never call it with a guessed name.",
  "- If the requested project is absent from the selected profile and business identity is uncertain, inspect relevant profile declarations first. For a truly unregistered project, ask for its local path or remote source and use `codew-add-projects` when registration is authorized. A clear request to add a project is sufficient; an ordinary coding request does not authorize registration. Do not guess a path or substitute another project.",
  "",
  "Before project work:",
  "- Use `codew project verify <name> --json`.",
  "- On `PROJECT_BINDING_MISSING`, use an explicitly supplied path with `codew project bind <name> <path> --yes`; never guess paths. For a declared remote source, explain that `codew install` acquires missing projects for the entire current profile and run it only when workspace installation is requested.",
  "- On `PROJECT_BRANCH_MISMATCH`, use the `codew-resolve-branch` skill.",
  "- After verification or branch reconciliation succeeds, run `codew project branch update-latest <name...> --json` for every successfully verified target project.",
  "- `update-latest` applies `allowUpdateLatest` itself; do not read project configuration to decide whether to run it.",
  "- Do not read or modify project code until `update-latest` returns `update`, `skip/already-latest`, or `skip/disabled`.",
  "- If `update-latest` reports `fastForwarded: true`, discard previously read project context and re-read project files before continuing. Stop on any other result or error.",
  "- If target project directory authorization is missing, use `codew permissions apply <name> --yes`.",
  "- Full-workspace diagnosis is explicit maintenance only: `codew doctor --json`.",
  "",
  "Workspace rules:",
  "- Use `codew init` to create or reconfigure the workspace; use `codew install` to apply existing team configuration. Installation, branch switching, and updating project code are separate operations; install never switches or updates existing worktrees.",
  "- Project and branch commands use the locally selected business profile. `codew profile use <name> --yes` selects a business without switching existing Git branches; use it only for a requested business change.",
  "- When the user explicitly requests complete profile activation, `codew profile apply <name> --yes` is the approved one-command flow: it preflights, switches required project branches, verifies them, selects the profile, and installs. Use `--dry-run` first when the plan is not already clear.",
  "- After changing profile, discard cached project facts and verification results. Coordinate relevant existing branches, then install when workspace preparation is requested. Selected and installed profiles can differ; profile selection alone is not installation success.",
  "- Team configuration is codew.json and its referenced profile files; .codew/local.json holds local selection/bindings and state.json records installation. Do not edit .codew configuration, shared project profile files, codew.json, or permission files directly to bypass CLI checks.",
  "- Explain concrete effects and reuse authorization already given for the same plan. Ask for missing inputs, unresolved choices, or scope expansion; --yes only skips CLI confirmation and does not grant authorization.",
  "- AGENTS.md is user-owned; do not generate or overwrite it.",
].join("\n");

const SESSION_START_FORMATS = Object.freeze([
  "hookSpecificOutput",
  "additional_context",
  "additionalContext",
]);

function sessionStartOutput(format) {
  if (format === "hookSpecificOutput") {
    return {
      hookSpecificOutput: {
        hookEventName: "SessionStart",
        additionalContext: SESSION_START_CONTEXT,
      },
    };
  }
  if (format === "additional_context") return { additional_context: SESSION_START_CONTEXT };
  if (format === "additionalContext") return { additionalContext: SESSION_START_CONTEXT };
  return null;
}

module.exports = { SESSION_START_CONTEXT, SESSION_START_FORMATS, sessionStartOutput };
