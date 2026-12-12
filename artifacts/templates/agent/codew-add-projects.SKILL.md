---
name: codew-add-projects
description: Register local Git projects or remote repositories when the user asks to add projects to Code Workspace. Inspect local evidence, prepare project context, and apply registration and directory authorization through the CLI.
---

# Add workspace projects

Use this workflow when the user explicitly invokes `$codew-add-projects` or clearly requests project registration in natural language. A request to inspect, update, or develop an unregistered project does not itself authorize adding it: clarify registration first. The arguments after the skill name identify project sources; preserve quoted paths as single arguments. If a source is missing, ask for a local path or remote address. Read the `code-workspace-cli` skill when command selection or recovery needs clarification.

Expected invocation: `$codew-add-projects /absolute/path/to/project-a /absolute/path/to/project-b`

## Resolve the active profile and remote inputs

Run `codew profile list --json` to identify `desiredProfile`, `defaultProfile`, and `appliedProfile`. Register only into the selected profile. For legacy workspaces without codew.json, use their existing registry rather than inventing a profile; remote registration requires the explicit migration reported by the CLI. If the user asks to change business, follow the CLI skill business-switch procedure; selection alone neither switches existing branches nor applies installation. Refresh project facts after selection. Do not change the team default for a personal selection.

For a remote URL, collect the explicit branch, project name, semantic type and user-provided context. Label the context as user-supplied, not code-verified. If these details are missing, ask together; do not require the user to invent technical facts. There is no automatic post-clone context update command; do not claim context was generated from code or remove/re-add a project to replace it. Do not invent repository facts or inspect a URL as a local path. Build a record with `repository` and `branch`, omitting `location`. Include it in the confirmed batch below; the CLI acquires and verifies it. State that the default directory is the sibling `<workspace-directory>-projects/<project-name>` and that existing directories will not be overwritten. Do not run a separate git clone or write local.json yourself.

For local inputs, continue with the read-only inspection below. Read Git remote names and URLs without fetching when preparing the source summary. The CLI selects a sole remote; if multiple remotes exist, ask which source to share and record its URL as `repository` in the JSON input. Do not put credentials in a shared URL. A project without a remote remains valid but cannot be automatically acquired by teammates.

Check selected-profile registry metadata before registering. If an already-declared project is unbound, use `codew project bind <name> <path> --yes --json` for a user-specified existing copy. For a declared remote source, explain that `codew install` acquires the entire current profile and run it only within authorized installation scope. When business identity is uncertain, inspect relevant profile declarations before adding duplicates. Do not guess bindings.

## Collect evidence once

Use one read-only terminal invocation for `code-workspace language --json` and every supplied local path. Remote URLs never enter the path-inspection loop; for remote-only input run only the language query. Inspect each path independently and continue after a path-specific failure:

```bash
code-workspace language --json
for path in "<path-a>" "<path-b>"; do
  printf '\n__PROJECT__ %s\n' "$path"
  output="$(code-workspace project inspect "$path" --json)"
  status=$?
  printf '%s\n' "$output"
  printf '__STATUS__ %s\n' "$status"
done
```

Require the standard envelope fields `schemaVersion`, `ok`, `command`, `data`, and `diagnostics`. Use `data.language` and the labels in `data.projectContext` for every generated project context in this invocation. If the language command fails, stop: the workspace language contract is unavailable.

For each inspection:

- When `ok` is true, treat only `data.project.location`, `data.project.branch`, and `data.project.facts` as CLI-verified facts, then inspect the repository read-only.
- When `ok` is false, retain the path, diagnostic code, message, and remediation. Do not inspect that repository or create a project record for it.
- Continue collecting the remaining paths. Do not stop at the first failed project.

## Prepare records

For each valid inspection, read only what is needed to understand the repository, starting with README files, root manifests, and relevant entry points or module directories. Do not modify the project repository.

Produce a complete project record with `name`, canonical `location`, current `branch`, a concise semantic `type`, and `context`.

Generate `context` as concise, stable project navigation for an AI that has not read the repository. Use exactly four semantic lines in this order: `responsibility`, `technologyStack`, `codeLocations`, and `projectBoundary`. Prefix each line with the corresponding label returned in `data.projectContext`; do not translate or replace those labels yourself. Write descriptions in the returned workspace `data.language`. Keep project names, paths, branches, technology names, identifiers, and code symbols unchanged. Prefer 150-400 Chinese characters or comparable English length. Do not include exhaustive dependencies, volatile command details, filler, or unsupported guesses.

## Review the plan and resolve missing decisions

Present all valid local and remote records, shared repository URLs (or local-only status), the selected profile, planned clone locations, and every failed input together. Explain shared declarations, local bindings, and applicable directory grants. Reuse explicit authorization for this same concrete plan; do not request a second approval for unchanged choices. If inputs failed or the plan has unresolved choices or exceeds the authorized scope, ask one consolidated question covering the missing decisions:

- add the valid records;
- correct and retry failed paths;
- cancel.

If there are no valid records, stop without writing.

## Register through a temporary file

Once the plan is authorized, serialize one JSON document with `schemaVersion: 1` and a non-empty `projects` array containing only the confirmed valid records. Use the Agent runtime's native file-write capability to write that document to a unique temporary file outside the project repositories, then register it with:

```bash
code-workspace project add --projects-file "<temporary-json-file>" --yes --json
```

Do not use `--stdin`, heredocs, `echo` pipes, `printf` pipes, or shell redirection for this step. PTY line buffering can truncate large JSON input. Do not resend the document through another shell transport after a transport failure; write the file again with the native file API and retry with `--projects-file`.

After a successful response, delete the temporary file. If registration fails, retain it only long enough to correct and retry the request, then delete it.

Completion requires `ok: true`, the expected registered or already-current projects, and every applicable permission result to report `verified: true`. An all-current result may have `action: skip` and `permissions: null`; do not treat that as a failed grant. Report successful warnings such as missing repository sources. `project add` performs the existing configuration and authorization postcondition verification inside its transaction. Do not add a default second verification step; run `code-workspace project verify <name> --json` only when the user explicitly asks for an independent final check.

Do not hand-edit `.codew/config.yaml` or permission files. Do not use `project verify` as a substitute for the `project add` postcondition check.

Shared v2 workspaces store team project fields in the selected `codew-projects/` file and local locations in `.codew/local.json`; v1 uses inline declarations. Use CLI operations for configuration changes. Registration changes only the selected profile. On a failed batch, report retained acquisitions from the error and retry the confirmed input after resolving the issue; never delete retained repositories to simulate rollback.
