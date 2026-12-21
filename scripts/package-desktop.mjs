#!/usr/bin/env node
// Native installer entry point shared by pnpm and CI. Every run assembles a
// fresh payload, verifies it and only then publishes the requested file(s).
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import { desktopApp, hasFile, requireFiles, root } from "./package-common.mjs";

const { values } = parseArgs({ options: {
  app: { type: "string" }, platform: { type: "string" }, out: { type: "string" },
  check: { type: "boolean" }, prepared: { type: "boolean" },
  "prepare-only": { type: "boolean" },
  smoke: { type: "boolean" },
}});
if (values.check && values.smoke) throw new Error("--check is read-only and cannot run --smoke");
if (values["prepare-only"] && (values.check || values.prepared || values.smoke)) {
  throw new Error("--prepare-only cannot be combined with --check, --prepared or --smoke");
}
const { app, platform } = values;
const pkg = desktopApp(app);
const target = { win: "win32", linux: "linux", mac: "darwin" }[platform];
if (!target || target !== process.platform || !["arm64", "x64"].includes(process.arch)
    || (platform === "win" && process.arch !== "x64")) {
  throw new Error(`Cannot build ${platform} installers on ${process.platform}-${process.arch}. Use a matching native host.`);
}
const env = process.env;
const signingEnv = {};
for (const key of Object.keys(env)) {
  if (/^(WINDOWS_CODE_SIGNING_|APPLE_)/.test(key)) {
    signingEnv[key] = env[key];
    delete env[key];
  }
}
const windows = platform === "win";
const mac = platform === "mac";
const display = app === "ai" ? "Echo AI" : "ECHO OS";
const brand = app === "ai" ? "EchoAI" : "EchoOS";
const ext = windows ? ".exe" : "";
const script = path.join(root, "scripts");
const extras = path.join(root, "extras", "desktop");
const backend = path.resolve(env.ECHO_BACKEND_EXE || path.join(extras, "build", "backend", "echo-backend" + ext));
const codex = path.resolve(env.ECHO_CODEX_BUNDLE_DIR || path.join(extras, "build", "codex"));
const portable = path.join(script, `package-${{ win:"windows", mac:"macos", linux:"linux" }[platform]}-portable.mjs`);
const portableArgs = [portable, "--app", app, ...(windows ? [] : [`--arch=${process.arch}`])];
const output = path.resolve(values.out || path.join(pkg.dir, "release"));
const revision = env.GITHUB_SHA && /^[a-f0-9]{40}$/i.test(env.GITHUB_SHA) ? `-${env.GITHUB_SHA}` : "";
const stem = `${brand}-Setup-${pkg.version}-${platform}-${process.arch}${revision}`;
const artifactNames = (windows ? ["exe"] : mac ? ["dmg", "zip"] : ["AppImage"]).map(e => `${stem}.${e}`);

function run(command, args, overrides = {}) {
  execFileSync(command, args, { cwd: root, stdio: "inherit", windowsHide: true, env: { ...env, ...overrides } });
}

function tool(name, candidates) {
  const found = [...candidates, ...(env.PATH || "").split(path.delimiter).filter(Boolean).map(dir => path.join(dir, name))].find(hasFile);
  if (!found) throw new Error(`Missing native packaging tool ${name}. Set ${windows ? "ECHO_ISCC" : "ECHO_APPIMAGETOOL"}.`);
  return path.resolve(found);
}

function prepare() {
  const python = env.PYTHON_EXE || path.join(root, mac && process.arch === "x64" ? ".venv-x64" : ".venv",
    windows ? "Scripts/python.exe" : "bin/python");
  if (!env.ECHO_BACKEND_EXE) {
    run(process.execPath, [path.join(extras, `build-backend-${platform}.cjs`)], { PYTHON_EXE: python });
  }
  if (!env.ECHO_CODEX_BUNDLE_DIR) {
    run(process.execPath, [path.join(extras, `prepare-codex-${platform}.cjs`), "--app", app]);
  }
  if (env.ECHO_APP_DIST) return;
  const build = ["--filter", pkg.name, "run", "build"];
  if (env.npm_execpath) run(process.execPath, [env.npm_execpath, ...build]);
  else run("corepack", ["pnpm", ...build]);
}

