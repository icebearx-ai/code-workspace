"use strict";

const { claudeAdapter } = require("./claude");
const { codexAdapter } = require("./codex");
const { cursorAdapter } = require("./cursor");
const { windsurfAdapter } = require("./windsurf");
const { geminiAdapter } = require("./gemini");
const { deepseekAdapter } = require("./deepseek");

const ADAPTERS = new Map([
  [claudeAdapter.toolId, claudeAdapter],
  [codexAdapter.toolId, codexAdapter],
  [cursorAdapter.toolId, cursorAdapter],
  [windsurfAdapter.toolId, windsurfAdapter],
  [geminiAdapter.toolId, geminiAdapter],
  [deepseekAdapter.toolId, deepseekAdapter],
]);

const { SESSION_START_CONTEXT } = require("../session-start-hook");

function getAdapter(toolId) {
  return ADAPTERS.get(toolId) || null;
}

function getAdaptersForTools(toolIds) {
  return [...new Set(toolIds || [])].map((id) => getAdapter(id)).filter(Boolean);
}

function getHookAdaptersForTools(toolIds) {
  return getAdaptersForTools(toolIds).filter((adapter) => adapter.hook?.supported);
}

module.exports = {
  ADAPTERS,
  SESSION_START_CONTEXT,
  getAdapter,
  getAdaptersForTools,
  getHookAdaptersForTools,
  claudeAdapter,
  codexAdapter,
  cursorAdapter,
  windsurfAdapter,
  geminiAdapter,
  deepseekAdapter,
};
