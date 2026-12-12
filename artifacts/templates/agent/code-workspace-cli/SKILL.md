---
name: code-workspace-cli
description: Choose and use Code Workspace CLI commands for workspace setup, installation, project registration or binding, business profiles, and project diagnostics. Consult when a task needs codew operations or command recovery; ordinary project coding does not require loading the full reference.
---

# Code Workspace CLI

Use `codew` from the workspace root; `code-workspace` is an equivalent executable. Read [commands](references/commands.md) for the relevant operation's arguments and effects, or [troubleshooting](references/troubleshooting.md) when a command fails. Load only the reference needed for the task.

## Choose by intent

| Intent | Operation |
| --- | --- |
| Create a workspace, change language/tools, explicitly migrate a legacy workspace | `codew init` |
| Restore an existing codew.json or apply pulled team configuration | `codew install` |
| Use a local copy of an already declared project | `codew project bind <name> <path> --yes --json` |
| Register a new local or remote project | Use the `codew-add-projects` skill; an explicit natural-language request to add is sufficient |
| Select a business profile | `codew profile use <name> --yes --json` for selection only; use `codew profile apply <name> --dry-run --json` and `--yes --json` only for authorized full activation |
| Resolve expected/actual branch differences | Use the `codew-resolve-branch` skill |
| Prepare selected project code for work | Follow SessionStart's targeted verification and `codew project branch update-latest <name> --json` gate |
| Diagnose the entire workspace | `codew doctor --json`, when workspace-wide maintenance is requested |

## Boundaries

- Stay within the requested project/profile scope. An unregistered project in an ordinary coding task is not permission to add it. When business identity is uncertain, inspect profile declarations before suggesting registration; do not scan unrelated worktrees.
- Team intent lives in `codew.json` and referenced `codew-projects/*.yaml`; local selection and bindings live in `.codew/local.json`. `.codew/state.json` and generated configuration are installation records, not team input. Use supported CLI operations rather than editing these files to bypass checks.
- `profile use` changes selection only. `profile apply` is the explicit full-activation orchestration: it preflights, switches required project branches, verifies, selects, and installs. Neither command updates project code. Install can clone missing repositories for the entire selected profile, but never switches, pulls, or resets existing repositories. Do not run whole-profile installation merely to repair one project unless that scope is authorized.
- Use `--json` for machine-readable results. Check `ok`, `diagnostics`, and per-project results before continuing. Warnings can accompany success; failures can retain completed acquisitions.
- Explain concrete write effects and reuse existing authorization for the same plan. Ask only for missing inputs, unresolved choices, or an expansion of scope. `--yes` bypasses CLI confirmation; it does not grant authorization. Never add `--force` merely to silence a conflict.
- Use the specialized skills for project registration and branch choices; this reference does not override their checks. Do not clone separately, guess bindings, change team branches to suppress a mismatch, or improvise Git reset/stash recovery.
