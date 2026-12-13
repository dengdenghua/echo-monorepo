#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkDestination, copyEchoSdk, desktopApp, hasFile, shellIdentity } from "./package-common.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MONOREPO_ROOT = path.resolve(__dirname, "..");
const WORKSPACE_ROOT = path.resolve(MONOREPO_ROOT, "..");

function resolveEchoSdkDir() {
  if (process.env.ECHO_SDK_PATH) return path.dirname(path.resolve(process.env.ECHO_SDK_PATH));
  const candidates = [
    path.join(WORKSPACE_ROOT, "echo-chromium", "packages", "echo-sdk"),
    path.join(MONOREPO_ROOT, "echo-sdk"),
  ].filter(Boolean);
  return candidates.find((dir) => fs.existsSync(path.join(dir, "index.mjs"))) || null;
}

function resolveLinuxRuntimeDir(arch) {
  if (process.env.ECHO_SHELL_EXE) return path.dirname(path.resolve(process.env.ECHO_SHELL_EXE));
  const candidates = [
    path.join(WORKSPACE_ROOT, "echo-chromium", "dist", `echo-runtime-linux-${arch}`),
    path.join(MONOREPO_ROOT, "dist", `echo-runtime-linux-${arch}`),
    path.join(WORKSPACE_ROOT, "echo-chromium", "src", "out", `Lean-Linux-${arch}`),
  ];
  return (
    candidates.find((dir) => fs.existsSync(path.join(dir, "echo_shell"))) || null
  );
}

function collectInventory(arch, appKind = "os") {
  const isAi = appKind === "ai";
  const runtimeDir = resolveLinuxRuntimeDir(arch);
  const sdkDir = resolveEchoSdkDir();
  const osDistDir = path.join(MONOREPO_ROOT, "apps", "echo-os-desktop", "dist");
  const aiDistDir = path.join(MONOREPO_ROOT, "apps", "echo-ai-web", "dist");
  const distDir = path.resolve(process.env.ECHO_APP_DIST || (isAi ? aiDistDir : osDistDir));
  const hostMjs = path.join(MONOREPO_ROOT, "packages", "electron-shared", "echo-shell-host.mjs");

  const checks = {
    echoShellExecutable: Boolean(runtimeDir && hasFile(path.join(runtimeDir, "echo_shell"))),
    echoSdk: Boolean(sdkDir && hasFile(path.join(sdkDir, "index.mjs"))),
    appDist: hasFile(path.join(distDir, "index.html")),
    echoShellHost: hasFile(hostMjs),
  };

  return {
    ok: Object.values(checks).every(Boolean),
    zeroElectron: true,
    platform: "linux",
    arch,
    app: appKind,
    version: desktopApp(appKind).version,
    checks,
    paths: {
      runtimeDir,
      echoSdkDir: sdkDir,
      appDist: distDir,
      osDesktopDist: osDistDir,
      aiWebDist: aiDistDir,
      echoShellHost: hostMjs,
    },
  };
}

