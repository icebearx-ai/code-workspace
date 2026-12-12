"use strict";

const { ADAPTERS } = require("./command-adapters");
const { installManagedFiles } = require("./managed-files");

// Skills that should be distributed to all selected tools
const SKILL_DISTRIBUTION = Object.freeze([
  { id: "codew-add-projects" },
  { id: "codew-resolve-branch" },
  { id: "code-workspace-cli" },
]);

// Find the source SKILL.md for a skill from existing managed files
function findSkillSource(manifest, skillId) {
  // Look for a managed file whose target contains this skill name
  const pattern = new RegExp(`${skillId}/SKILL\\.md$`);
  const entry = manifest.managedFiles.find((e) => pattern.test(e.target));
  if (!entry) return null;
  return entry;
}

// Expand every resource, not just SKILL.md. Explicit platform entries win.
function expandedSkillEntries(manifest) {
  const entries = [...manifest.managedFiles];
  const targets = new Set(entries.map((entry) => entry.target));
  for (const adapter of ADAPTERS.values()) {
    for (const { id } of SKILL_DISTRIBUTION) {
      const prefix = `.codex/skills/${id}/`;
      for (const source of manifest.managedFiles.filter((entry) => entry.target.startsWith(prefix))) {
        const relative = source.target.slice(prefix.length);
        const target = `${adapter.skillsDir}/${id}/${relative}`;
        if (targets.has(target)) continue;
        const entry = { ...source, id: `${adapter.toolId}-${id}-${relative}`, target, tools: [adapter.toolId] };
        Object.defineProperty(entry, "sourceFile", { value: source.sourceFile, enumerable: false });
        entries.push(entry);
        targets.add(target);
      }
    }
  }
  return entries;
}

// Legacy initialization uses the same resource definitions and ownership checks.
function distributeSkillsToTools(root, manifest, tools, options = {}) {
  const explicitTargets = new Set(manifest.managedFiles.map((entry) => entry.target));
  const managedFiles = expandedSkillEntries(manifest).filter((entry) => !explicitTargets.has(entry.target));
  return installManagedFiles(root, { ...manifest, managedFiles }, tools, options);
}

module.exports = { SKILL_DISTRIBUTION, expandedSkillEntries, distributeSkillsToTools, findSkillSource };
