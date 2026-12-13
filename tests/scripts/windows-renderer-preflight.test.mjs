import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { desktopApp } from "../../scripts/package-common.mjs";
import { isolatedEnvironment } from "../../scripts/verify-installed-desktop.mjs";
import { compilerPin, pinDirectory, verifyInput } from "../../scripts/windows-lifecycle-policy.mjs";
import { rendererDigest, rendererDirName } from "../../scripts/windows-renderer-root.mjs";

const version = desktopApp("ai").version;
const builder = fileURLToPath(new URL("../../scripts/build-windows-installer.mjs", import.meta.url));
const windows = process.platform === "win32";
const asset = "assets/图片[1] $x's.bin";

function write(root, name, bytes = "fixture") {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
  return file;
}

function fixture(t) {
  const parent = fs.realpathSync.native(os.tmpdir());
  const root = fs.mkdtempSync(path.join(parent, "echo-qa-"));
  const guard = pinDirectory(root);
  t.after(() => {
    guard();
    assert.equal(path.dirname(root), parent);
    fs.rmSync(root, { recursive: true, maxRetries: 3 });
  });
  const source = path.join(root, "Echo-Install-" + randomUUID());
  const target = path.join(root, "Echo-Install-" + randomUUID());
  const meta = path.join(root, "release");
  const dist = path.join(source, "app-dist");
  write(dist, asset, Buffer.from([0, 1, 255]));
  write(dist, "index.html", "index");
  fs.mkdirSync(path.join(dist, "empty"));
  const rendererSha256 = rendererDigest(dist);
  const name = rendererDirName(rendererSha256);
  fs.renameSync(dist, path.join(source, name));
  const manifest = { app: "ai", name: "echo-ai-desktop", version, platform: "win32", arch: "x64",
    zeroElectron: true, rendererSha256 };
  write(source, "manifest.json", JSON.stringify(manifest));
  for (const file of ["start-echo-ai.mjs", "runtime/node.exe", "echo-runtime/echo_shell.exe", "echo-sdk/index.mjs",
    "lean-browser/Chrome-bin/chrome.exe", "runtime/windows-renderer-root.mjs"]) write(source, file);
  const env = windows ? isolatedEnvironment(root, path.join(root, "test-profile")) : undefined;
  if (windows) fs.mkdirSync(env.USERPROFILE);
  const opts = { cwd: root, env, timeout: 20_000, encoding: "utf8", stdio: "pipe", windowsHide: true };
  const build = (...args) => execFileSync(process.execPath,
    [builder, "--app", "ai", "--portable", source, "--out", meta, ...args], opts);
  build();
  const policy = path.join(meta, "Check-EchoAI.ps1");
  const distTarget = path.join(target, name);
  function preflight(expected) {
    const powershell = path.join(env.SystemRoot, "System32/WindowsPowerShell/v1.0/powershell.exe");
    const result = spawnSync(powershell, ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned",
      "-File", policy, "-InstallDir", target], opts);
    assert.ifError(result.error);
    if (expected) {
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, expected);
    } else assert.equal(result.status, 0, result.stderr);
  }
  return { root, source, target, distTarget, name, manifest, meta, policy, opts, build, preflight };
}

test("release verification rejects a stale or modified renderer preflight", t => {
  const { build, policy } = fixture(t);
  build("--verify-only");
  fs.writeFileSync(policy, "exit 0");
  assert.throws(() => build("--verify-only"), /Installation policy does not match/);
});

