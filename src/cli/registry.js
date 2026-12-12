const GLOBAL_OPTIONS = {
  help: { type: "boolean" },
  version: { type: "boolean" },
  json: { type: "boolean" },
};

const COMMAND_SUMMARIES = {
  init: "Initialize workspace (path defaults to current directory)",
  install: "Apply shared workspace configuration without a configuration wizard",
  update: "Deprecated alias for install",
  "project bind": "Bind a shared project to a local Git directory",
  "profile list": "List shared profiles and local selection",
  "profile show": "Show a profile declaration",
  "profile use": "Select a profile locally without changing Git branches",
  "profile apply": "Apply a profile by coordinating project branches and installing it",
  "profile create": "Create a shared profile",
  "profile import": "Import a project YAML file as a shared profile",
  "project repository set": "Set a project's shared repository source",
  language: "Print the workspace language",
  "project inspect": "Inspect a Git project without writing files",
  "project add": "Register a project (low-level skill command)",
  "project remove": "Remove a local project",
  "project branch inspect": "Inspect selected projects' registered and actual branches",
  "project branch verify": "Verify selected projects' registered and actual branches match",
  "project branch accept-actual": "Update selected registered branches from actual branches",
  "project branch use-registered": "Switch selected project worktrees to registered branches",
  "project branch update-latest": "Update selected enabled project branches to their latest upstream commits",
  "project list": "List local projects",
  "project show": "Show one local project",
  "project verify": "Validate selected projects",
  "permissions apply": "Apply authorization for selected projects or all projects",
  doctor: "Report workspace health",
  "hook session-start": "Emit the static SessionStart hook payload",
  completion: "Print shell completion script",
};

const COMMANDS = [
  {"path": ["profile", "list"], "args": [], "workspace": "required", "config": [], "interaction": "never", "effects": "read-only", "options": {}},
  {"path": ["profile", "show"], "args": [{"name": "name", "required": false}], "workspace": "required", "config": [], "interaction": "never", "effects": "read-only", "options": {}},
  {"path": ["profile", "use"], "args": [{"name": "name", "required": true}], "workspace": "required", "config": [], "interaction": "required", "effects": "planned-write", "options": {"yes": {"type": "boolean"}}},
  {"path": ["profile", "apply"], "args": [{"name": "name", "required": true}], "workspace": "required", "config": [], "interaction": "required", "effects": "external", "options": {"yes": {"type": "boolean"}, "dry-run": {"type": "boolean"}, "allow-remote": {"type": "boolean"}, "remote": {"type": "string"}, "force": {"type": "boolean"}}},
  {"path": ["profile", "create"], "args": [{"name": "name", "required": true}], "workspace": "required", "config": [], "interaction": "required", "effects": "planned-write", "options": {"from": {"type": "string"}, "yes": {"type": "boolean"}}},
  {"path": ["profile", "import"], "args": [{"name": "name", "required": true}], "workspace": "required", "config": [], "interaction": "required", "effects": "planned-write", "options": {"file": {"type": "string", "required": true}, "yes": {"type": "boolean"}}},
  { path: ["project", "repository", "set"], args: [{ name: "name", required: true }, { name: "url", required: true }], workspace: "required", config: ["complete"], interaction: "required", effects: "planned-write", options: { yes: { type: "boolean" } } },

  { path: ["init"], args: [{ name: "path", required: false }], workspace: "target", config: [], interaction: "optional", effects: "external", options: {
    profile: { type: "string" }, tools: { type: "string" }, "workspace-name": { type: "string" }, "codew-version": { type: "string" }, language: { type: "string" },
    yes: { type: "boolean" }, force: { type: "boolean" },
  } },
  { path: ["install"], args: [{ name: "path", required: false }], workspace: "target", config: [], interaction: "never", effects: "external", options: {
    force: { type: "boolean" }, "dry-run": { type: "boolean" },
  } },
  { path: ["project", "bind"], args: [{ name: "name", required: true }, { name: "path", required: true }], workspace: "required", config: ["projects"], interaction: "required", effects: "planned-write", options: { yes: { type: "boolean" } } },
  { path: ["update"], args: [], workspace: "required", config: [], interaction: "optional", effects: "external", options: {
    tools: { type: "string" }, language: { type: "string" }, force: { type: "boolean" },
  } },
  { path: ["language"], args: [], workspace: "required", config: ["language"], interaction: "never", effects: "read-only", options: {} },
  { path: ["project", "inspect"], args: [{ name: "path", required: true }], workspace: "none", config: [], interaction: "never", effects: "read-only", options: {} },
  { path: ["project", "add"], args: [{ name: "source", required: false }], workspace: "required", config: ["complete"], interaction: "required", effects: "external", options: {
    "project-file": { type: "string" }, "projects-file": { type: "string" }, stdin: { type: "boolean" }, name: { type: "string" }, type: { type: "string" },
    branch: { type: "string" }, repository: { type: "string" }, remote: { type: "string" }, context: { type: "string" }, "context-file": { type: "string" }, yes: { type: "boolean" },
  } },
  { path: ["project", "remove"], args: [{ name: "name", required: true }], workspace: "required", config: ["complete"], interaction: "required", effects: "planned-write", options: { yes: { type: "boolean" } } },
  { path: ["project", "branch", "inspect"], args: [{ name: "name", required: true, variadic: true }], workspace: "required", config: ["projects"], interaction: "never", effects: "read-only", options: {} },
  { path: ["project", "branch", "verify"], args: [{ name: "name", required: true, variadic: true }], workspace: "required", config: ["projects"], interaction: "never", effects: "read-only", options: {} },
  { path: ["project", "branch", "accept-actual"], args: [{ name: "name", required: true, variadic: true }], workspace: "required", config: ["projects"], interaction: "required", effects: "planned-write", options: { yes: { type: "boolean" } } },
  { path: ["project", "branch", "use-registered"], args: [{ name: "name", required: true, variadic: true }], workspace: "required", config: ["projects"], interaction: "required", effects: "external", options: { yes: { type: "boolean" }, "allow-remote": { type: "boolean" }, remote: { type: "string" } } },
  { path: ["project", "branch", "update-latest"], args: [{ name: "name", required: true, variadic: true }], workspace: "required", config: ["projects"], interaction: "never", effects: "external", options: {} },
  { path: ["project", "list"], args: [], workspace: "required", config: ["projects"], interaction: "never", effects: "read-only", options: {} },
  { path: ["project", "show"], args: [{ name: "name", required: true }], workspace: "required", config: ["projects"], interaction: "never", effects: "read-only", options: {} },
  { path: ["project", "verify"], args: [{ name: "name", required: true, variadic: true }], workspace: "required", config: ["projects"], interaction: "never", effects: "read-only", options: {} },
  { path: ["permissions", "apply"], args: [{ name: "name", required: false, variadic: true }], workspace: "required", config: ["projects"], interaction: "required", effects: "planned-write", options: {
    tools: { type: "string" }, all: { type: "boolean" }, yes: { type: "boolean" },
  } },
  { path: ["doctor"], args: [], workspace: "required", config: ["complete"], interaction: "never", effects: "read-only", options: {} },
  { path: ["hook", "session-start"], args: [], workspace: "none", config: [], interaction: "never", effects: "read-only", options: {
    format: { type: "string", required: true },
  } },
  { path: ["completion"], args: [], workspace: "none", config: [], interaction: "never", effects: "read-only", options: { shell: { type: "string" } } },
  { path: ["help"], args: [], workspace: "none", config: [], interaction: "never", effects: "read-only", options: {} },
  { path: ["version"], args: [], workspace: "none", config: [], interaction: "never", effects: "read-only", options: {} },
];

