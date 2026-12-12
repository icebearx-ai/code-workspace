# Code Workspace

[简体中文](README.md) | **English**

Code Workspace is a local multi-project registry and safety boundary for AI coding tools. It helps agents identify which Git repositories belong to the current workspace, scope work by project name, and verify project branches and directory authorization.

It provides:

- multi-project registration, discovery, and targeted validation;
- registered-branch and actual-Git-branch alignment checks;
- Agent integration for Claude Code, Codex, Cursor, Windsurf, Gemini CLI, and DeepSeek;
- project-directory authorization for Claude Code and Codex;
- workspace initialization, updates, and health diagnostics.

Code Workspace does not provide extensions, an extension registry or runtime, or monitoring. It does not modify project source code during ordinary tasks.

## Requirements

- Node.js 20.19.0 or newer
- Every registered project must be a Git repository

## Installation

```bash
npm install -g @icebearx-ai/code-workspace@latest
codew --version
```

Installation provides two equivalent commands:

```bash
codew --help
code-workspace --help
```

`codew` is recommended.

## Initialize

From the workspace root:

```bash
cd /absolute/path/to/workspace
codew init .
```

Interactive initialization asks for the workspace name, language, and Agent tools to integrate.

Non-interactive initialization:

```bash
codew init . \
  --tools claude,codex \
  --language en-US \
  --yes
```

Supported tools:

```text
claude, codex, cursor, windsurf, gemini, deepseek, none, all
```

The default selection is `claude,codex`. Use `--tools none` to initialize only the project registry without Agent integration.

Automation can add `--json`, but JSON-mode writes still require `--yes`:

```bash
codew init . --tools none --language en-US --yes --json
```

### What initialization creates

- `codew.json`: shared identity, language, exact CLI version, tools and profile references;
- `.codew/local.json`: local absolute project paths, not committed;
- `.codew/state.json`: local installation records, not committed;
- `.codew/config.yaml` and `.codew/config-projects.yaml`: generated compatibility projections; do not edit;
- `USER_GUIDE.md`: a concise user-facing guide;
- Workspace Skills and SessionStart hooks for selected Agents, plus command aliases for supported adapters;
- Agent integration files; Claude Code and Codex directory authorization is maintained as projects are registered;
- only the `/.codew/` ignore rule in `.gitignore`; teams decide whether to commit guides, Skills and Agent configuration.

Code Workspace does not generate `AGENTS.md`, `CLAUDE.md`, `openspec/`, extensions, or monitoring hooks. `AGENTS.md` remains user-owned.

SessionStart hooks inject static usage guidance only. They do not inspect projects, check branches, or report workspace state. The hook execution environment must resolve `codew` through `PATH`; reinstall the global package and run `codew doctor` after moving the global install or switching Node versions.

## Share and install a workspace

`init` creates, migrates or edits shared configuration and attempts installation. `install` restores the locally selected profile without a wizard, without editing shared sources, and without `--yes`.

`codew install` displays live terminal progress with the current phase, ready project count, project being cloned or recovered, and elapsed time. Redirected output and CI use plain phase logs on stderr, updated every 10 seconds while waiting; `--json` remains pure JSON. `--dry-run` only reports checks and finishes with an explicit dry-run summary.

Commit `codew.json`, every referenced file in `codew-projects/`, and `.gitignore`. After cloning the workspace, install the exact CLI version pinned by `codewVersion`, then run:

```bash
codew install --dry-run
codew install
codew doctor
```

Missing unbound projects with a repository address are cloned into the workspace's sibling directory: `../<workspace-directory>-projects/<project-name>`. This keeps project repositories outside the configuration repository. Explicit bindings take precedence:

```bash
codew project bind payments /absolute/path/to/payments --yes
codew install
```

Invalid bindings and existing unowned target directories are errors. `--force` only concerns managed artifacts; it never overwrites repositories.

New declarations use schemaVersion 2. Identity, language, tools and exact codewVersion remain at the root. The projects section is:

```json
{
  "defaultProfile": "default",
  "profiles": {
    "default": {"ref": "codew-projects/default.yaml"},
    "business02": {"ref": "codew-projects/business02.yaml"}
  }
}
```

Each referenced YAML file contains the complete profile, with no inheritance or local locations:

```yaml
schemaVersion: 1
projects:
  - name: payments
    repository: git@example.com:team/payments.git
    branch: main
    type: backend
    context: Payment service
    allowUpdateLatest: false
```

Local `.codew/local.json` uses schemaVersion 2 with an optional activeProfile and `projects: {"payments": {"location": "/absolute/path/to/payments"}}`. Local selection overrides defaultProfile. A missing selected profile is an error, not a silent fallback.

### Business profiles

```bash
codew profile list
codew profile create business02 --from default --yes
codew profile show business02
codew profile use business02 --yes
codew profile apply business02 --dry-run --json
codew profile apply business02 --yes
```

