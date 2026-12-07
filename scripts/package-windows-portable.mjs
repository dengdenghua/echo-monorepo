#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MONOREPO_ROOT = path.resolve(__dirname, "..");
const WORKSPACE_ROOT = path.resolve(MONOREPO_ROOT, "..");
const require = createRequire(import.meta.url);
const {
  detectDesktopRuntimeCapabilities,
} = require(path.join(MONOREPO_ROOT, "packages", "electron-shared", "echo-shell-launcher.cjs"));

function resolveEchoSdkDir() {
  const candidates = [
    process.env.ECHO_SDK_PATH ? path.dirname(path.resolve(process.env.ECHO_SDK_PATH)) : null,
    path.join(WORKSPACE_ROOT, "echo-chromium", "packages", "echo-sdk"),
    path.join(MONOREPO_ROOT, "echo-sdk"),
  ].filter(Boolean);
  return candidates.find((dir) => fs.existsSync(path.join(dir, "index.mjs"))) || null;
}

function collectInventory() {
  const caps = detectDesktopRuntimeCapabilities({
    workspaceRoot: WORKSPACE_ROOT,
    searchRoots: [MONOREPO_ROOT],
  });
  const sdkDir = resolveEchoSdkDir();
  const osDistDir = path.join(MONOREPO_ROOT, "apps", "echo-os-desktop", "dist");
  const aiDistDir = path.join(MONOREPO_ROOT, "apps", "echo-ai-web", "dist");
  const launcherCmd = path.join(MONOREPO_ROOT, "scripts", "launch-echo-os-windows.cmd");
  const hostMjs = path.join(MONOREPO_ROOT, "packages", "electron-shared", "echo-shell-host.mjs");

  const checks = {
    echoShellExecutable: Boolean(caps.echoShellExecutable && fs.existsSync(caps.echoShellExecutable)),
    echoChromiumExecutable: Boolean(caps.echoChromiumExecutable && fs.existsSync(caps.echoChromiumExecutable)),
    echoSdk: Boolean(sdkDir && fs.existsSync(path.join(sdkDir, "index.mjs"))),
    osDesktopDist: fs.existsSync(path.join(osDistDir, "index.html")),
    aiWebDist: fs.existsSync(path.join(aiDistDir, "index.html")),
    echoShellHost: fs.existsSync(hostMjs),
    windowsLauncherCmd: fs.existsSync(launcherCmd),
  };
  const allReady = Object.values(checks).every(Boolean);

  return {
    ok: allReady,
    zeroElectron: true,
    platform: process.platform,
    arch: process.arch,
    checks,
    paths: {
      echoShellExecutable: caps.echoShellExecutable,
      echoChromiumExecutable: caps.echoChromiumExecutable,
      echoSdkDir: sdkDir,
      osDesktopDist: osDistDir,
      aiWebDist: aiDistDir,
      echoShellHost: hostMjs,
      windowsLauncherCmd: launcherCmd,
    },
  };
}

