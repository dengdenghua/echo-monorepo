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

function resolveDarwinRuntimeDir(arch) {
  if (process.env.ECHO_SHELL_EXE) return path.dirname(path.resolve(process.env.ECHO_SHELL_EXE));
  const candidates = [
    path.join(WORKSPACE_ROOT, "echo-chromium", "dist", `echo-runtime-darwin-${arch}`),
    path.join(MONOREPO_ROOT, "dist", `echo-runtime-darwin-${arch}`),
    path.join(WORKSPACE_ROOT, "echo-chromium", "src", "out", `Lean-Mac-${arch}`),
  ];
  return (
    candidates.find(
      (dir) =>
        hasFile(path.join(dir, "echo_shell")),
    ) || null
  );
}

function collectInventory(arch, appKind = "os") {
  const isAi = appKind === "ai";
  const runtimeDir = resolveDarwinRuntimeDir(arch);
  const sdkDir = resolveEchoSdkDir();
  const distDir = path.resolve(process.env.ECHO_APP_DIST ||
    path.join(MONOREPO_ROOT, "apps", isAi ? "echo-ai-web" : "echo-os-desktop", "dist"));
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
    platform: "darwin",
    arch,
    app: appKind,
    version: desktopApp(appKind).version,
    checks,
    paths: {
      runtimeDir,
      echoSdkDir: sdkDir,
      appDist: distDir,
      echoShellHost: hostMjs,
    },
  };
}

function buildInfoPlist({ bundleId, bundleName, executableName, version }) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleExecutable</key>
  <string>${executableName}</string>
  <key>CFBundleIdentifier</key>
  <string>${bundleId}</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>${bundleName}</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${version}</string>
  <key>CFBundleVersion</key>
  <string>${version}</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
  <key>CFBundleURLTypes</key>
  <array>
    <dict>
      <key>CFBundleURLName</key>
      <string>${bundleId}.deeplink</string>
      <key>CFBundleURLSchemes</key>
      <array>
        <string>echo</string>
      </array>
    </dict>
  </array>
</dict>
</plist>
`;
}

function packageMacosBundle(outDir, inventory, { allowSkeleton = false } = {}) {
  const isAi = inventory.app === "ai";
  if (!inventory.checks.appDist || !inventory.checks.echoSdk || !inventory.checks.echoShellHost) {
    throw new Error(
      `Cannot package macOS bundle (${inventory.app}/${inventory.arch}); missing core assets: ${JSON.stringify(inventory.checks)}`,
    );
  }
  if (!inventory.checks.echoShellExecutable && !allowSkeleton) {
    throw new Error(
      `macOS echo_shell binary for darwin-${inventory.arch} not built yet (pass --allow-skeleton or build echo-runtime-darwin-${inventory.arch})`,
    );
  }

  const appDisplayName = isAi ? "Echo AI" : "ECHO OS";
  const bundleDir = path.resolve(outDir, `${appDisplayName}.app`);
  const contentsDir = path.join(bundleDir, "Contents");
  const macosDir = path.join(contentsDir, "MacOS");
  const resourcesDir = path.join(contentsDir, "Resources");

  checkDestination(resourcesDir, { app: inventory.app, platform: "darwin", arch: inventory.arch, zeroElectron: true });
  fs.mkdirSync(macosDir, { recursive: true });
  fs.mkdirSync(path.join(resourcesDir, "runtime"), { recursive: true });

  const sdk = copyEchoSdk(inventory.paths.echoSdkDir, path.join(resourcesDir, "echo-sdk"));
  fs.cpSync(inventory.paths.appDist, path.join(resourcesDir, "app-dist"), { recursive: true, force: true });
  for (const name of ["echo-shell-host.mjs", "echo-shell-launcher.cjs", "backend-process.cjs", "desktop-assets.cjs"]) {
    fs.copyFileSync(
      path.join(MONOREPO_ROOT, "packages", "electron-shared", name),
      path.join(resourcesDir, "runtime", name),
    );
  }

  if (inventory.paths.runtimeDir) {
    fs.cpSync(inventory.paths.runtimeDir, path.join(resourcesDir, "echo-runtime"), {
      recursive: true,
      force: true,
    });
  }

  const entryName = isAi ? "start-echo-ai.mjs" : "start-echo-os.mjs";
  const launcherName = isAi ? "launch-echo-ai-macos.sh" : "launch-echo-os-macos.sh";

  const entryMjs = `import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchEchoShellApp } from "./runtime/echo-shell-host.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
