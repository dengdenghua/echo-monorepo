// Copied to the root of an installer payload. Portable development clients can
// use an external gateway, installed apps also own a frozen local backend.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchEchoShellApp } from "./runtime/echo-shell-host.mjs";
import { resolveDefaultDataDir } from "./runtime/zero-config-bootstrap.mjs";
import desktopConfig from "./runtime/desktop-config.cjs";

const root = path.dirname(fileURLToPath(import.meta.url));
const windows = process.platform === "win32" ? await import("./runtime/windows-renderer-root.mjs") : null;
const manifest = windows ? windows.readWindowsManifest(root) : JSON.parse(fs.readFileSync(path.join(root, "manifest.json")));
const { app, version, platform, arch } = manifest;
const os = app === "os";
const suffix = platform === "win32" ? ".exe" : "";
const backend = path.join(root, "backend", "echo-backend" + suffix);
const shell = path.join(root, "echo-runtime", "echo_shell" + suffix);
const sdk = path.join(root, "echo-sdk", "index.mjs");
const codex = path.join(root, "codex", "bin", "codex" + suffix);
const smoke = process.argv.includes("--smoke");
const port = smoke && process.env.ECHO_PACKAGE_SMOKE_PORT ? process.env.ECHO_PACKAGE_SMOKE_PORT : os ? "8000" : "8310";
if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) throw new Error("Invalid local backend port");
const backendBaseURL = process.env.ECHO_BACKEND_URL || `http://127.0.0.1:${port}`;
const local = !process.env.ECHO_BACKEND_URL;

if (platform !== process.platform || arch !== process.arch) {
  throw new Error(`Wrong installer target: ${platform}/${arch}`);
}
const distDir = windows ? windows.verifyWindowsRenderer(root, manifest) : path.join(root, "app-dist");
const required = [shell, sdk, backend, codex, path.join(distDir, "index.html"),
  path.join(root, "runtime", "node" + suffix), path.join(root, "config.desktop.yaml")];
if (platform === "win32") required.push(path.join(root, "lean-browser", "Chrome-bin", "chrome.exe"));
for (const file of required) {
  fs.accessSync(file, fs.constants.R_OK);
  const stat = fs.statSync(file);
  if (!stat.isFile() || !stat.size) throw new Error(`Missing or empty bundle file: ${file}`);
}
const codexInfo = JSON.parse(fs.readFileSync(path.join(root, "codex", "echo-codex-bundle.json")));
const userDir = resolveDefaultDataDir(app);
const configPath = path.join(userDir, "config.yaml");
const resourcesDir = path.join(userDir, "resources");
if (local) {
  desktopConfig.ensureDesktopConfigFile({ bundledPath: path.join(root, "config.desktop.yaml"), targetPath: configPath });
  desktopConfig.ensureDesktopResources({ bundledRoot: root, targetRoot: resourcesDir });
  Object.assign(process.env, {
    ECHO_DESKTOP: "1",
    ECHO_INTERNAL_GATEWAY_BASE_URL: backendBaseURL,
    ECHO_RESOURCES_DIR: resourcesDir,
    ECHO_DATA_DIR: path.join(userDir, "data"),
    ECHO_ENGINES_DIR: path.join(userDir, "engines"),
    ECHO_PACKAGED_CODEX_VERSION: codexInfo.version,
    ECHO_CODEX_EXECUTABLE: codex,
    ECHO_ENGINES_BUNDLED: "codex",
    ECHO_BROWSER_EXTENSION_DIR: path.join(root, "extensions", "echo-browser-relay"),
    ...(os ? { ECHO_NATIVE_OS: "1", ECHO_APP_EXTENSIONS: "appliance.native_extension",
      ECHO_REQUIRED_APP_EXTENSIONS: "1" } : {}),
  });
  fs.mkdirSync(process.env.ECHO_DATA_DIR, { recursive: true, mode: 0o700 });
  process.chdir(userDir);
}
if (process.argv.includes("--doctor")) {
  console.log(JSON.stringify({ ok: true, app, version, platform, arch, local }));
} else {
  process.env.ECHO_SDK_PATH = sdk;
  process.env.ECHO_SHELL_EXE = shell;
  if (platform === "linux") {
    process.env.LD_LIBRARY_PATH = [path.dirname(shell), process.env.LD_LIBRARY_PATH].filter(Boolean).join(":");
  }
  if (platform === "win32") process.env.EGO_CHROME_EXE = path.join(root, "lean-browser", "Chrome-bin", "chrome.exe");
  const result = await launchEchoShellApp({
    appName: os ? "Echo OS" : "Echo AI",
    appVersion: version,
    distDir,
    userDataDir: userDir,
    backendBaseURL,
    autoStartBackend: local,
    backendCommand: backend,
    backendArgs: ["serve", "--config", configPath, "--host", "127.0.0.1", "--port", port],
    smoke,
    searchRoots: [root],
  });
  if (smoke) {
    console.log(JSON.stringify(result));
    if (!result.ok || result.ipcBackendBaseURL !== backendBaseURL ||
        (local && (!result.managedBackend || !result.backendReady))) {
      throw new Error("Staged application failed the backend and renderer handoff check");
    }
  }
}
