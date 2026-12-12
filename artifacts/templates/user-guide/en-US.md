# Code Workspace User Guide

Run the commands below in your workspace directory, and start Codex or Claude Code from that directory.

## 1. Get started

**Join an existing team workspace**: clone the workspace, then run:

```bash
codew install
```

Configured remote projects are downloaded into `<workspace-directory>-projects/` beside your workspace.

Want to use a project you already have locally? Bind it before installing:

```bash
codew project bind <project-name> /absolute/path/to/project --yes
codew install
```

**Create a new workspace**: run `codew init` in your chosen workspace directory, follow the prompts to select a language and AI tools, then add projects.

## 2. Add projects

Enter this in your AI conversation, replacing the example path with your Git project path:

Codex:

```text
$codew-add-projects /absolute/path/to/project
```

Claude Code:

```text
/codew:add-projects /absolute/path/to/project
```

You can also replace the path with a remote repository address and tell the AI which branch to use. Review and confirm the project details when prompted.

## 3. Start developing

Tell the AI the project name and task, for example: “Fix the login endpoint error in easygo-backend.”

To find a project name or view its details, run in your terminal:

```bash
codew project list
codew project show <project-name>
```

## Collaborate and switch business profiles

- **Share your workspace**: commit `codew.json`, the referenced business configurations in `codew-projects/`, and `.gitignore`; you do not need to commit `.codew/`. Keep team-authored instructions and Skills too.
- **After pulling team configuration**: run `codew install` to apply it. Update code in existing projects with Git as usual.
- **Switch business profiles**: replace `business02` below with a profile name from the list.

```bash
codew profile list
codew profile use business02 --yes
codew install
```

For one explicit flow that coordinates branches, selects the profile, and installs, preview and then apply it:

```bash
codew profile apply business02 --dry-run
codew profile apply business02 --yes
```

`profile use` does not switch Git branches in existing projects. `profile apply` switches required branches only after a complete preflight and then installs. If a branch mismatch or uncommitted worktree change is reported, resolve it and retry.

## Troubleshooting

Run `codew doctor`, follow its guidance, then retry `codew install`. If a local project directory is missing, use the `project bind` command shown above.
