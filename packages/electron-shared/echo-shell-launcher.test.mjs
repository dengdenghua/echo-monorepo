import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  buildEchoShellLaunchSpec,
  detectDesktopRuntimeCapabilities,
  resolveEchoChromiumExecutable,
  resolveEchoShellExecutable,
} = require("./echo-shell-launcher.cjs");

const BIN_NAME = process.platform === "win32" ? "echo_shell.exe" : "echo_shell";
const CHROME_NAME = process.platform === "win32" ? "chrome.exe" : "chrome";

test("buildEchoShellLaunchSpec falls back to Electron when echo_shell binary is missing", (t) => {
  const emptyRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-shell-empty-"));
  const prevEnv = process.env.ECHO_SHELL_EXE;
  delete process.env.ECHO_SHELL_EXE;
  t.after(() => {
    if (prevEnv !== undefined) process.env.ECHO_SHELL_EXE = prevEnv;
    fs.rmSync(emptyRoot, { recursive: true, force: true });
  });

  const spec = buildEchoShellLaunchSpec({ workspaceRoot: emptyRoot });
  assert.equal(spec.mode, "electron-fallback");
  assert.equal(spec.executable, null);
  assert.deepEqual(spec.args, []);
  assert.ok(spec.pipeName.length > 0);
});

test("resolveEchoShellExecutable and buildEchoShellLaunchSpec discover sibling build and propagate flags", (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-shell-ok-"));
  const binDir = path.join(tmpRoot, "echo-chromium", "src", "out", "Lean");
  fs.mkdirSync(binDir, { recursive: true });
  const fakeShell = path.join(binDir, BIN_NAME);
  const fakeChrome = path.join(binDir, CHROME_NAME);
  fs.writeFileSync(fakeShell, "stub", "utf8");
  fs.writeFileSync(fakeChrome, "stub", "utf8");

  t.after(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  const resolved = resolveEchoShellExecutable({ workspaceRoot: tmpRoot });
  assert.equal(resolved, fakeShell);

  const spec = buildEchoShellLaunchSpec({
    workspaceRoot: tmpRoot,
    pipeName: "\\\\.\\pipe\\echo-test-123",
    appRoot: path.join(tmpRoot, "ui"),
    userDataDir: path.join(tmpRoot, "data"),
    allowDevOrigin: "http://127.0.0.1:5173",
    frameless: true,
  });

  assert.equal(spec.mode, "echo-shell");
  assert.equal(spec.executable, fakeShell);
  assert.ok(spec.args.includes("--echo-pipe=\\\\.\\pipe\\echo-test-123"));
  assert.ok(spec.args.includes(`--app-root=${path.resolve(tmpRoot, "ui")}`));
  assert.ok(spec.args.includes(`--user-data-dir=${path.resolve(tmpRoot, "data")}`));
  assert.ok(spec.args.includes("--allow-dev-origin=http://127.0.0.1:5173"));
  assert.ok(spec.args.includes("--frameless"));

  const caps = detectDesktopRuntimeCapabilities({ workspaceRoot: tmpRoot });
  assert.equal(caps.echoShellAvailable, true);
  assert.equal(caps.echoShellExecutable, fakeShell);
  assert.equal(caps.echoChromiumAvailable, true);
  assert.equal(caps.echoChromiumExecutable, fakeChrome);

  const derivedSpec = buildEchoShellLaunchSpec({
    workspaceRoot: tmpRoot,
    devUrl: "http://127.0.0.1:5173/#/desktop",
  });
  assert.ok(derivedSpec.args.includes("--allow-dev-origin=http://127.0.0.1:5173"));

  const distRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-shell-dist-"));
  const distBinDir = path.join(distRoot, "dist", "echo-runtime");
  fs.mkdirSync(distBinDir, { recursive: true });
  const distExe = path.join(distBinDir, BIN_NAME);
  fs.writeFileSync(distExe, "stub", "utf8");
  try {
    const resolvedFromSearchRoot = resolveEchoShellExecutable({
      workspaceRoot: tmpRoot,
      searchRoots: [distRoot],
    });
    assert.equal(resolvedFromSearchRoot, fakeShell);
    const resolvedDistOnly = resolveEchoShellExecutable({
      workspaceRoot: distRoot,
    });
    assert.equal(resolvedDistOnly, distExe);
  } finally {
    fs.rmSync(distRoot, { recursive: true, force: true });
  }

  const leanRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-lean-dist-"));
  const leanChromeDir = path.join(leanRoot, "dist", "lean-browser", "Chrome-bin");
  fs.mkdirSync(leanChromeDir, { recursive: true });
  const leanChromeExe = path.join(leanChromeDir, CHROME_NAME);
  fs.writeFileSync(leanChromeExe, "stub", "utf8");
  try {
    assert.equal(resolveEchoChromiumExecutable({ workspaceRoot: leanRoot }), leanChromeExe);
  } finally {
    fs.rmSync(leanRoot, { recursive: true, force: true });
  }
});