function packageLinuxBundle(outDir, inventory) {
  const isAi = inventory.app === "ai";
  if (!inventory.ok) {
    throw new Error(
      `Cannot package Linux portable bundle (${inventory.app}/${inventory.arch}); missing artifacts: ${JSON.stringify(inventory.checks)}`,
    );
  }
  const dest = path.resolve(outDir);
  checkDestination(dest, { app: inventory.app, platform: "linux", arch: inventory.arch, zeroElectron: true });
  fs.mkdirSync(dest, { recursive: true });

  const echoRuntimeDest = path.join(dest, "echo-runtime");
  fs.cpSync(inventory.paths.runtimeDir, echoRuntimeDest, { recursive: true, force: true });
  const sdk = copyEchoSdk(inventory.paths.echoSdkDir, path.join(dest, "echo-sdk"));
  fs.cpSync(inventory.paths.appDist, path.join(dest, "app-dist"), { recursive: true, force: true });

  fs.mkdirSync(path.join(dest, "runtime"), { recursive: true });
  for (const name of [
    "echo-shell-host.mjs",
    "echo-shell-launcher.cjs",
    "backend-process.cjs",
    "desktop-assets.cjs",
  ]) {
    fs.copyFileSync(
      path.join(MONOREPO_ROOT, "packages", "electron-shared", name),
      path.join(dest, "runtime", name),
    );
  }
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

  const appDisplayName = isAi ? "Echo AI Portable" : "ECHO OS Portable";
  const packageName = isAi ? "echo-ai-desktop" : "echo-os-desktop";
  const entryName = isAi ? "start-echo-ai.mjs" : "start-echo-os.mjs";
  const launcherSh = isAi ? "launch-echo-ai-linux.sh" : "launch-echo-os-linux.sh";

  const entryMjs = `import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchEchoShellApp } from "./runtime/echo-shell-host.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
process.env.ECHO_SDK_PATH = path.join(__dirname, "echo-sdk", "index.mjs");
process.env.ECHO_SHELL_EXE = path.join(__dirname, "echo-runtime", "echo_shell");

const args = process.argv.slice(2);
const smoke = args.includes("--smoke");
const urlArg = args.find((a) => a.startsWith("--url="));
const devUrl = urlArg ? urlArg.slice("--url=".length) : "";

const res = await launchEchoShellApp({
  appName: ${JSON.stringify(appDisplayName)},
  appVersion: ${JSON.stringify(inventory.version)},
  distDir: path.join(__dirname, "app-dist"),
  devUrl,
  smoke,
  searchRoots: [__dirname],
});
if (smoke) console.log(JSON.stringify(res, null, 2));
`;
  fs.writeFileSync(path.join(dest, entryName), entryMjs, "utf8");

  const shContent = `#!/usr/bin/env bash
set -euo pipefail
DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
export ECHO_SDK_PATH="$DIR/echo-sdk/index.mjs"
export ECHO_SHELL_EXE="$DIR/echo-runtime/echo_shell"
export LD_LIBRARY_PATH="$DIR/echo-runtime\${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
chmod +x "$ECHO_SHELL_EXE" 2>/dev/null || true
if [[ "\${1:-}" == "--doctor" ]]; then
  HOST_ARCH="$(uname -m)"
  MISSING_LIBS="$( (ldd "$ECHO_SHELL_EXE" 2>/dev/null || true) | grep -c 'not found' || true )"
  EGL_AVAILABLE=false
  for egl in /usr/lib/x86_64-linux-gnu/libEGL.so.1 /usr/lib/aarch64-linux-gnu/libEGL.so.1 /usr/lib64/libEGL.so.1 /usr/lib/libEGL.so.1; do
    if [[ -e "$egl" ]]; then
      EGL_AVAILABLE=true
      break
    fi
  done
  RUNTIME_MODULES_OK=true
  for mod in system-controls.cjs system-actions.cjs system-update.cjs native-player.cjs; do
    if [[ ! -f "$DIR/runtime/$mod" ]]; then
      RUNTIME_MODULES_OK=false
      break
    fi
  done
  LOGINCTL_PRESENT=false; command -v loginctl >/dev/null 2>&1 && LOGINCTL_PRESENT=true
  SYSTEMCTL_PRESENT=false; command -v systemctl >/dev/null 2>&1 && SYSTEMCTL_PRESENT=true
  KWIN_PRESENT=false; (command -v kwin_x11 >/dev/null 2>&1 || command -v kwin_wayland >/dev/null 2>&1) && KWIN_PRESENT=true
  SMOKE_JSON="$(timeout -k 5 35 node "$DIR/${entryName}" --smoke)"
  sleep 0.3
  ORPHAN_COUNT="$(pgrep -fc "$ECHO_SHELL_EXE" 2>/dev/null || true)"
  export DOCTOR_HOST_ARCH="$HOST_ARCH"
  export DOCTOR_BUNDLE_ARCH="${inventory.arch}"
  export DOCTOR_APP="${inventory.app}"
  export DOCTOR_MISSING_LIBS="$MISSING_LIBS"
  export DOCTOR_EGL_AVAILABLE="$EGL_AVAILABLE"
  export DOCTOR_RUNTIME_MODULES_OK="$RUNTIME_MODULES_OK"
  export DOCTOR_LOGINCTL="$LOGINCTL_PRESENT"
  export DOCTOR_SYSTEMCTL="$SYSTEMCTL_PRESENT"
  export DOCTOR_KWIN="$KWIN_PRESENT"
  export DOCTOR_ORPHAN_COUNT="$ORPHAN_COUNT"
  export DOCTOR_SMOKE_JSON="$SMOKE_JSON"
  node -e '
    const smoke = JSON.parse(process.env.DOCTOR_SMOKE_JSON || "{}");
    const missingLibs = Number(process.env.DOCTOR_MISSING_LIBS || 0);
    const orphanCount = Number(process.env.DOCTOR_ORPHAN_COUNT || 0);
    const runtimeModulesReady = process.env.DOCTOR_RUNTIME_MODULES_OK === "true";
    const ipcVersionRoundTrip = smoke?.ipcVersionRoundTrip?.echoShell ?? smoke?.ipcVersionRoundTrip ?? null;
    const ok = Boolean(
      missingLibs === 0 &&
      runtimeModulesReady &&
      smoke?.ok === true &&
      smoke?.isEchoShell === true &&
      smoke?.isElectron === false &&
      smoke?.systemControlsReady === true &&
      orphanCount === 0
    );
    const report = {
      ok,
      app: process.env.DOCTOR_APP,
      hostArch: process.env.DOCTOR_HOST_ARCH,
      bundleArch: process.env.DOCTOR_BUNDLE_ARCH,
      missingLibs,
      eglAvailable: process.env.DOCTOR_EGL_AVAILABLE === "true",
      displayEnv: {
        DISPLAY: process.env.DISPLAY || null,
        WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY || null,
      },
      sessionTools: {
        loginctl: process.env.DOCTOR_LOGINCTL === "true",
        systemctl: process.env.DOCTOR_SYSTEMCTL === "true",
        kwin: process.env.DOCTOR_KWIN === "true",
      },
      runtimeModulesReady,
      ipcVersionRoundTrip,
      systemControlsReady: Boolean(smoke?.systemControlsReady),
      systemCapabilities: smoke?.systemCapabilities || null,
      orphan_echo_shell: orphanCount,
    };
    console.log(JSON.stringify(report, null, 2));
    if (!ok) process.exit(1);
  '
  exit $?
fi
exec node "$DIR/${entryName}" "$@"
`;
  fs.writeFileSync(path.join(dest, launcherSh), shContent, { encoding: "utf8" });
  try {
    fs.chmodSync(path.join(dest, launcherSh), 0o755);
    fs.chmodSync(path.join(echoRuntimeDest, "echo_shell"), 0o755);
  } catch {}

  const echoShellBytes = fs.statSync(path.join(echoRuntimeDest, "echo_shell")).size;
  const manifest = {
    ...sdk,
    name: packageName,
    app: inventory.app,
    version: inventory.version,
    ...shellIdentity(path.join(echoRuntimeDest, "echo_shell")),
    zeroElectron: true,
    platform: "linux",
    arch: inventory.arch,
    echoShellBytes,
    packagedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(dest, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");

  return {
    ok: true,
    app: inventory.app,
    arch: inventory.arch,
    echoShellBytes,
    entryScript: entryName,
    launcherSh,
    outputDir: dest,
  };
}

const args = process.argv.slice(2);
const outIdx = args.indexOf("--out");
const archArg = args.find((a) => a.startsWith("--arch="))?.slice("--arch=".length);
const explicitArches = archArg ? [archArg === "arm64" ? "arm64" : "x64"] : ["x64", "arm64"];
const appEq = args.find((a) => a.startsWith("--app="))?.slice("--app=".length);
const appIdx = args.indexOf("--app");
const rawApp = appEq ?? (appIdx !== -1 ? args[appIdx + 1] : "os");
if (!["os", "ai", "both"].includes(rawApp) || (archArg && !["x64", "arm64"].includes(archArg))) {
  throw new Error("Invalid Linux package target");
}
const explicitApps = rawApp === "both" ? ["os", "ai"] : [rawApp === "ai" ? "ai" : "os"];

const results = [];
for (const appKind of explicitApps) {
  for (const arch of explicitArches) {
    const inventory = collectInventory(arch, appKind);
    const outDir =
      outIdx !== -1 &&
      args[outIdx + 1] &&
      explicitArches.length === 1 &&
      explicitApps.length === 1
        ? args[outIdx + 1]
        : path.join(MONOREPO_ROOT, "dist-portable", `echo-${appKind}-linux-${arch}`);
    results.push(args.includes("--check") ? inventory : packageLinuxBundle(outDir, inventory));
  }
}

const ok = results.every((r) => r.ok);
console.log(JSON.stringify({ ok, bundles: results }, null, 2));
if (!ok) process.exitCode = 1;