Edit the new shared profile file to set its branches and context. Selection changes only local configuration. It does not switch Git branches or mean installation succeeded. Same-name projects across profiles denote one repository and reuse a binding; conflicting sources are rejected.

`profile apply` is the explicit full-activation flow. It derives the project set from the target profile, runs a complete preflight, switches only branches that need coordination, verifies them, records the local selection, and runs `install`. A preflight failure changes neither branches nor local selection. Use `--dry-run --json` to inspect the complete plan; repeating the same profile is idempotent and skips branches that already match.

For existing projects whose branches differ, explicitly coordinate them before installation:

```bash
codew project branch use-registered payments --remote origin --yes
codew install
```

`--remote origin` explicitly fetches; omit it when the branch already exists locally. Existing worktree protections remain. A first clone checks out the declared branch; repeat install never fetches, pulls, resets or switches existing repositories. This version supports working on profiles in turn; use separate workspaces/directories for parallel work. Automatic worktree management and commit lockfiles are not included.

### Repository acquisition

```bash
codew project add git@example.com:team/payments.git --name payments --branch main --type backend --context "Payment service" --yes
codew project repository set payments git@example.com:team/payments.git --yes
```

Remote additions require an explicit branch. Local additions use the actual branch and accept either `--remote origin` or `--repository <url>`. One remote is inferred; multiple remotes require selection; zero remotes are allowed with a portability warning. Setting a shared source never changes local Git remotes. Explicit local forks or aliases that cannot be matched generate a warning and remain in use.

HTTPS, SSH URLs and SCP addresses are supported. Never put passwords or tokens in shared URLs. Git uses local credentials with terminal/askpass interaction disabled; authentication failures return an error. Submodules are not recursively initialized; dependencies and project scripts are not executed. LFS uses local Git filters and content must be verified separately. Branch names do not guarantee identical commits across members.

Known blockers are checked before cloning. Successful acquisitions and bindings survive a later failure and are reused on retry. Batch add commits configuration and permissions once; failed batches do not leave partial declarations, but report retained clone directories. Artifact failures roll back artifact files without deleting acquired repositories.

### Migration

Version-1 inline shared declarations remain readable; install never migrates them. Use `codew init --yes` to migrate explicitly. Legacy migration reads the actual projects.ref, keeps originals under `.codew/backups/`, and preserves identity, language, project fields and paths. Import additional business files explicitly:

```bash
codew profile import business02 --file .codew/config-projects_business02.yaml --yes
```

Import removes local locations from shared records and rejects conflicting existing bindings. `.codew/config.yaml` and `.codew/config-projects.yaml` are compatibility projections; `codew-projects/` files are authoritative shared sources.

Change team language with `codew init --language en-US --yes`. For a deliberate version upgrade, install the release and run `codew init --codew-version <version> --yes`. `update` remains a deprecated install alias. If init saves configuration but installation fails, resolve the reported issue and retry install.

User-owned AGENTS.md, custom Skills and mixed Agent settings remain source files. Running `codew init --yes` again narrows the old codew-managed ignore block to `/.codew/` and preserves user rules outside that block. `.claude/settings.local.json` and `.codex/config.toml` may contain local absolute paths; add your own ignore rules as needed. Ignore rules do not untrack existing files. Doctor reports ignored shared sources without changing user ignore rules or the Git index.

## Register projects

The recommended flow is through an Agent Skill. You can also ask the AI to add a local project or remote repository in natural language without remembering a skill name.

The built-in `code-workspace-cli` skill provides command selection, arguments, and troubleshooting references on demand. Dedicated skills still guide project registration and branch reconciliation. For an existing workspace, run `codew install` with a CLI version containing the skill, then start a new Agent session.

Claude Code:

```text
/codew:add-projects /absolute/path/to/project
```

Codex:

```text
$codew-add-projects /absolute/path/to/project
```

The CLI can also register projects directly. Inspect the repository first:

```bash
codew project inspect /absolute/path/to/project
```

Register one project:

```bash
codew project add /absolute/path/to/project \
  --name payments \
  --type backend \
  --context "Payment service for transactions, refunds, and reconciliation." \
  --yes
```

The registered branch is read from the current Git branch. `type` and `context` help an agent understand the project's responsibility and navigation scope.

### Batch registration

Create a project records file, for example `/tmp/projects.json`:

```json
{
  "schemaVersion": 1,
  "projects": [
    {
      "name": "payments",
      "location": "/absolute/path/to/payments",
      "branch": "main",
      "type": "backend",
      "context": "Payment service for transactions, refunds, and reconciliation.",
      "allowUpdateLatest": true
    }
  ]
}
```

Run:

```bash
codew project add --projects-file /tmp/projects.json --yes
```

Each `branch` in a batch file must match the project's actual branch. Project paths must be absolute and are verified through their canonical real paths.

