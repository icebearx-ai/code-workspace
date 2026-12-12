const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const { WorkspaceError } = require("./errors");
const { sha256 } = require("./fs");
const { loadState, saveState } = require("./config");
const { MANIFEST_FILE, loadManagedManifest } = require("./managed-files");

const PACKAGE_ROOT = path.resolve(__dirname, "..", "..");

function parseVersion(value) {
  const match = String(value || "").trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/);
  if (!match) throw new Error(`Invalid semantic version: ${value}`);
  return match.slice(1).map(Number);
}

function compareVersions(left, right) {
  const a = parseVersion(left);
  const b = parseVersion(right);
  for (let index = 0; index < 3; index += 1) {
    if (a[index] < b[index]) return -1;
    if (a[index] > b[index]) return 1;
  }
  return 0;
}

function minimumFromRange(range) {
  const match = String(range || "").trim().match(/^>=\s*(v?\d+\.\d+\.\d+)$/);
  if (!match) throw new Error(`Unsupported version range: ${range}`);
  return match[1];
}

function runCommand(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd,
    env: options.env || process.env,
    encoding: "utf8",
    stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
    timeout: options.timeout,
  });
  if (result.error && !options.allowFailure) throw result.error;
  if (result.status !== 0 && !options.allowFailure) {
    const detail = String(result.stderr || result.stdout || "").trim().split(/\r?\n/)[0];
    throw new Error(`Command failed (${result.status ?? "spawn"}): ${command} ${args.join(" ")}${detail ? ` — ${detail}` : ""}`);
  }
  return result;
}

function loadInitManifest(file = MANIFEST_FILE) {
  const manifest = loadManagedManifest(file);
  minimumFromRange(manifest.requirements?.node);
  return manifest;
}

function commitInitializationState(root, manifest, options = {}) {
  const current = loadState(root) || {};
  const state = {
    ...current,
    schemaVersion: 2,
    status: "healthy",
    appliedReleaseVersion: manifest.releaseVersion,
    appliedManifestSha256: sha256(fs.readFileSync(options.manifestFile || MANIFEST_FILE)),
    tools: options.tools || manifest.tools,
    ...(options.agentHooks !== undefined ? { agentHooks: options.agentHooks } : {}),
  };
  delete state.workspaceLanguage;
  saveState(root, state);
  return state;
}

function commitUpdateState(root, manifest, options = {}) {
  const current = loadState(root);
  if (!current) {
    throw new WorkspaceError(
      "UPDATE_STATE_MISSING",
      "Local initialization state is missing; update can only commit an existing workspace state.",
      { remediation: "Re-run codew init . --yes before updating this workspace." }
    );
  }
  const state = {
    ...current,
    appliedReleaseVersion: manifest.releaseVersion,
    appliedManifestSha256: sha256(fs.readFileSync(options.manifestFile || MANIFEST_FILE)),
    ...(options.tools !== undefined ? { tools: options.tools } : {}),
    ...(options.agentHooks !== undefined ? { agentHooks: options.agentHooks } : {}),
  };
  if (options.removeLegacyWorkspaceLanguage === true) delete state.workspaceLanguage;
  saveState(root, state);
  return state;
}

module.exports = {
  MANIFEST_FILE,
  PACKAGE_ROOT,
  compareVersions,
  commitInitializationState,
  commitUpdateState,
  loadInitManifest,
  minimumFromRange,
  parseVersion,
  runCommand,
};
