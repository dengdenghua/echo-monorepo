import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ensureFirstRunBootstrap,
  resolveDefaultDataDir,
  saveQuickConnectModel,
} from "./zero-config-bootstrap.mjs";

describe("zero-config-bootstrap", () => {
  it("respects ECHO_DATA_DIR override and platform defaults", () => {
    const custom = resolveDefaultDataDir("ai", { ECHO_DATA_DIR: "E:\\custom\\echo" }, "win32");
    assert.equal(custom, path.resolve("E:\\custom\\echo"));
    const winDefault = resolveDefaultDataDir("ai", { LOCALAPPDATA: "C:\\Users\\Demo\\AppData\\Local" }, "win32");
    assert.equal(winDefault, path.join("C:\\Users\\Demo\\AppData\\Local", "EchoAI"));
  });

  it("bootstraps data directories & default config without overwriting existing config", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-zc-"));
    try {
      const bundleDir = path.join(tmpRoot, "bundle");
      const dataDir = path.join(tmpRoot, "data");
      fs.mkdirSync(path.join(bundleDir, "echo-runtime"), { recursive: true });
      fs.mkdirSync(path.join(bundleDir, "lean-browser", "Chrome-bin"), { recursive: true });
      fs.mkdirSync(path.join(bundleDir, "echo-sdk"), { recursive: true });
      fs.mkdirSync(path.join(bundleDir, "app-dist"), { recursive: true });
      fs.writeFileSync(path.join(bundleDir, "echo-runtime", "echo_shell.exe"), "bin");
      fs.writeFileSync(path.join(bundleDir, "lean-browser", "Chrome-bin", "chrome.exe"), "bin");
      fs.writeFileSync(path.join(bundleDir, "echo-sdk", "index.mjs"), "export {};\n");
      fs.writeFileSync(path.join(bundleDir, "app-dist", "index.html"), "<html></html>");
      fs.writeFileSync(path.join(bundleDir, "manifest.json"), "{}\n");

      const first = ensureFirstRunBootstrap({
        appKind: "ai",
        bundleDir,
        dataDir,
        platform: "win32",
      });
      assert.equal(first.ok, true);
      assert.equal(first.firstRun, true);
      assert.equal(first.configCreated, true);
      assert.equal(first.missing.length, 0);

      fs.writeFileSync(first.configPath, "custom_marker: true\n", "utf8");
      const second = ensureFirstRunBootstrap({
        appKind: "ai",
        bundleDir,
        dataDir,
        platform: "win32",
      });
      assert.equal(second.firstRun, false);
      assert.equal(second.configCreated, false);
      assert.equal(fs.readFileSync(first.configPath, "utf8"), "custom_marker: true\n");
      fs.truncateSync(path.join(bundleDir, "lean-browser", "Chrome-bin", "chrome.exe"));
      fs.unlinkSync(path.join(bundleDir, "manifest.json"));
      const incomplete = ensureFirstRunBootstrap({ appKind: "ai", bundleDir, dataDir, platform: "win32" });
      assert.equal(incomplete.ok, false);
      assert.deepEqual(incomplete.missing, ["chrome", "manifest"]);
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });

  it("saves quick-connect model to custom_models.json without leaking secrets", () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "echo-qc-"));
    try {
      fs.writeFileSync(
        path.join(tmpRoot, "custom_models.json"),
        JSON.stringify({ existing: { provider: "deepseek", model: "deepseek-chat" } }),
        "utf8",
      );
      const res = saveQuickConnectModel({
        dataDir: tmpRoot,
        entryId: "primary",
        provider: "openai",
        baseUrl: "https://api.example.test/v1/",
        model: "qwen3.5-flash",
        apiKey: "sk-super-secret-value",
      });
      assert.equal(res.ok, true);
      assert.equal(res.apiKeyConfigured, true);
      assert.equal(JSON.stringify(res).includes("sk-super-secret-value"), false);

      const saved = JSON.parse(fs.readFileSync(res.customModelsPath, "utf8"));
      assert.equal(saved.existing.model, "deepseek-chat");
      assert.equal(saved.primary.base_url, "https://api.example.test/v1");
      assert.equal(saved.primary.api_key, "sk-super-secret-value");
    } finally {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  });
});