Project declarations are stored in the selected profile file, and absolute locations in `.codew/local.json`. Project add/remove and branch accept-actual change shared configuration; review and commit these changes. Do not edit generated YAML inside `.codew/`.

## Inspect and verify projects

```bash
# List every registered project
codew project list

# Show one project
codew project show payments

# Validate project paths, registered branches, and runtime state
codew project verify payments

# Remove a project and revoke its directory authorization
codew project remove payments --yes
```

`codew project show <project-name>` requires an exact registered project name and does not perform fuzzy search. If a project is not registered, provide its absolute path and add it first.

## Branch alignment

The registered branch is the workspace's desired state. The actual branch is the current Git worktree fact.

```bash
# Inspect registered and actual branches
codew project branch inspect payments

# Check only whether the branches match
codew project branch verify payments

# Switch to the registered branch
codew project branch use-registered payments --yes

# Accept the actual branch and update the registry
codew project branch accept-actual payments --yes
```

By default, `use-registered` switches only to an existing local branch and requires a clean worktree. If the local branch is missing and exactly one remote-tracking branch matches, preflight prints a retry command. `--allow-remote` uses the existing remote-tracking branch. Use `--remote <name>` to explicitly fetch.

```bash
codew project branch use-registered payments --allow-remote --yes
```

Batch `use-registered` and `profile apply` report branch, worktree, write access, and Git index lock blockers before switching any project. In JSON, `data.preflight.writeScope` lists the project write paths and whether each project requires network access.

### Update to the latest upstream

Newly registered projects default to `allowUpdateLatest: true`. Set it to `false` to disable automatic updates:

```yaml
- name: payments
  # other existing fields...
  allowUpdateLatest: false
```

```bash
codew project branch update-latest payments
```

This command fast-forwards only when the branches match, the worktree is clean, and the upstream can be fast-forwarded. Code Workspace does not run stash, reset, rebase, non-fast-forward merge, conflict resolution, or project source edits.

## Agent directory authorization

```bash
codew permissions apply payments --yes
```

The command shows the authorization plan, grants only missing directory access for the selected projects, and verifies the result. It does not revoke additional directories.

Use `--all` only for explicit workspace-wide maintenance:

```bash
codew permissions apply --all --yes
```

Directory authorization is currently provided by the Claude Code and Codex adapters. Other supported tools can still use Skills and SessionStart hooks.

## Update, language, and diagnostics

```bash
# Update Code Workspace-managed content
codew install

# Change the workspace language
codew init --language en-US --yes

# Print the current workspace language
codew language

# Check installation, configuration, projects, permissions, and hook health
codew doctor
```

`codew install` restores generated assets, merges integrations and grants missing access to bound projects while retaining user settings and extra authorizations. Conflicts stop installation before writes; `--force` only replaces reviewed codew-owned content. Use `--dry-run` to inspect the plan.

`codew update` is deprecated and forwards to install without editing options. `update --language/--tools` reports that configuration edits belong to init.

Add `--json` to read-only commands when the result is consumed by automation:

```bash
codew project list --json
codew doctor --json
```

## Shell completion

```bash
codew completion --shell bash
codew completion --shell zsh
```

Save or load the output in the corresponding shell completion configuration.

## Troubleshooting

### `WORKSPACE_NOT_FOUND`

The current directory is not a Code Workspace. Enter an initialized workspace or run:

```bash
codew init .
```

### `PROJECT_BRANCH_MISMATCH`

The registered and actual branches differ. Inspect the project first:

```bash
codew project branch inspect payments
```

Then choose `use-registered`, `accept-actual`, or resolve the branch manually and verify again.

### `WORKSPACE_PERMISSION_MISSING`

The selected project directory is not authorized for the Agent:

```bash
codew permissions apply payments --yes
```

### A SessionStart hook cannot find `codew`

Confirm that the global install directory is still on `PATH`, then run:

```bash
codew doctor
```

## Safety boundaries

- Project paths must come from explicit user input; Code Workspace does not guess them through fuzzy search;
- validation and changes stay within explicitly selected projects;
- branch switching requires a clean worktree;
- remote branch acquisition and remote fetches must be explicitly enabled;
- ordinary commands never stash, reset, rebase, or perform non-fast-forward merges;
- permission commands grant only missing access and do not expand or revoke scope implicitly;
- `.codew/` is ignored by default and local workspace state should not be committed.

## Development

```bash
npm ci
npm test
npm run pack:check
node scripts/check-cli-architecture.js
npm run check
```

Run the CLI from source:

```bash
npm run cli -- --help
node bin/code-workspace.js --version
```

## Design decisions

Architecture decisions and explicitly rejected alternatives are recorded in [`docs/design-decisions.zh-CN.md`](docs/design-decisions.zh-CN.md). Keep that decision log current whenever project scope, Agent integration, CLI contracts, permissions, or hook lifecycle semantics change.

Release history is recorded in [`CHANGELOG.md`](CHANGELOG.md).

## License

MIT