function checkPreparedInputs() {
  run(process.execPath, [...portableArgs, "--check"]);
  requireFiles([backend, path.join(codex, "bin", "codex" + ext), path.join(codex, "echo-codex-bundle.json")]);
  const info = JSON.parse(fs.readFileSync(path.join(codex, "echo-codex-bundle.json")));
  if (!pkg.codex || info.version !== pkg.codex || info.platformPackage !== `@openai/codex-${target}-${process.arch}`) {
    throw new Error(`Codex target/version mismatch. Expected ${target}-${process.arch} ${pkg.codex}`);
  }
}

// Never include local sessions or user configuration in installers. Only
// source-controlled resources can enter the payload.
function copyResources(dest) {
  const sources = ["packages/echo-runtime/agents", "packages/echo-runtime/prompts",
    "packages/echo-runtime/protocols", "packages/echo-runtime/resources",
    "extensions/echo-browser-relay", "skills.lock.json"];
  const files = execFileSync("git", ["ls-files", "-z", "--", ...sources], { cwd: root, encoding: "utf8" });
  for (const rel of files.split("\0").filter(Boolean)) {
    if (/\/(sessions|workspace|backups|\.soul_history)\/|\.(jsonl|bak)$/.test(rel)) continue;
    const source = path.join(root, rel);
    if (!fs.lstatSync(source).isFile()) throw new Error(`Expected ordinary resource: ${rel}`);
    const file = path.join(dest, rel.replace(/^packages\/echo-runtime\//, ""));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(source, file);
  }
  fs.copyFileSync(path.join(root, "packaging/desktop/config.desktop.yaml"), path.join(dest, "config.desktop.yaml"));
  if (app === "os") {
    // Echo OS seeds an initially empty per-user plugin directory. Never copy
    // plugins installed by the developer building this package.
    fs.mkdirSync(path.join(dest, ".echo/plugins"), { recursive: true });
    fs.writeFileSync(path.join(dest, ".echo/plugins/.keep"), "");
  }
  fs.copyFileSync(path.join(pkg.dir, "electron/desktop-config.cjs"), path.join(dest, "runtime/desktop-config.cjs"));
  fs.copyFileSync(path.join(root, "packages/electron-shared/zero-config-bootstrap.mjs"), path.join(dest, "runtime/zero-config-bootstrap.mjs"));
}

function bindLoopback(port = 0) {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const boundPort = server.address().port;
      server.close(() => resolve(boundPort));
    });
  });
}

async function smokeBundle(node, entry, stage) {
  const port = await bindLoopback();
  const dataDir = path.join(stage, "smoke");
  console.log(`Testing staged application on 127.0.0.1:${port} using ${dataDir}`);
  try {
    run(node, [entry, "--smoke"], { ECHO_DATA_DIR: dataDir, ECHO_BACKEND_URL: "", ECHO_PACKAGE_SMOKE_PORT: String(port) });
  } finally {
    for (let attempt = 0; ; attempt++) {
      try {
        await bindLoopback(port);
        console.log(`Backend port ${port} released`);
        break;
      } catch (error) {
        if (error.code !== "EADDRINUSE" || attempt >= 50) throw error;
        await delay(200);
      }
    }
  }
}

async function stagePayload(stage) {
  const bundle = path.join(stage, "bundle");
  run(process.execPath, [...portableArgs, "--out", bundle]);
  const appBundle = mac ? path.join(bundle, display + ".app") : bundle;
  const dest = mac ? path.join(appBundle, "Contents/Resources") : bundle;
  const manifest = JSON.parse(fs.readFileSync(path.join(dest, "manifest.json")));
  if (manifest.app !== app || manifest.version !== pkg.version || manifest.platform !== target || manifest.arch !== process.arch) {
    throw new Error("Staged bundle does not match requested application, version or platform");
  }
  const entry = path.join(dest, `start-echo-${app}.mjs`);
  const node = path.join(dest, "runtime", "node" + ext);
  if (!windows) fs.copyFileSync(process.execPath, node);
  fs.mkdirSync(path.join(dest, "backend"));
  fs.copyFileSync(backend, path.join(dest, "backend", "echo-backend" + ext));
  fs.cpSync(codex, path.join(dest, "codex"), { recursive: true });
  copyResources(dest);
  fs.copyFileSync(path.join(script, "package-installed-entry.mjs"), entry);
  if (windows) {
    const { stageWindowsRenderer } = await import("./windows-renderer-root.mjs");
    stageWindowsRenderer(dest);
  }
  if (!windows) {
    const launcher = mac ? path.join(appBundle, `Contents/MacOS/launch-echo-${app}-macos.sh`) : path.join(dest, "AppRun");
    const relative = mac ? "/../Resources" : "";
    fs.writeFileSync(launcher, `#!/bin/sh
set -eu
base=$(CDPATH='' cd -- "$(dirname "$0")${relative}" && pwd)
exec "$base/runtime/node" "$base/${path.basename(entry)}" "$@"
`, { mode: 0o755 });
    for (const file of [launcher, node, path.join(dest, "echo-runtime/echo_shell"), path.join(dest, "backend/echo-backend"),
      path.join(dest, "codex/bin/codex")]) fs.chmodSync(file, 0o755);
  }
  run(node, [entry, "--doctor"], { ECHO_DATA_DIR: path.join(stage, "doctor"), ECHO_BACKEND_URL: "" });
  if (values.smoke) await smokeBundle(node, entry, stage);
  return appBundle;
}

