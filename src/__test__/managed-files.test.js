const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { saveState } = require("../core/config");
const { sha256 } = require("../core/fs");
const { loadInitManifest } = require("../core/init");
const {
  inspectManagedFiles,
  installManagedFiles,
  loadManagedManifest,
} = require("../core/managed-files");
const { workspaceGuide } = require("../core/language");
const { applyLegacyExtensionCleanup, legacyExtensionDiagnostics, planLegacyExtensionCleanup } = require("../core/legacy-extensions");

function baseline(tools = ["claude", "codex"]) {
  void tools;
  return fs.mkdtempSync(path.join(os.tmpdir(), "managed-files-"));
}

test("workspace-owned templates use one idempotent managed-file mechanism", () => {
  const root = baseline();
  const manifest = loadInitManifest();
  const first = installManagedFiles(root, manifest, ["claude", "codex"]);
  assert.equal(first.length, manifest.managedFiles.length);
  assert.equal(first.filter((entry) => entry.action === "write").length, manifest.managedFiles.length);

  const second = installManagedFiles(root, manifest, ["claude", "codex"]);
  assert.equal(second.filter((entry) => entry.action === "write").length, 0);
  const inspected = inspectManagedFiles(root, manifest, ["claude", "codex"]);
  assert.equal(inspected.current.length, manifest.managedFiles.length);
  assert.deepEqual(inspected.managedOld, []);
  assert.deepEqual(inspected.replaceable, []);
  assert.deepEqual(inspected.unknown, []);
  assert(inspected.files.some((entry) => entry.provenance.kind === "template"));
  assert(!inspected.files.some((entry) => entry.provenance.kind === "patch"));
  assert(inspected.files.some((entry) => entry.provenance.kind === "builtin-agent"));
});

test("managed-file planning prevents partial writes when one target is unknown", () => {
  const root = baseline();
  const manifest = loadInitManifest();
  installManagedFiles(root, manifest, ["claude", "codex"]);
  const target = path.join(root, "USER_GUIDE.md");
  fs.appendFileSync(target, "\nunknown local edit\n");

  assert.throws(
    () => installManagedFiles(root, manifest, ["claude", "codex"]),
    /Managed file contains unknown changes/
  );
  assert.match(fs.readFileSync(target, "utf8"), /unknown local edit/);
});

test("a previous installed fingerprint is a safe generic upgrade input", () => {
  const root = baseline(["codex"]);
  const manifest = loadInitManifest();
  const entry = manifest.managedFiles.find((item) => item.id === "workspace-user-guide");
  const target = path.join(root, entry.target);
  const previous = Buffer.from("previous managed output\n");
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, previous);
  saveState(root, {
    schemaVersion: 2,
    managedFiles: {
      [entry.target]: {
        artifactId: entry.id,
        installedSha256: sha256(previous),
      },
    },
  });

  const result = installManagedFiles(root, manifest, ["codex"]);
  const upgraded = result.find((item) => item.id === entry.id);
  assert.equal(upgraded.reason, "managed-old");
  assert.match(fs.readFileSync(target, "utf8"), /Code Workspace/);
});

test("managed files respect selected tools while the user guide remains tool-neutral", () => {
  const root = baseline(["codex"]);
  const manifest = loadInitManifest();
  const result = installManagedFiles(root, manifest, ["codex"]);
  assert.equal(result.length, 9);
  assert(!result.some((entry) => entry.target.startsWith(".claude/")));
  assert(!result.some((entry) => entry.target === "CLAUDE.md"));
  assert(!result.some((entry) => entry.target === "AGENTS.md"));
  assert(!result.some((entry) => entry.target === "AGENT.md"));
  assert(!result.some((entry) => entry.target.includes("zhuiyi-jira-")));
  assert(!result.some((entry) => entry.target.includes("zhuiyi-jira-issue-fix-summary")));
  assert(result.some((entry) => entry.target === "USER_GUIDE.md"));
  assert(!result.some((entry) => entry.target === "USER_GUIDE.zh-CN.md"));
  assert(!result.some((entry) => entry.target.startsWith("openspec/")));
});