function packagePortableBundle(outDir, inventory, appKind = "os") {
  const isAi = appKind === "ai";
  const distPath = isAi ? inventory.paths.aiWebDist : inventory.paths.osDesktopDist;
  const distCheck = isAi ? inventory.checks.aiWebDist : inventory.checks.osDesktopDist;
  if (
    !inventory.checks.echoShellExecutable ||
    !inventory.checks.echoChromiumExecutable ||
    !inventory.checks.echoSdk ||
    !inventory.checks.echoShellHost ||
    !distCheck
  ) {
    throw new Error(`Cannot package portable bundle (${appKind}); missing artifacts: ${JSON.stringify(inventory.checks)}`);
  }
  const dest = path.resolve(outDir);
  fs.mkdirSync(dest, { recursive: true });

  const shellDir = path.dirname(inventory.paths.echoShellExecutable);
  const chromeDir = path.dirname(inventory.paths.echoChromiumExecutable);
  fs.cpSync(shellDir, path.join(dest, "echo-runtime"), { recursive: true, force: true });
  fs.cpSync(chromeDir, path.join(dest, "lean-browser", "Chrome-bin"), { recursive: true, force: true });
  fs.cpSync(inventory.paths.echoSdkDir, path.join(dest, "echo-sdk"), { recursive: true, force: true });
  fs.cpSync(distPath, path.join(dest, "app-dist"), { recursive: true, force: true });
  fs.mkdirSync(path.join(dest, "runtime"), { recursive: true });
  for (const name of [
    "echo-shell-host.mjs",
    "echo-shell-launcher.cjs",
    "backend-process.cjs",
    "zero-config-bootstrap.mjs",
  ]) {
    fs.copyFileSync(
      path.join(MONOREPO_ROOT, "packages", "electron-shared", name),
      path.join(dest, "runtime", name),
    );
  }

  const appDisplayName = isAi ? "Echo AI Portable" : "ECHO OS Portable";
  const appVer = "0.3.0";
  const entryName = isAi ? "start-echo-ai.mjs" : "start-echo-os.mjs";
  const cmdName = isAi ? "launch-echo-ai.cmd" : "launch-echo-os.cmd";

  for (const nativeMod of [
    "system-controls.cjs",
    "system-actions.cjs",
    "system-update.cjs",
    "native-player.cjs",
  ]) {
    const src = path.join(MONOREPO_ROOT, "apps", "echo-os-desktop", "electron", nativeMod);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, path.join(dest, "runtime", nativeMod));
    }
  }

  const entryMjs = `import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchEchoShellApp } from "./runtime/echo-shell-host.mjs";
import { ensureFirstRunBootstrap } from "./runtime/zero-config-bootstrap.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
process.env.ECHO_SDK_PATH = path.join(__dirname, "echo-sdk", "index.mjs");
process.env.ECHO_SHELL_EXE = path.join(__dirname, "echo-runtime", "echo_shell.exe");
process.env.EGO_CHROME_EXE = path.join(__dirname, "lean-browser", "Chrome-bin", "chrome.exe");

const args = process.argv.slice(2);
const doctor = args.includes("--doctor");
const smoke = args.includes("--smoke");
const bootstrap = ensureFirstRunBootstrap({
  appKind: ${JSON.stringify(appKind)},
  bundleDir: __dirname,
});
process.env.ECHO_DATA_DIR = process.env.ECHO_DATA_DIR || bootstrap.dataDir;
if (doctor) {
  console.log(JSON.stringify(bootstrap, null, 2));
  process.exit(bootstrap.ok ? 0 : 1);
}
const urlArg = args.find((a) => a.startsWith("--url="));
const devUrl = urlArg ? urlArg.slice("--url=".length) : "";
const res = await launchEchoShellApp({
  appName: ${JSON.stringify(appDisplayName)},
  appVersion: ${JSON.stringify(appVer)},
  distDir: path.join(__dirname, "app-dist"),
  devUrl,
  smoke,
  searchRoots: [__dirname],
});
if (smoke) console.log(JSON.stringify({ ...res, bootstrap }, null, 2));
`;
  fs.writeFileSync(path.join(dest, entryName), entryMjs, "utf8");
  const cmdContent = `@echo off
setlocal
set "DIR=%~dp0"
node "%DIR%${entryName}" %*
`;
  fs.writeFileSync(path.join(dest, cmdName), cmdContent, "utf8");
  const echoShellBytes = fs.statSync(path.join(dest, "echo-runtime", "echo_shell.exe")).size;
  const manifest = {
    name: isAi ? "echo-ai-desktop" : "echo-os-desktop",
    version: appVer,
    runtimeVersion: "v0.3.0",
    zeroElectron: true,
    platform: "win32",
    arch: process.arch,
    echoShellBytes,
    packagedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(dest, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
  return { ok: true, app: appKind, echoShellBytes, entryScript: entryName, launcherCmd: cmdName, outputDir: dest };
}

const args = process.argv.slice(2);
const outIdx = args.indexOf("--out");
const appIdx = args.indexOf("--app");
const appKind = appIdx !== -1 && args[appIdx + 1] === "ai" ? "ai" : "os";
const inventory = collectInventory();

if (outIdx !== -1 && args[outIdx + 1]) {
  const pkgRes = packagePortableBundle(args[outIdx + 1], inventory, appKind);
  console.log(JSON.stringify({ ...inventory, packaged: pkgRes }, null, 2));
  process.exit(pkgRes.ok ? 0 : 1);
} else {
  console.log(JSON.stringify(inventory, null, 2));
  process.exit(inventory.ok ? 0 : 1);
}