function buildInstaller(stage, bundle, compiler) {
  const [file, zip] = artifactNames.map(name => path.join(stage, name));
  if (windows) {
    if (env.ECHO_SIGN_RELEASE === "1") signWindows(bundle);
    run(process.execPath, [path.join(script, "build-windows-installer.mjs"), "--app", app,
      "--portable", bundle, "--out", path.join(stage, "metadata")]);
    run(compiler, ["/Qp", `/O${stage}`, `/F${stem}`, path.join(stage, "metadata", brand + "-Setup.iss")]);
    if (env.ECHO_SIGN_RELEASE === "1") signWindows(file);
  } else if (mac) {
    if (env.ECHO_SIGN_RELEASE === "1") {
      run("bash", [path.join(script, "notarize-macos-release.sh"), bundle, file], { ...signingEnv, ECHO_APP_VERSION: pkg.version });
    } else {
      run("hdiutil", ["create", "-volname", display, "-srcfolder", bundle, "-format", "UDZO", file]);
    }
    run("hdiutil", ["verify", file]);
    run("ditto", ["-c", "-k", "--sequesterRsrc", "--keepParent", bundle, zip]);
    run("unzip", ["-tqq", zip]);
  } else {
    const icon = app === "os"
      ? path.join(pkg.dir, "public/images/echo-app-icon.png")
      : path.join(root, "packaging/desktop/icon.png");
    fs.copyFileSync(icon, path.join(bundle, "echo.png"));
    fs.writeFileSync(path.join(bundle, "echo.desktop"), `[Desktop Entry]
Name=${display}
Type=Application
Exec=AppRun
Icon=echo
Categories=Utility;
`);
    const runtime = env.ECHO_APPIMAGE_RUNTIME ? ["--runtime-file", env.ECHO_APPIMAGE_RUNTIME] : [];
    run(compiler, [...runtime, bundle, file], { ARCH: process.arch === "x64" ? "x86_64" : "aarch64", APPIMAGE_EXTRACT_AND_RUN: "1" });
    run(file, ["--appimage-extract-and-run", "--doctor"], { ECHO_DATA_DIR: path.join(stage, "doctor") });
  }
}

function signWindows(file) {
  run("pwsh", ["-NoProfile", "-NonInteractive", "-File", path.join(root, "packaging/windows/sign.ps1"), file], signingEnv);
}

async function main() {
  const compiler = windows ? tool("ISCC.exe", [env.ECHO_ISCC,
    path.join(env["ProgramFiles(x86)"] || "C:/Program Files (x86)", "Inno Setup 6/ISCC.exe"),
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, "Programs/Inno Setup 6/ISCC.exe")]) :
    mac ? null : tool("appimagetool", [env.ECHO_APPIMAGETOOL]);
  if (!values.prepared && !values.check) prepare();
  checkPreparedInputs();
  if (values.check || values["prepare-only"]) return;
  fs.mkdirSync(output, { recursive: true });
  const stage = fs.mkdtempSync(path.join(output, ".stage-"));
  try {
    const bundle = await stagePayload(stage);
    buildInstaller(stage, bundle, compiler);
    requireFiles(artifactNames.map(name => path.join(stage, name)));
    for (const name of artifactNames) fs.renameSync(path.join(stage, name), path.join(output, name));
    console.log(JSON.stringify({ app, version: pkg.version, output, artifactNames }));
  } finally {
    // Only the unique directory allocated above is disposable.
    if (path.dirname(stage) === output && !fs.lstatSync(stage).isSymbolicLink()) {
      fs.rmSync(stage, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}
await main();