test("changing the selected tools removes previously managed tool assets", () => {
  const root = baseline(["codex"]);
  const manifest = loadInitManifest();
  installManagedFiles(root, manifest, ["codex"]);
  const changed = installManagedFiles(root, manifest, []);
  assert(!changed.some((entry) => entry.action !== "remove" && entry.target === "AGENTS.md"));
  assert(changed.some((entry) => entry.action === "remove" && entry.target === ".codex/skills/codew-add-projects/SKILL.md"));
  assert(!fs.existsSync(path.join(root, ".codex/skills/codew-add-projects/SKILL.md")));
  assert(fs.existsSync(path.join(root, "USER_GUIDE.md")));
});

test("workspace guide uses the selected workspace language at one stable target", () => {
  const root = baseline(["codex"]);
  const manifest = loadInitManifest();
  installManagedFiles(root, manifest, ["codex"], {
    variables: { WORKSPACE_LANGUAGE: "en-US", WORKSPACE_USER_GUIDE: workspaceGuide("en-US") },
  });
  const guide = fs.readFileSync(path.join(root, "USER_GUIDE.md"), "utf8");
  assert.match(guide, /^# Code Workspace User Guide/m);
  assert.doesNotMatch(guide, /SessionStart|Hook/);
  assert.match(guide, /codew project show <project-name>/);
  assert.doesNotMatch(guide, /PTY|heredoc|project add --projects-file/);
  assert.doesNotMatch(guide, /Workspace skills|codew-resolve-branch|zhuiyi-jira/);
  assert(!fs.existsSync(path.join(root, "USER_GUIDE.zh-CN.md")));
});

test("branch Skill stays static across artifact languages and keeps one ASK structure", () => {
  const manifest = loadInitManifest();
  const installed = [];
  for (const language of ["zh-CN", "en-US"]) {
    void language;
    const skill = fs.readFileSync(path.join(__dirname, "..", "..", "artifacts", "templates", "agent", "codew-resolve-branch.SKILL.md"), "utf8");
    installed.push(skill);
    assert.doesNotMatch(skill, /\{\{WORKSPACE_LANGUAGE\}\}|branchAsk|Workspace ASK language|Requirement:|Scenario:|zh-CN|en-US/);
    assert.match(skill, /\[mismatch introduction and request for a decision\]/);
    assert.match(skill, /three non-bulleted lines per project/);
    assert.match(skill, /blank lines between projects/);
    assert.match(skill, /For one project, omit everything marked multi-project only/);
    assert.match(skill, /state that only available choices are shown/);
    assert.match(skill, /Choices 2 and 3 remain available/);
    assert.match(skill, /Include every applicable unavailable reason, with one project and one reason per line/);
    assert.match(skill, /Accept either one bare number for every project or labelled selections, never both/);
    assert.doesNotMatch(skill, /Single-project example|Multi-project example|project verify|project list/);
  }
  assert.equal(installed[0], installed[1]);
});

test("branch Skill includes reusable model-behavior eval cases", () => {
  const skill = fs.readFileSync(path.join(__dirname, "..", "..", "artifacts", "templates", "agent", "codew-resolve-branch.SKILL.md"), "utf8");
  assert.match(skill, /A1 B2 C3/);
});

test("core managed files no longer own Monitor hooks", () => {
  const root = baseline(["codex"]);
  const manifest = loadInitManifest();
  const disabled = installManagedFiles(root, manifest, ["codex"]);
  assert.equal(disabled.length, 9);
  assert(!fs.existsSync(path.join(root, ".codex", "hooks.json")));
  assert.equal(installManagedFiles(root, manifest, ["codex"]).length, 9);
});

test("Claude selection installs only the Claude root instruction template", () => {
  const root = baseline(["claude"]);
  const manifest = loadInitManifest();
  const result = installManagedFiles(root, manifest, ["claude"]);
  assert(result.some((entry) => entry.target === ".claude/skills/codew-add-projects/SKILL.md"));
  assert(!result.some((entry) => entry.target === "CLAUDE.md"));
  assert(!result.some((entry) => entry.target === "AGENTS.md"));
  assert(!result.some((entry) => entry.target.includes("zhuiyi-jira-")));
  assert(!result.some((entry) => entry.target.includes("zhuiyi-jira-issue-fix-summary")));
  assert(!fs.existsSync(path.join(root, "CLAUDE.md")));
  assert(!fs.existsSync(path.join(root, ".codex/skills/codew-add-projects/SKILL.md")));
  assert(fs.existsSync(path.join(root, ".claude", "skills", "codew-resolve-branch", "SKILL.md")));
});

test("manifest-owned render values must be declared strings", () => {
  const manifest = loadInitManifest();
  const modified = JSON.parse(JSON.stringify(manifest));
  const entry = modified.managedFiles.find((item) => item.id === "workspace-user-guide");
  entry.render.values = { WORKSPACE_USER_GUIDE: true };
  const file = path.join(os.tmpdir(), `managed-render-${process.pid}-${Date.now()}.json`);
  fs.writeFileSync(file, `${JSON.stringify(modified, null, 2)}\n`);
  try {
    assert.throws(() => loadManagedManifest(file), /Invalid managed file render value/);
  } finally {
    fs.unlinkSync(file);
  }
});

test("the unified manifest rejects passive source fingerprint changes before installation", () => {
  const manifest = loadInitManifest();
  const modified = JSON.parse(JSON.stringify(manifest));
  modified.managedFiles[0].desired.sha256 = "0".repeat(64);
  const file = path.join(os.tmpdir(), `managed-manifest-${process.pid}-${Date.now()}.json`);
  fs.writeFileSync(file, `${JSON.stringify(modified, null, 2)}\n`);
  try {
    assert.throws(() => loadManagedManifest(file), /source checksum mismatch/);
  } finally {
    fs.unlinkSync(file);
  }
});

test("legacy extension cleanup preserves modified files and removes verified targets transactionally", () => {
  const root = baseline(["codex"]);
  const manifest = loadInitManifest();
  (function installCoreOnly() {
    const coreOnly = { ...manifest, managedFiles: manifest.managedFiles.filter((entry) => !entry.tools?.length) };
    coreOnly.managedFiles.forEach((entry) => {
      Object.defineProperty(entry, "sourceFile", { value: path.join(__dirname, "..", "..", "artifacts", entry.desired.source), enumerable: false });
    });
    installManagedFiles(root, coreOnly, ["codex"]);
  })();
  const modified = Buffer.from("modified legacy output\n");
  const unchanged = Buffer.from("legacy output\n");
  fs.mkdirSync(path.join(root, ".codex"), { recursive: true });
  fs.writeFileSync(path.join(root, ".codew", "ext-manifest.json"), `${JSON.stringify({
    schemaVersion: 1,
    experimental: true,
    extensions: {
      monitor: { installed: { version: "1.0.0", system: false, artifacts: [
        { id: "modified", kind: "file", target: "MODIFIED.md", installedSha256: sha256(Buffer.from("old\n")) },
        { id: "unchanged", kind: "file", target: "UNCHANGED.md", installedSha256: sha256(unchanged) },
      ] } },
    },
  }, null, 2)}\n`);
  fs.writeFileSync(path.join(root, "MODIFIED.md"), modified);
  fs.writeFileSync(path.join(root, "UNCHANGED.md"), unchanged);
  fs.writeFileSync(path.join(root, ".codex", "hooks.json"), "{}\n");
  const plan = planLegacyExtensionCleanup(root);
  assert.deepEqual(plan.files.filter((entry) => entry.action === "remove").map((entry) => entry.target), [
    "UNCHANGED.md",
    ".codew/ext-manifest.json",
    ".codex/hooks.json",
  ]);
  assert.equal(plan.files.find((entry) => entry.target === "MODIFIED.md").action, "preserve");
  const applied = applyLegacyExtensionCleanup(root, { confirmed: true });
  assert.equal(applied.action, "cleanup");
  assert(fs.readFileSync(path.join(root, "MODIFIED.md")).equals(modified));
  assert(!fs.existsSync(path.join(root, "UNCHANGED.md")));
  assert(!fs.existsSync(path.join(root, ".codew", "ext-manifest.json")));
  assert(!fs.existsSync(path.join(root, ".codex", "hooks.json")));
  assert.deepEqual(legacyExtensionDiagnostics(root), []);
});
