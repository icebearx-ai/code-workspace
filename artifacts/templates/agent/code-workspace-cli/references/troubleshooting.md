# Command recovery

Read the returned diagnostic and its remediation first; these examples do not replace current CLI facts. Retry after resolving the cause, not in an unchanged loop. Keep unrelated projects outside the task.

| Situation | Next step |
| --- | --- |
| `PROJECT_NOT_FOUND` | If business identity is uncertain, inspect `codew profile list --json` and relevant `codew profile show <name> --json` declarations. Ask about selection before changing it. If truly undeclared, obtain a local path or remote source and permission to register through `codew-add-projects`. Never use show as fuzzy search. |
| `PROJECT_BINDING_MISSING` | For a supplied existing copy use `codew project bind <name> <path> --yes --json`. For a declared remote, explain that `codew install --json` acquires the entire selected profile; run it within authorized installation scope. A local-only project needs a binding or an authorized source change. |
| Invalid binding or an occupied clone destination | Preserve the directory. Ask for the intended existing copy or another explicit binding. Do not delete the directory, silently rebind, or clone over it. |
| `PROJECT_REMOTE_AMBIGUOUS` | Ask which source to share. For batch input set its repository URL explicitly; positional add can use `--remote`. Do not guess origin. |
| `PROJECT_REPOSITORY_MISSING` | This can be a successful local-only registration warning. Explain that teammates must bind a copy. Set a source only when the user provides one. |
| `PROJECT_REPOSITORY_UNCONFIRMED` | An explicit local binding is authoritative even when its remotes differ. Report the warning; do not rewrite remotes or shared sources automatically. |
| `PROJECT_BRANCH_MISMATCH` | Use `codew-resolve-branch` for the selected projects. Accepting the actual branch edits team configuration; it is not a generic repair for a wrong business selection. |
| Branch unavailable, unclean worktree, or update-latest failure | Follow the branch skill and diagnostic. Preserve local work. Do not auto-stash, reset, fetch, or change shared branches to suppress the error. |
| `WORKSPACE_MANIFEST_MISSING` | For a new workspace use init within setup scope. For a team clone, check that codew.json and its referenced profile files were included; do not invent a replacement configuration. |
| `CODEW_VERSION_MISMATCH` | Use the CLI version required by codew.json. Force does not bypass this; do not rewrite the team version merely to match your machine. |
| `PROJECT_PROFILE_MIGRATION_REQUIRED` | Explain the explicit init migration requested by the diagnostic; do not migrate silently during ordinary code work. |
| `MANAGED_FILE_UNKNOWN` or `GENERATED_CONFIG_MODIFIED` | Inspect the conflicting file and source. Preserve user changes and resolve the intended result before using any supported overwrite option. Never add force as an automatic retry. |
| Clone/authentication/network failure | Report the affected repository and remediation. Use the user's Git credentials setup; never put tokens/passwords in shared URLs or command output. Retry after access or source is corrected. |

## Partial progress

- In batch branch operations, read `data.results` independently. A failed member does not undo successful members or authorize retrying all mutations blindly.
- Installation and registration may retain acquired repositories. Read `diagnostics` for retained effects and reuse the confirmed request after fixing the cause; do not delete completed repositories to simulate rollback.
- `profile use` success only means local selection changed. A failed install may leave `desiredProfile` different from `appliedProfile`; report this distinction and resume preparation without claiming completion. `profile apply` additionally reports branch summaries and `activeProfileApplied` / `installationApplied`; use those fields rather than assuming one failed stage rolled back another.
- After binding, installation, or profile changes, refresh the relevant project facts. Resume code work only through the normal targeted readiness gate.
