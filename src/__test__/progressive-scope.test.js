const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");

const packageRoot = path.resolve(__dirname, "..", "..");
const cli = path.join(packageRoot, "bin", "code-workspace.js");

function temporaryRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "code-workspace-progressive-"));
}

function run(cwd, args) {
  return spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
}

function envelope(result) {
  return JSON.parse(result.stdout);
}

function gitRepository(parent, name) {
  const directory = path.join(parent, name);
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, "package.json"), JSON.stringify({ name }));
  spawnSync("git", ["init", "-b", "main"], { cwd: directory, stdio: "ignore" });
  spawnSync("git", ["config", "user.email", "demo@example.com"], { cwd: directory });
  spawnSync("git", ["config", "user.name", "Demo"], { cwd: directory });
  spawnSync("git", ["add", "."], { cwd: directory });
  spawnSync("git", ["commit", "-m", "init"], { cwd: directory, stdio: "ignore" });
  return fs.realpathSync(directory);
}

function projectRecord(name, location, context = name) {
  return { name, location, branch: "main", type: "backend", context };
}

test("an unrelated project branch mismatch does not block adding a clean project", () => {
  const parent = temporaryRoot();
  const workspace = path.join(parent, "workspace");
  fs.mkdirSync(workspace);
  const a = gitRepository(parent, "a");
  const b = gitRepository(parent, "b");
  const c = gitRepository(parent, "c");
  assert.equal(run(workspace, ["init", ".", "--tools", "none", "--yes", "--json"]).status, 0);

  const initialFile = path.join(parent, "initial.json");
  fs.writeFileSync(initialFile, JSON.stringify({ schemaVersion: 1, projects: [projectRecord("a", a), projectRecord("b", b)] }));
  assert.equal(run(workspace, ["project", "add", "--projects-file", initialFile, "--yes", "--json"]).status, 0);
  assert.equal(spawnSync("git", ["switch", "-c", "feature/unrelated"], { cwd: b, stdio: "ignore" }).status, 0);

  const cleanFile = path.join(parent, "clean.json");
  fs.writeFileSync(cleanFile, JSON.stringify({ schemaVersion: 1, projects: [projectRecord("c", c)] }));
  const added = run(workspace, ["project", "add", "--projects-file", cleanFile, "--yes", "--json"]);
  assert.equal(added.status, 0, added.stdout);
  assert.equal(envelope(added).data.project.name, "c");
});

test("permissions apply requires a scope and grants only selected projects unless --all is explicit", () => {
  const parent = temporaryRoot();
  const workspace = path.join(parent, "workspace");
  fs.mkdirSync(workspace);
  const a = gitRepository(parent, "a");
  const b = gitRepository(parent, "b");
  assert.equal(run(workspace, ["init", ".", "--tools", "claude", "--yes", "--json"]).status, 0);
  const file = path.join(parent, "projects.json");
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, projects: [projectRecord("a", a), projectRecord("b", b)] }));
  assert.equal(run(workspace, ["project", "add", "--projects-file", file, "--yes", "--json"]).status, 0);

  const settingsFile = path.join(workspace, ".claude", "settings.local.json");
  const settings = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  delete settings.permissions;
  fs.writeFileSync(settingsFile, `${JSON.stringify(settings, null, 2)}\n`);

  const missing = run(workspace, ["permissions", "apply", "--json"]);
  assert.equal(missing.status, 1);
  assert.equal(envelope(missing).diagnostics[0].code, "CLI_PROJECT_SCOPE_REQUIRED");

  const conflict = run(workspace, ["permissions", "apply", "--all", "a", "--json"]);
  assert.equal(conflict.status, 1);
  assert.equal(envelope(conflict).diagnostics[0].code, "CLI_OPTION_CONFLICT");

  const selected = run(workspace, ["permissions", "apply", "a", "--yes", "--json"]);
  assert.equal(selected.status, 0, selected.stderr);
  assert.deepEqual(envelope(selected).data.projects, ["a"]);
  assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile, "utf8")).permissions.additionalDirectories, [a]);

  const all = run(workspace, ["permissions", "apply", "--all", "--yes", "--json"]);
  assert.equal(all.status, 0, all.stderr);
  assert.deepEqual(envelope(all).data.projects, ["a", "b"]);
  assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile, "utf8")).permissions.additionalDirectories, [a, b]);
});

test("context command is removed", () => {
  const root = temporaryRoot();
  const result = run(root, ["context", "--json"]);
  assert.equal(result.status, 1);
  assert.equal(envelope(result).diagnostics[0].code, "CLI_UNKNOWN_COMMAND");
});
