# Commands and effects

## Invocation and results

Run workspace operations from the workspace root. Use `codew help` or a command's `--help` for the installed version's syntax. `codew version --json` reports the running version. `--json` is a global option; `--yes`, `--force`, and `--dry-run` are command-specific. Install does not accept `--yes`, `--profile`, language, or tool options. `update` is a deprecated install alias; use install for new workflows.

JSON responses contain `schemaVersion`, `ok`, `command`, `data`, and `diagnostics`. Single-project branch commands return facts directly in `data`; multi-project commands return ordered `data.results` and a summary. Pass each project as a separate argument, not a comma-separated list. A failed batch can still have successful members: inspect every result and report only confirmed outcomes. Read diagnostic `code`, `message`, `remediation`, and any retained effects; do not infer rollback from `ok: false`.

## Workspace setup and installation

```bash
codew init . --workspace-name team-workspace --tools codex,claude --language zh-CN --yes --json
codew init . --language en-US --yes --json
codew install --dry-run --json
codew install --json
```

Init creates or edits team configuration and then installs it. In automation provide the requested choices explicitly rather than relying on wizard defaults. Changing language/tools affects the shared declaration. Init may save configuration even if installation fails; inspect `configurationSaved` and `installationApplied` diagnostics before retrying installation.

Install reads existing shared configuration and the locally selected profile, acquires missing projects, and regenerates managed files and permissions. The default clone destination is the sibling `../<workspace-directory>-projects/<project-name>`. Explicit bindings take precedence. Unknown occupied directories are not adopted or overwritten. Dry-run makes no network requests or persistent writes and cannot prove remote access or branch availability.

## Discover, register, bind, and remove projects

```bash
codew project list --json
codew project show <name> --json
codew project inspect <absolute-path> --json
codew language --json
codew project bind <name> <absolute-path> --yes --json
codew project repository set <name> <repository-url> --yes --json
codew project remove <name> --yes --json
```

List shows metadata for the selected profile; use it when the target is ambiguous. Show requires a known exact name. Inspect reads a local Git worktree; it does not accept remote URLs. Language supplies workspace language and context labels.

Bind changes local directory mapping; the same project name shares that binding across profiles. It does not switch branches or install workspace artifacts. Follow with install when applying workspace configuration is requested; otherwise repair targeted permissions if needed. Repository set changes the selected profile's team source without changing Git remotes or cloning. Remove unregisters the project from the selected profile and adjusts local configuration/permissions; it does not delete its repository.

For new projects follow `codew-add-projects`, including evidence, context, and plan review. Its batch transport is:

```bash
codew project add --projects-file <temporary-json-file> --yes --json
```

The input uses `schemaVersion: 1` and a nonempty `projects` array. Each record needs `name`, `branch`, `type`, `context`, plus local `location` or remote `repository`. A remote record omits location and requires an explicit branch. Local records may specify repository to resolve multiple remotes. The CLI detects a sole remote, accepts no remote with a warning, and rejects ambiguous sources. JSON input cannot be combined with positional metadata flags such as `--branch`, `--repository`, or `--remote`.

Equivalent low-level single-record examples (use the registration skill to prepare the metadata):

```bash
codew project add <absolute-path> --name backend --type service --context-file <context-file> --yes --json
codew project add <absolute-path> --name backend --type service --context-file <context-file> --remote origin --yes --json
codew project add <repository-url> --name backend --branch main --type service --context-file <context-file> --yes --json
```

Remote context is user-supplied until code has been inspected. There is no context-update command; do not invent one or remove/re-add projects to rewrite context. Registration may retain successfully acquired repositories after a later failure; retry the confirmed input after correcting the cause.

## Business profiles

```bash
codew profile list --json
codew profile show <name> --json
codew profile create <name> --from <existing-profile> --yes --json
codew profile import <name> --file <projects-yaml> --yes --json
codew profile use <name> --yes --json
codew profile apply <name> --dry-run --json
codew profile apply <name> --yes --json
```

List reports `defaultProfile` (team default), `desiredProfile` (local selection or default), and `appliedProfile` (last successful installation). Equal names do not prove the configuration is current. Show reads declarations without inspecting repositories. Create/import add shared profile files and manifest references but do not select them. Import expects `schemaVersion: 1` and a projects array; legacy local locations, if supplied, become local bindings rather than shared paths.

`profile apply` derives the project set from the target profile, runs a complete preflight and install preview, switches only required branches through the same safety rules as `project branch use-registered`, verifies them, writes the local selection, and runs install. It supports `--allow-remote`, `--remote <name>`, `--force`, and `--dry-run`. A blocked preflight changes no branches or selection. If a branch operation fails after preflight, report every project result and do not claim installation. If install fails after selection, report `activeProfileApplied: true` and `installationApplied: false`; retry install after fixing the issue. Never infer authorization for branch switching or remote fetches merely because profile apply offers them.

For a requested business change:

1. Read profile list and the requested profile declaration; resolve an ambiguous business name with the user. Do not change the team default for a personal switch.
2. For selection only, use profile use; this updates local selection without touching Git branches. For an explicitly requested full activation, run profile apply --dry-run, review the complete project and install plan, then run profile apply --yes when the scope is authorized. Either way, discard cached project paths, expected branches, verification results, and branch-dependent context from the previous profile.
3. Re-read relevant selected projects. Coordinate mismatched existing worktrees through `codew-resolve-branch`; switching business does not authorize accepting arbitrary actual branches into team configuration. A full-business preparation request covers that profile's projects; a single-project task remains targeted.
4. When installation is requested, use profile apply for the full flow, or run the targeted branch commands followed by install for the stable step-by-step path. If a required project lacks a repository, obtain an explicit local binding or an authorized shared source. Do not report the business as installed after profile use alone.
5. Before coding, follow targeted verification and update-latest from the workspace entry guidance. Installation success alone is not code-work readiness.

## Branches and project readiness

```bash
codew project verify <project-a> <project-b> --json
codew project branch inspect <project-a> <project-b> --json
codew project branch verify <project-a> <project-b> --json
codew project branch use-registered <project-a> <project-b> --allow-remote --yes --json
codew project branch accept-actual <project-a> <project-b> --yes --json
codew project branch update-latest <project-a> <project-b> --json
```

Verify checks only selected projects. Branch inspect/verify are read-only. Use-registered switches local worktrees; `--allow-remote` permits creating a tracking branch from an existing unique remote-tracking ref without fetching. Explicit `--remote <remote-name>` authorizes fetch for branch acquisition; do not infer that authorization. Accept-actual changes the selected profile's shared expected branches and leaves worktrees unchanged. Use the branch skill for availability checks and choices.

Update-latest enforces `allowUpdateLatest` itself and can fetch and fast-forward enabled branches. Always call it after successful targeted verification or branch reconciliation before code work; do not read configuration to decide to skip it. Proceed only on `update`, `skip/already-latest`, or `skip/disabled`; reread project files if `fastForwarded: true`. Stop on other results without improvising pull/reset/stash.

## Permissions and diagnostics

```bash
codew permissions apply <name> --yes --json
codew doctor --json
```

Permissions apply changes supported Agent directory grants for the selected project; it does not register, bind, or clone projects. Use explicit project names for ordinary work. Doctor examines the whole workspace, so reserve it for an explicit workspace diagnosis or maintenance task.
