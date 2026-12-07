"use strict";

const fs = require("node:fs");
const path = require("node:path");

/**
 * Resolve the target frontend workspace directory and its pnpm lockfile.
 * Prefers monorepo apps (`apps/echo-ai-web` / `apps/echo-os-desktop`) with a
 * fallback to legacy standalone `frontend/`.
 */
function resolveDesktopAppPaths(repoRoot, argv = process.argv.slice(2)) {
  const flagIndex = argv.indexOf("--app");
  const flagValue = flagIndex >= 0 ? argv[flagIndex + 1] : undefined;
  const app = String(flagValue || process.env.ECHO_DESKTOP_APP || "os")
    .trim()
    .toLowerCase();
  const appDirName = app === "ai" ? "echo-ai-web" : "echo-os-desktop";
  const monorepoAppRoot = path.join(repoRoot, "apps", appDirName);
  const appRoot = fs.existsSync(path.join(monorepoAppRoot, "package.json"))
    ? monorepoAppRoot
    : path.join(repoRoot, "frontend");
  const rootLock = path.join(repoRoot, "pnpm-lock.yaml");
  const lockFilePath = fs.existsSync(rootLock)
    ? rootLock
    : path.join(appRoot, "pnpm-lock.yaml");
  return { app, appRoot, lockFilePath };
}

module.exports = { resolveDesktopAppPaths };