test("an empty or partial target can be repaired without touching old trees or user data", { skip: !windows }, t => {
  const { source, target, distTarget, name, manifest, preflight } = fixture(t);
  preflight();
  assert.ok(!fs.existsSync(target));
  fs.mkdirSync(target);
  preflight();
  assert.deepEqual(fs.readdirSync(target), []);
  write(target, "manifest.json", JSON.stringify(manifest));
  const old = write(target, "ui-" + "a".repeat(64) + "/unknown.txt", "old");
  const sentinel = write(target, "app-dist/user.txt", "original");
  preflight();
  fs.mkdirSync(distTarget);
  preflight();
  const index = write(distTarget, "index.html", "index");
  preflight();
  assert.deepEqual(fs.readdirSync(distTarget), ["index.html"]);
  fs.cpSync(path.join(source, name), distTarget, { recursive: true });
  preflight();
  assert.equal(rendererDigest(distTarget), manifest.rendererSha256);
  assert.equal(fs.readFileSync(index, "utf8"), "index");
  assert.equal(fs.readFileSync(old, "utf8"), "old");
  assert.equal(fs.readFileSync(sentinel, "utf8"), "original");
});

test("unknown, modified and wrongly typed UI entries block all writes even on a legacy upgrade", { skip: !windows }, t => {
  const { target, distTarget, manifest, preflight } = fixture(t);
  const { rendererSha256, app, ...legacy } = manifest;
  const installed = write(target, "manifest.json", JSON.stringify(legacy));
  const unexpected = /Unexpected file or directory/;
  const stale = write(distTarget, "assets/unexpected.js", "user bytes");
  preflight(unexpected);
  assert.equal(fs.readFileSync(stale, "utf8"), "user bytes");
  fs.unlinkSync(stale);
  const empty = path.join(distTarget, "unknown-empty");
  fs.mkdirSync(empty);
  preflight(unexpected);
  fs.rmdirSync(empty);
  const changed = write(distTarget, "index.html", "INDEX");
  preflight(/Modified file/);
  assert.equal(fs.readFileSync(changed, "utf8"), "INDEX");
  fs.unlinkSync(changed);
  fs.mkdirSync(changed);
  preflight(unexpected);
  fs.rmdirSync(changed);
  const wrongType = write(distTarget, "empty", "keep");
  preflight(unexpected);
  assert.equal(fs.readFileSync(wrongType, "utf8"), "keep");
  fs.unlinkSync(wrongType);
  write(distTarget, "INDEX.HTML", "index");
  preflight(unexpected);
  assert.equal(fs.readFileSync(installed, "utf8"), JSON.stringify(legacy));
  assert.equal(path.basename(distTarget), rendererDirName(rendererSha256));
});

test("linked or case-aliased targets and a higher legacy version are never repaired", { skip: !windows }, t => {
  const { root, target, distTarget, manifest, preflight } = fixture(t);
  const { rendererSha256, app, ...legacy } = manifest;
  const newer = version === "0.2.0" ? "0.3.0" : (Number(version.split(".")[0]) + 1) + ".0.0";
  write(target, "manifest.json", JSON.stringify({ ...legacy, version: newer }));
  preflight(/downgrade/);
  write(target, "manifest.json", JSON.stringify(manifest));
  const alias = path.join(target, rendererDirName(rendererSha256).toUpperCase());
  fs.mkdirSync(alias);
  preflight(/Unexpected file or directory/);
  fs.rmdirSync(alias);
  const outside = path.join(root, "outside");
  const file = write(outside, "index.html", "index");
  fs.symlinkSync(outside, distTarget, "junction");
  preflight(/linked installation path/);
  fs.unlinkSync(distTarget);
  fs.mkdirSync(distTarget);
  fs.linkSync(file, path.join(distTarget, "index.html"));
  preflight(/Linked file/);
  assert.equal(fs.readFileSync(file, "utf8"), "index");
});

test("pinned Inno compiler embeds the new preflight without running the installer", {
  skip: !windows || !process.env.ECHO_ISCC,
}, t => {
  const { meta, opts, target } = fixture(t);
  verifyInput(process.env.ECHO_ISCC, compilerPin);
  execFileSync(process.env.ECHO_ISCC, ["/Q", "/O" + meta, "/FProbe", path.join(meta, "EchoAI-Setup.iss")], opts);
  assert.ok(fs.statSync(path.join(meta, "Probe.exe")).size > 0);
  assert.ok(!fs.existsSync(target));
});