process.env.ECHO_SDK_PATH = path.join(__dirname, "echo-sdk", "index.mjs");
process.env.ECHO_SHELL_EXE = process.env.ECHO_SHELL_EXE || path.join(__dirname, "echo-runtime", "echo_shell");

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
  fs.writeFileSync(path.join(resourcesDir, entryName), entryMjs, "utf8");

  const shContent = `#!/usr/bin/env bash
set -euo pipefail
MACOS_DIR="$(cd "$(dirname "\${BASH_SOURCE[0]}")" && pwd)"
RES_DIR="$(cd "$MACOS_DIR/../Resources" && pwd)"
export ECHO_SDK_PATH="$RES_DIR/echo-sdk/index.mjs"
export ECHO_SHELL_EXE="\${ECHO_SHELL_EXE:-$RES_DIR/echo-runtime/echo_shell}"
if [[ "\${1:-}" == "--doctor" ]]; then
  SMOKE_JSON="$(node "$RES_DIR/${entryName}" --smoke)"
  echo "$SMOKE_JSON"
  exit 0
fi
exec node "$RES_DIR/${entryName}" "$@"
`;
  fs.writeFileSync(path.join(macosDir, launcherName), shContent, "utf8");
  fs.writeFileSync(
    path.join(contentsDir, "Info.plist"),
    buildInfoPlist({
      bundleId: isAi ? "ai.echo.web" : "com.echo.os.desktop",
      bundleName: appDisplayName,
      executableName: launcherName,
      version: inventory.version,
    }),
    "utf8",
  );

  try {
    fs.chmodSync(path.join(macosDir, launcherName), 0o755);
  } catch {}

  const manifest = {
    ...sdk,
    name: isAi ? "echo-ai-desktop" : "echo-os-desktop",
    app: inventory.app,
    version: inventory.version,
    ...(inventory.paths.runtimeDir ? shellIdentity(path.join(resourcesDir, "echo-runtime", "echo_shell")) : {}),
    zeroElectron: true,
    platform: "darwin",
    arch: inventory.arch,
    runtimeBundled: Boolean(inventory.paths.runtimeDir),
    packagedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(resourcesDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");

  return {
    ok: true,
    app: inventory.app,
    arch: inventory.arch,
    runtimeBundled: Boolean(inventory.paths.runtimeDir),
    bundleDir,
    launcherSh: launcherName,
  };
}

const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const allowSkeleton = args.includes("--allow-skeleton");
const outIdx = args.indexOf("--out");
const archArg = args.find((a) => a.startsWith("--arch="))?.slice("--arch=".length);
const explicitArches = archArg ? [archArg === "x64" ? "x64" : "arm64"] : ["arm64", "x64"];
const appEq = args.find((a) => a.startsWith("--app="))?.slice("--app=".length);
const appIdx = args.indexOf("--app");
const rawApp = appEq ?? (appIdx !== -1 ? args[appIdx + 1] : "os");
if (!["os", "ai", "both"].includes(rawApp) || (archArg && !["x64", "arm64"].includes(archArg))) {
  throw new Error("Invalid macOS package target");
}
const explicitApps = rawApp === "both" ? ["os", "ai"] : [rawApp === "ai" ? "ai" : "os"];

if (checkOnly) {
  const inventories = [];
  for (const appKind of explicitApps) {
    for (const arch of explicitArches) {
      inventories.push(collectInventory(arch, appKind));
    }
  }
  const ok = inventories.every((item) => item.ok);
  console.log(JSON.stringify({ ok, zeroElectron: true, platform: "darwin", inventories }, null, 2));
  process.exitCode = ok ? 0 : 1;
} else {

const bundles = [];
for (const appKind of explicitApps) {
  for (const arch of explicitArches) {
    const inventory = collectInventory(arch, appKind);
    const outDir =
      outIdx !== -1 && args[outIdx + 1] && explicitArches.length === 1 && explicitApps.length === 1
        ? args[outIdx + 1]
        : path.join(MONOREPO_ROOT, "dist-portable", `echo-${appKind}-macos-${arch}`);
    bundles.push(packageMacosBundle(outDir, inventory, { allowSkeleton }));
  }
}

console.log(JSON.stringify({ ok: bundles.every((b) => b.ok), bundles }, null, 2));
}
