#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { checkDestination, copyEchoSdk, desktopApp, hasFile, requireFiles, shellIdentity } from "./package-common.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MONOREPO_ROOT = path.resolve(__dirname, "..");
const WORKSPACE_ROOT = path.resolve(MONOREPO_ROOT, "..");
const require = createRequire(import.meta.url);
const {
  detectDesktopRuntimeCapabilities,
} = require(path.join(MONOREPO_ROOT, "packages", "electron-shared", "echo-shell-launcher.cjs"));

function resolveEchoSdkDir() {
  if (process.env.ECHO_SDK_PATH) return path.dirname(path.resolve(process.env.ECHO_SDK_PATH));
  const candidates = [
    path.join(WORKSPACE_ROOT, "echo-chromium", "packages", "echo-sdk"),
    path.join(MONOREPO_ROOT, "echo-sdk"),
  ].filter(Boolean);
  return candidates.find((dir) => fs.existsSync(path.join(dir, "index.mjs"))) || null;
}

function collectInventory(appKind) {
  const caps = detectDesktopRuntimeCapabilities({
    workspaceRoot: WORKSPACE_ROOT,
    searchRoots: [MONOREPO_ROOT],
  });
  const sdkDir = resolveEchoSdkDir();
  const osDistDir = path.join(MONOREPO_ROOT, "apps", "echo-os-desktop", "dist");
  const aiDistDir = path.join(MONOREPO_ROOT, "apps", "echo-ai-web", "dist");
  const hostMjs = path.join(MONOREPO_ROOT, "packages", "electron-shared", "echo-shell-host.mjs");
  const shell = process.env.ECHO_SHELL_EXE || caps.echoShellExecutable;
  const chrome = process.env.EGO_CHROME_EXE || caps.echoChromiumExecutable;
  const appDist = path.resolve(process.env.ECHO_APP_DIST || (appKind === "ai" ? aiDistDir : osDistDir));
  const nodeExe = process.env.ECHO_NODE_EXE || (process.platform === "win32" && process.arch === "x64" ? process.execPath : null);

  const checks = {
    nodeExe: hasFile(nodeExe),
    echoShellExecutable: hasFile(shell) && path.basename(shell) === "echo_shell.exe",
    echoChromiumExecutable: hasFile(chrome) && path.basename(chrome) === "chrome.exe",
    echoSdk: Boolean(sdkDir && hasFile(path.join(sdkDir, "index.mjs"))),
    appDist: hasFile(path.join(appDist, "index.html")),
    echoShellHost: hasFile(hostMjs),
  };
  const allReady = Object.values(checks).every(Boolean);

  return {
    ok: allReady,
    zeroElectron: true,
    platform: "win32",
    app: appKind,
    arch: "x64",
    checks,
    paths: {
      echoShellExecutable: shell,
      echoChromiumExecutable: chrome,
      echoSdkDir: sdkDir,
      appDist,
      nodeExe,
      echoShellHost: hostMjs,
    },
  };
}

function packagePortableBundle(outDir, inventory, appKind = "os") {
  const isAi = appKind === "ai";
  if (!inventory.ok) {
    throw new Error(`Cannot package portable bundle (${appKind}); missing artifacts: ${JSON.stringify(inventory.checks)}`);
  }
  const appVer = desktopApp(appKind).version;
  const dest = path.resolve(outDir);
  const name = `echo-${appKind}-desktop`;
  checkDestination(dest, { name, platform: "win32", arch: "x64", zeroElectron: true });
  fs.mkdirSync(dest, { recursive: true });

  const shellDir = path.dirname(inventory.paths.echoShellExecutable);
  const chromeDir = path.dirname(inventory.paths.echoChromiumExecutable);
  fs.cpSync(shellDir, path.join(dest, "echo-runtime"), { recursive: true, force: true });
  fs.cpSync(chromeDir, path.join(dest, "lean-browser", "Chrome-bin"), { recursive: true, force: true });
  const sdk = copyEchoSdk(inventory.paths.echoSdkDir, path.join(dest, "echo-sdk"));
  fs.cpSync(inventory.paths.appDist, path.join(dest, "app-dist"), { recursive: true, force: true });
  fs.mkdirSync(path.join(dest, "runtime"), { recursive: true });
  fs.copyFileSync(inventory.paths.nodeExe, path.join(dest, "runtime", "node.exe"));
  for (const name of [
    "echo-shell-host.mjs",
    "echo-shell-launcher.cjs",
    "backend-process.cjs",
    "desktop-assets.cjs",
    "zero-config-bootstrap.mjs",
  ]) {
    fs.copyFileSync(
      path.join(MONOREPO_ROOT, "packages", "electron-shared", name),
      path.join(dest, "runtime", name),
    );
  }

  const appDisplayName = isAi ? "Echo AI Portable" : "ECHO OS Portable";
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
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { launchEchoShellApp } from "./runtime/echo-shell-host.mjs";
import { ensureFirstRunBootstrap } from "./runtime/zero-config-bootstrap.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
for (const rel of ["runtime/node.exe", "echo-runtime/echo_shell.exe", "lean-browser/Chrome-bin/chrome.exe",
  "app-dist/index.html", "echo-sdk/index.mjs", "manifest.json"]) {
  const file = path.join(__dirname, rel);
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || !stat.size) throw new Error("Missing or empty bundle file: " + file);
}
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
  const cmdContent = String.raw`@echo off
setlocal
set "DIR=%~dp0"
"%DIR%runtime\node.exe" "%DIR%${entryName}" %*
exit /b %ERRORLEVEL%
`;
  fs.writeFileSync(path.join(dest, cmdName), cmdContent, "utf8");
  const echoShellBytes = fs.statSync(path.join(dest, "echo-runtime", "echo_shell.exe")).size;
  const manifest = {
    ...sdk,
    name,
    app: appKind,
    version: appVer,
    ...shellIdentity(path.join(dest, "echo-runtime", "echo_shell.exe")),
    zeroElectron: true,
    platform: "win32",
    arch: "x64",
    echoShellBytes,
    packagedAt: new Date().toISOString(),
  };
  requireFiles(["runtime/node.exe", "echo-runtime/echo_shell.exe", "lean-browser/Chrome-bin/chrome.exe",
    "app-dist/index.html", "echo-sdk/index.mjs", entryName, cmdName].map(file => path.join(dest, file)));
  fs.writeFileSync(path.join(dest, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
  return { ok: true, app: appKind, echoShellBytes, entryScript: entryName, launcherCmd: cmdName, outputDir: dest };
}

const { values } = parseArgs({ options: {
  app: { type: "string", default: "os" },
  out: { type: "string" },
  check: { type: "boolean" },
}});
const appKind = values.app;
desktopApp(appKind);
const inventory = collectInventory(appKind);

if (!values.check) {
  const dest = values.out || path.join(MONOREPO_ROOT, "dist-portable", `echo-${appKind}-win-x64`);
  const pkgRes = packagePortableBundle(dest, inventory, appKind);
  console.log(JSON.stringify({ ...inventory, packaged: pkgRes }, null, 2));
  process.exit(pkgRes.ok ? 0 : 1);
} else {
  console.log(JSON.stringify(inventory, null, 2));
  process.exit(inventory.ok ? 0 : 1);
}
