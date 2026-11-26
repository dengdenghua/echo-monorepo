"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const mcpOAuth = require("./mcp-oauth-deep-link.cjs");
const desktopShellCore = require("./desktop-shell-core.cjs");
const desktopConfig = require("./desktop-config.cjs");

test("mcp-oauth-deep-link accepts trusted deep link callback and rejects untrusted", () => {
  const url = mcpOAuth.buildMcpOAuthCallbackURL({
    sourceURL: "https://auth.tdx.com.cn/tdx-oauth/authorize?foo=bar",
    deepLinkURL:
      "workbuddy://callback?state=abcdefghijklmnopqrstuvwxyz12345&code=abc_123",
    backendBaseURL: "http://127.0.0.1:8310",
  });
  assert.equal(
    url,
    "http://127.0.0.1:8310/api/mcp/oauth/callback?state=abcdefghijklmnopqrstuvwxyz12345&code=abc_123",
  );
  assert.equal(
    mcpOAuth.buildMcpOAuthCallbackURL({
      sourceURL: "https://evil.example.com/tdx-oauth/",
      deepLinkURL:
        "workbuddy://callback?state=abcdefghijklmnopqrstuvwxyz12345&code=abc_123",
      backendBaseURL: "http://127.0.0.1:8310",
    }),
    null,
  );
});

test("desktop-shell-core rejects empty destinations and writes atomic journals", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "electron-shared-core-"));
  try {
    const desktopDir = path.join(tmpRoot, "Desktop");
    const src = path.join(desktopDir, "doc.txt");
    assert.deepEqual(desktopShellCore.resolveMoveTarget(src, "   ", desktopDir), {
      error: "Source and destination must be non-empty paths",
    });
    const ok = desktopShellCore.resolveMoveTarget(src, "Work", desktopDir);
    assert.equal(ok.target, path.join(desktopDir, "Work", "doc.txt"));

    const journal = path.join(tmpRoot, "journal.json");
    desktopShellCore.writeJournalFile(journal, [{ id: "1", ok: true }]);
    assert.deepEqual(desktopShellCore.readJournalFile(journal), [
      { id: "1", ok: true },
    ]);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("desktop-config rotates weak secrets and parameterizes resource directories", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "electron-shared-cfg-"));
  try {
    const bundledRoot = path.join(tmpRoot, "bundled");
    const targetRoot = path.join(tmpRoot, "user-data");
    fs.mkdirSync(path.join(bundledRoot, "agents"), { recursive: true });
    fs.mkdirSync(path.join(bundledRoot, "custom-ext"), { recursive: true });
    fs.writeFileSync(path.join(bundledRoot, "agents", "a.yaml"), "name: a\n");
    fs.writeFileSync(path.join(bundledRoot, "custom-ext", "b.txt"), "ok\n");
    fs.writeFileSync(path.join(bundledRoot, "skills.lock.json"), "{}\n");

    const customCfg = desktopConfig.createDesktopConfig({
      resourceDirectories: ["agents", "custom-ext"],
      resourceFiles: ["skills.lock.json"],
    });
    customCfg.ensureDesktopResources({ bundledRoot, targetRoot });
    assert.equal(
      fs.existsSync(path.join(targetRoot, "custom-ext", "b.txt")),
      true,
    );
    assert.equal(fs.existsSync(path.join(targetRoot, "skills.lock.json")), true);

    const template = "local_auth:\n  jwt_secret: echo-desktop-local-jwt-secret-change-me\n";
    const rotated = customCfg.withAccountSecrets(template);
    assert.equal(rotated.changed, true);
    assert.equal(
      rotated.text.includes("echo-desktop-local-jwt-secret-change-me"),
      false,
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
