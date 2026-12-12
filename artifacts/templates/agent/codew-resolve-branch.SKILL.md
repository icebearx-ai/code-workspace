---
name: codew-resolve-branch
description: Resolve `PROJECT_BRANCH_MISMATCH` for one or more already selected Code Workspace projects before project work. Use this Skill whenever targeted verification reports registered/actual branch mismatches; it gathers canonical facts, presents a deterministic structured choice, delegates every automatic direction to the branch CLI, and verifies branch alignment.
---

# Resolve Workspace Project Branches

Resolve only the already selected registered project or projects. This Skill owns branch reconciliation only; the Workspace Agent guidance decides whether project work can resume. For a business change, consult `code-workspace-cli` first, refresh selected-project facts, and distinguish the locally desired profile from the installed profile. Never accept actual branches just to hide a wrong business selection.

## Inspect canonical facts

Run one command from the Workspace for all selected projects whose targeted verification reported `PROJECT_BRANCH_MISMATCH`. Pass each project name as a separate argument; do not join names with commas:

```bash
codew project branch inspect "<project-a>" "<project-b>" --json
```

For one project, require the existing standard envelope whose `data` contains all of: `project.name`, `project.location`, `registeredBranch`, `actualBranch`, `matches`, `worktreeClean`, `registeredBranchExists`, and `remoteBranchCandidates`. For several projects, read the ordered `data.results`; each successful result contains those facts in its `data`, while failed results are explained by the top-level diagnostics. Do not infer or independently inspect missing values.

Keep failed inspections paused and exclude them from the choice, but continue with every project whose canonical facts were returned. If no project was inspected successfully, report the collected diagnostics and stop.

If `matches` is already true, omit that project from the choice and proceed to branch-alignment verification. Do not inspect or include projects outside the already selected scope.

## Keep the ASK structure stable

Reuse an already explicit, valid user choice for the same inspected projects and effects; ask only for unresolved choices. If new facts invalidate a choice or expand its effect, clarify that project before writing. When asking, different models may choose different wording, but preserve the following presentation shape so users can scan the same information consistently:

```text
[mismatch introduction and request for a decision]

[multi-project only: A:] [project name]
[registered-branch label]: [registered branch][optional annotation when the branch is missing locally]
[actual-branch label]: [actual branch][optional annotation when the worktree is unclean]

[multi-project only: B:] [project name]
[registered-branch label]: [registered branch][optional annotation]
[actual-branch label]: [actual branch][optional annotation]

[continue in inspection order, with one blank line between project blocks]

[choice prompt; for one project, state that only available choices are shown]
1. [use the registered branch — switch the local worktree; keep the shared declaration]
2. [accept the actual branch — change this business profile’s shared expected branch; keep the worktree]
3. [handle manually without an automatic Git operation]

[request a decision for each project]

[multi-project only: reply-format heading]
[explain that one number applies to every project, while labelled selections such as A1 B2 C3 apply per project]
[explain that labels are case-insensitive and commas, spaces, or line breaks are accepted as separators]

[multi-project only, and only when a choice is unavailable: important-notes heading]
[project label]: choice 1 is unavailable — [one canonical reason]
[one line for each additional project/reason]

[multi-project only: explain that an unavailable selection is re-asked only for that project, valid selections are retained, and no state changes occur until every selection is valid and complete]
```

Ask rules:

- Replace the bracketed instructions with user-facing text without exposing them. Keep inspection order, three non-bulleted lines per project, blank lines between projects, and only the two abnormal annotations shown in the template.
- Choice 1 is available when the worktree is clean and either the registered branch exists locally or exactly one `remoteBranchCandidates` entry is available. When only a remote-tracking candidate is available, explain that choosing 1 will create a local tracking branch; do not fetch implicitly. Choices 2 and 3 remain available. Do not recommend a default or invent another recovery direction.
- For one project, omit everything marked multi-project only, state that only available choices are shown, and preserve the semantic numbers of those choices.
- For several projects, keep stable letter labels and all three choices. Include every applicable unavailable reason, with one project and one reason per line.
- Accept either one bare number for every project or labelled selections, never both. In labelled mode, accept partial replies, but treat unknown labels or options and duplicate or conflicting labels as invalid. Retain other valid selections and re-ask only for missing, unavailable, or invalid projects.
- Do not mutate state until all choices are valid and complete. If an ASK control cannot preserve the template, use a normal user-facing question.

## Apply valid choices through the CLI

- Group every project that selected choice 1 into one `codew project branch use-registered "<project-a>" "<project-b>" --allow-remote --yes --json` invocation. Include only projects for which choice 1 is available. `--allow-remote` is harmless for projects whose local registered branch already exists and permits creation only from an existing unique remote-tracking branch.
- Group every project that selected choice 2 into one `codew project branch accept-actual "<project-a>" "<project-b>" --yes --json` invocation.
- For choice 3, keep that project paused until the user confirms manual resolution is complete. Do not reuse any pre-resolution branch facts.

If the registered branch is absent both locally and from remote-tracking refs, do not add `--remote` automatically. Tell the user that an explicit direct CLI invocation such as `project branch use-registered <name> --remote origin --yes --json` is required to authorize network fetch.

After all choices are valid and complete, run each non-empty automatic direction group once. If `use-registered` returns `data.preflight.ok: false`, all branch switches in that group are blocked. Report the diagnostics together. For `PROJECT_GIT_WRITE_RESTRICTED`, use `data.preflight.writeScope` or the single project's diagnostic `authorization` to request any required authorization for the whole retry. Include the paths and network requirement. For `PROJECT_GIT_PERMISSION_DENIED`, report the affected path. For `PROJECT_GIT_INDEX_LOCKED`, report the lock and wait for its holder to finish before retrying. Inspect ordered results for failures that occur after preflight. Continue with the other automatic direction group even when the first group contains failures. Do not fall back to direct Git commands, direct Workspace configuration editing, or an improvised recovery direction.

## Verify branch alignment in one targeted batch

After both automatic direction groups finish, collect projects whose operations succeeded or skipped together with projects that were already matching during inspection, discard their cached branch-dependent context, and run one branch-only verification. After the user confirms one or more manual resolutions, verify those confirmed projects the same way:

```bash
codew project branch verify "<project-a>" "<project-b>" --json
```

Use each result independently. A successful result means branch reconciliation is complete and branch alignment has been verified for that project; a failed result remains unresolved. Complete all independent automatic operations and branch verification before giving one consolidated report of inspected failures, successful changes, skips, branch-verification failures, and projects awaiting manual handling.

Hand successful projects back to the Workspace Agent guidance. Later non-branch project issues do not reopen or fail this Skill. If later branch drift is observed, the Agent may invoke this Skill again. Do not inspect any registered project outside the selected scope.

Keep the local/shared effects explicit in the choice labels above. In shared workspaces, accept-actual changes the selected profile project file (or the inline declaration for v1), so teammates will receive the new expectation. In legacy workspaces it changes the local registry. Switching to the registered branch changes only the selected worktree.

Business selection is local. Use `codew profile list --json` if business identity is relevant; a user-requested `codew profile use <name> --yes --json` changes the expected branches but does not switch worktrees. For explicitly authorized full activation, `codew profile apply <name> --dry-run --json` and then `--yes --json` coordinate the profile's projects through the same safety rules, verify branches, select the profile, and install. Otherwise coordinate the selected projects through the branch commands above, then run `codew install` when workspace installation is requested. Do not change another profile or use accept-actual merely to hide a business mismatch.