const byPath = new Map(COMMANDS.map((command) => [command.path.join(" "), Object.freeze(command)]));

function getCommand(path) {
  return byPath.get(Array.isArray(path) ? path.join(" ") : String(path || "")) || null;
}

function commandHelpRows() {
  return COMMANDS
    .filter((command) => COMMAND_SUMMARIES[command.path.join(" ")])
    .map((command) => ({
      usage: [
        ...command.path,
        ...command.args.map((argument) => {
          const name = `${argument.name}${argument.variadic ? "..." : ""}`;
          return argument.required ? `<${name}>` : `[${name}]`;
        }),
      ].join(" "),
      summary: COMMAND_SUMMARIES[command.path.join(" ")],
      command,
    }));
}

function validateCommandReference(reference) {
  const tokens = [];
  const input = String(reference || "").trim();
  const pattern = /"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)'|([^\s]+)/g;
  for (const match of input.matchAll(pattern)) tokens.push(match[1] ?? match[2] ?? match[3]);
  if (tokens.length === 0) return { valid: false, reason: "empty command reference" };
  const normalized = tokens.map((token) => /^<[^>]+>$/.test(token) ? "placeholder" : token);
  try {
    const parsed = require("./parser").parse([process.execPath, "code-workspace", ...normalized]);
    return {
      valid: true,
      command: parsed.command,
      options: Object.keys(parsed.options),
      args: parsed.args,
    };
  } catch (error) {
    return { valid: false, reason: `${error.code || "CLI_ERROR"}: ${error.message}` };
  }
}

module.exports = { COMMANDS: Object.freeze(COMMANDS), GLOBAL_OPTIONS: Object.freeze(GLOBAL_OPTIONS), commandHelpRows, getCommand, validateCommandReference };
