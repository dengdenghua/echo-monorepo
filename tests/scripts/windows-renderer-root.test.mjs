import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  readWindowsManifest, rendererDigest, rendererDirName, stageWindowsRenderer, verifyFreshWindowsRenderer,
  verifyWindowsRenderer,
} from "../../scripts/windows-renderer-root.mjs";

const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const manifest = { app: "ai", version: "0.2.0", platform: "win32", arch: process.arch, retain: [1, "preserved"] };
const helper = "runtime/windows-renderer-root.mjs";
const linkKind = process.platform === "win32" ? "junction" : "dir";

function write(root, name, bytes = "fixture") {
  const file = path.join(root, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
  return file;
}

function fixture(t) {
  const parent = fs.realpathSync.native(os.tmpdir());
  const stage = fs.mkdtempSync(path.join(parent, ".stage-"));
  const identity = fs.lstatSync(stage, { bigint: true });
  t.after(() => {
    const now = fs.lstatSync(stage, { bigint: true });
    assert.ok(now.isDirectory() && now.dev === identity.dev && now.ino === identity.ino &&
      path.dirname(stage) === parent && fs.realpathSync.native(stage) === stage);
    fs.rmSync(stage, { recursive: true, maxRetries: 3 });
  });
  const root = path.join(stage, "bundle");
  const dist = path.join(root, "app-dist");
  write(root, "manifest.json", JSON.stringify(manifest));
  write(root, "runtime/node.exe");
  write(dist, "index.html", "index");
  write(dist, "assets/图片.bin", Buffer.from([0xff, 0, 2]));
  fs.mkdirSync(path.join(dist, "empty"));
  return { stage, root, dist };
}

test("digest covers exact relative paths, directory entries and binary bytes in ordinal order", t => {
  const { dist, stage } = fixture(t);
  const other = path.join(stage, "other");
  fs.mkdirSync(path.join(other, "empty"), { recursive: true });
  write(other, "assets/图片.bin", Buffer.from([0xff, 0, 2]));
  write(other, "index.html", "index");
  fs.utimesSync(path.join(other, "index.html"), new Date(1_000_000), new Date(2_000_000));
  const expected = hash(JSON.stringify([
    ["assets/", null], ["assets/图片.bin", hash(Buffer.from([0xff, 0, 2]))],
    ["empty/", null], ["index.html", hash("index")],
  ]));
  assert.equal(rendererDigest(dist), expected);
  assert.equal(rendererDigest(other), expected);
  assert.equal(rendererDirName(expected), "ui-" + expected);
  fs.renameSync(path.join(other, "assets"), path.join(other, "images"));
  assert.notEqual(rendererDigest(other), expected);
});

test("staging pins the manifest, moves only the temporary distribution and installs the standalone verifier", t => {
  const { root, dist } = fixture(t);
  assert.equal(verifyFreshWindowsRenderer(root, manifest), dist);
  const digest = rendererDigest(dist);
  const result = stageWindowsRenderer(root);
  assert.deepEqual(result, { ...manifest, rendererSha256: digest });
  assert.deepEqual(readWindowsManifest(root), result);
  assert.equal(fs.existsSync(dist), false);
  const current = path.join(root, "ui-" + digest);
  assert.equal(verifyFreshWindowsRenderer(root, result), current);
  assert.equal(verifyWindowsRenderer(root, result), current);
  assert.deepEqual(fs.readFileSync(path.join(root, helper)), fs.readFileSync(new URL("../../scripts/windows-renderer-root.mjs", import.meta.url)));
  assert.throws(() => stageWindowsRenderer(root), /unmodified/);
});

test("reject absent or malformed pins, foreign platform and path tricks even with legacy assets available", t => {
  const { root } = fixture(t);
  const current = stageWindowsRenderer(root);
  write(root, "app-dist/index.html");
  for (const digest of [undefined, null, 1, [], [current.rendererSha256], "", "../app-dist", "a".repeat(63),
    "f".repeat(65), "B".repeat(64), "g".repeat(64), current.rendererSha256 + "\n"]) {
    assert.throws(() => rendererDirName(digest), /SHA-256/);
    assert.throws(() => verifyWindowsRenderer(root, { ...current, rendererSha256: digest }), /SHA-256/);
  }
  assert.throws(() => verifyWindowsRenderer(root, { ...current, platform: "linux" }), /manifest/);
  assert.throws(() => verifyWindowsRenderer(root, { ...current, rendererSha256: hash("missing") }), /Missing/);
});

test("installed launch selects one explicit tree while a fresh package rejects mixed layouts", t => {
  const { root, dist } = fixture(t);
  const current = stageWindowsRenderer(root);
  const target = verifyWindowsRenderer(root, current);
  write(root, "ui-" + hash("old") + "/index.html", "old");
  assert.throws(() => verifyFreshWindowsRenderer(root, current), /layout/);
  write(dist, "index.html", "legacy");
  assert.equal(verifyWindowsRenderer(root, current), target);
  fs.renameSync(target, path.join(root, "unrelated"));
  assert.throws(() => verifyWindowsRenderer(root, current), /Missing/);
  assert.equal(fs.readFileSync(path.join(dist, "index.html"), "utf8"), "legacy");
});

test("missing files, name-only changes, edits, unexpected assets and extra empty directories fail closed", t => {
  for (const modify of [
    target => fs.unlinkSync(path.join(target, "assets/图片.bin")),
    target => fs.renameSync(path.join(target, "assets/图片.bin"), path.join(target, "assets/image.bin")),
    target => write(target, "assets/图片.bin", Buffer.from([0xff, 0, 3])),
    target => write(target, "extra.js"),
    target => fs.mkdirSync(path.join(target, "extra")),
    target => fs.rmdirSync(path.join(target, "empty")),
  ]) {
    const { root } = fixture(t);
    const current = stageWindowsRenderer(root);
    const target = verifyWindowsRenderer(root, current);
    modify(target);
    assert.throws(() => verifyWindowsRenderer(root, current), /SHA-256 mismatch/);
  }
});

test("reject noncanonical renderer root casing and absent or empty top-level index", t => {
  const { root, dist } = fixture(t);
  write(dist, "index.html", "");
  assert.throws(() => stageWindowsRenderer(root), /index.html/);
  fs.renameSync(path.join(dist, "index.html"), path.join(dist, "assets/index.html"));
  assert.throws(() => rendererDigest(dist), /index.html/);
  write(dist, "index.html", "ok");
  const current = stageWindowsRenderer(root);
  const target = verifyWindowsRenderer(root, current);
  fs.renameSync(target, path.join(root, "holding"));
  fs.renameSync(path.join(root, "holding"), path.join(root, path.basename(target).toUpperCase()));
  assert.throws(() => verifyWindowsRenderer(root, current), /ambiguous/);
});

test("never traverse a redirected distribution, asset subdirectory or installation ancestor", t => {
  for (const child of ["", "assets"]) {
    const { stage, root } = fixture(t);
    const current = stageWindowsRenderer(root);
    const target = path.join(verifyWindowsRenderer(root, current), child);
    const external = path.join(stage, "outside");
    fs.renameSync(target, external);
    fs.symlinkSync(external, target, linkKind);
    assert.throws(() => verifyWindowsRenderer(root, current), /Linked|redirected/);
    assert.ok(fs.statSync(external).isDirectory());
  }
  const { stage, root } = fixture(t);
  const current = stageWindowsRenderer(root);
  const alias = path.join(stage, "alias");
  fs.symlinkSync(root, alias, linkKind);
  assert.throws(() => verifyWindowsRenderer(alias, current), /Linked|redirected/);
  assert.throws(() => rendererDigest(path.join(alias, rendererDirName(current.rendererSha256))), /Linked|redirected/);
});

test("hard links to the index, manifest or runtime module are not accepted", t => {
  for (const file of ["index", "manifest.json", helper]) {
    const { stage, root } = fixture(t);
    const current = stageWindowsRenderer(root);
    const target = verifyWindowsRenderer(root, current);
    const link = file === "index" ? path.join(target, "index.html") : path.join(root, file);
    fs.linkSync(link, path.join(stage, "alias"));
    if (file === "manifest.json") assert.throws(() => readWindowsManifest(root), /Linked/);
    else assert.throws(() => verifyFreshWindowsRenderer(root, current), /Linked/);
  }
});

test("reject ambiguous or partial fresh layouts before converting any stage", t => {
  for (const file of ["ui-existing/asset", "UI-a", helper]) {
    const { root, dist } = fixture(t);
    write(root, file);
    assert.throws(() => verifyFreshWindowsRenderer(root, manifest), /layout/);
    assert.throws(() => stageWindowsRenderer(root), /layout/);
    assert.deepEqual(readWindowsManifest(root), manifest);
    assert.ok(fs.statSync(dist).isDirectory());
  }
  const { root } = fixture(t);
  const current = stageWindowsRenderer(root);
  assert.throws(() => verifyFreshWindowsRenderer(root, manifest), /layout/);
  fs.unlinkSync(path.join(root, helper));
  assert.throws(() => verifyFreshWindowsRenderer(root, current), /layout/);
});

test("ordinary portable or installed paths cannot be converted, even with matching assets", t => {
  const { stage, root } = fixture(t);
  const portable = path.join(stage, "portable");
  fs.renameSync(root, portable);
  assert.throws(() => stageWindowsRenderer(portable), /stage/);
  const installed = path.join(stage, "installed", "bundle");
  fs.mkdirSync(path.dirname(installed));
  fs.renameSync(portable, installed);
  assert.throws(() => stageWindowsRenderer(installed), /stage/);
  assert.ok(fs.existsSync(path.join(installed, "app-dist/index.html")));
  assert.deepEqual(readWindowsManifest(installed), manifest);
});

test("manifest and runtime redirects are rejected before any packaging writes", t => {
  const { root, stage } = fixture(t);
  fs.linkSync(path.join(root, "manifest.json"), path.join(stage, "other.json"));
  assert.throws(() => stageWindowsRenderer(root), /Linked/);
  const other = fixture(t);
  const external = path.join(other.stage, "outside");
  fs.renameSync(path.join(other.root, "runtime"), external);
  fs.symlinkSync(external, path.join(other.root, "runtime"), linkKind);
  assert.throws(() => stageWindowsRenderer(other.root), /Linked/);
  assert.deepEqual(fs.readdirSync(external), ["node.exe"]);
});

test("real installed entry verifies both doctor and launch before any fallback or profile initialization",
  { skip: process.platform !== "win32" }, t => {
    const { root, dist, stage } = fixture(t);
    const current = stageWindowsRenderer(root);
    const target = verifyWindowsRenderer(root, current);
    write(dist, "index.html", "stale");
    for (const file of ["echo-runtime/echo_shell.exe", "echo-sdk/index.mjs", "backend/echo-backend.exe",
      "lean-browser/Chrome-bin/chrome.exe", "codex/bin/codex.exe", "config.desktop.yaml"]) write(root, file);
    write(root, "codex/echo-codex-bundle.json", "{}");
    write(root, "runtime/echo-shell-host.mjs",
      "export function launchEchoShellApp({distDir}) { console.log(JSON.stringify({distDir})); }");
    write(root, "runtime/zero-config-bootstrap.mjs",
      "export function resolveDefaultDataDir() { return process.cwd(); }");
    write(root, "runtime/desktop-config.cjs", "module.exports = {};");
    const entry = path.join(root, "start-echo-ai.mjs");
    fs.copyFileSync(fileURLToPath(new URL("../../scripts/package-installed-entry.mjs", import.meta.url)), entry);
    function invoke(...args) {
      return spawnSync(process.execPath, [entry, ...args], {
        cwd: root, timeout: 15_000, windowsHide: true, encoding: "utf8",
        env: { SystemRoot: process.env.SystemRoot, TEMP: stage, TMP: stage, NODE_DISABLE_COMPILE_CACHE: "1",
          ECHO_BACKEND_URL: "http://127.0.0.1:1" },
      });
    }
    const doctor = invoke("--doctor");
    assert.equal(doctor.status, 0, doctor.stderr);
    assert.equal(JSON.parse(doctor.stdout).ok, true);
    const started = invoke();
    assert.equal(started.status, 0, started.stderr);
    assert.equal(JSON.parse(started.stdout).distDir, target);
    write(target, "unexpected.js");
    for (const args of [[], ["--doctor"]]) {
      const result = invoke(...args);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /renderer SHA-256 mismatch/);
      assert.equal(result.stdout, "");
    }
    write(root, "manifest.json", JSON.stringify(manifest));
    assert.match(invoke("--doctor").stderr, /Invalid Windows renderer SHA-256/);
  });
