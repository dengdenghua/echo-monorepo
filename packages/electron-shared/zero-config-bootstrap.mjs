/**
 * Zero-config first-run bootstrap for Echo AI / Echo OS portable & installed apps.
 *
 * Ensures standard per-user app data, workspace, logs, sandbox dirs and a clean
 * minimal `config.local.yaml` exist on first launch without ever overwriting an
 * existing user configuration.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function resolveDefaultDataDir(
  appKind = "ai",
  env = process.env,
  platform = process.platform,
) {
  if (env.ECHO_DATA_DIR && String(env.ECHO_DATA_DIR).trim()) {
    return path.resolve(String(env.ECHO_DATA_DIR).trim());
  }
  const appFolder = appKind === "os" ? "EchoOS" : "EchoAI";
  if (platform === "win32") {
    const base = env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    return path.join(base, appFolder);
  }
  if (platform === "darwin") {
    return path.join(os.homedir(), "Library", "Application Support", appFolder);
  }
  const xdg = env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
  return path.join(xdg, appFolder.toLowerCase());
}

function buildDefaultConfigYaml(appKind) {
  const name = appKind === "os" ? "echo-os-desktop" : "echo-ai-desktop";
  return [
    `name: ${name}`,
    "version_compat: '0.3'",
    "default_arm_id: code_arm",
    "sandbox:",
    "  process: auto",
    "oct:",
    "  enabled: true",
    "  base_url: https://api.echo-age.com",
    "  default_model: qwen3.5-flash",
    "",
  ].join("\n");
}

export function probeBundleCompleteness(bundleDir, platform = process.platform) {
  const root = path.resolve(bundleDir);
  const exeName = platform === "win32" ? "echo_shell.exe" : "echo_shell";
  const chromeRel =
    platform === "win32"
      ? path.join("lean-browser", "Chrome-bin", "chrome.exe")
      : path.join("lean-browser", "chrome");
  const checks = {
    echoShell:
      fs.existsSync(path.join(root, "echo-runtime", exeName)) ||
      fs.existsSync(path.join(root, exeName)),
    chrome: fs.existsSync(path.join(root, chromeRel)),
    echoSdk: fs.existsSync(path.join(root, "echo-sdk", "index.mjs")),
    appDist: fs.existsSync(path.join(root, "app-dist", "index.html")),
    manifest: fs.existsSync(path.join(root, "manifest.json")),
  };
  const missing = Object.entries(checks)
    .filter(([, present]) => !present)
    .map(([name]) => name);
  return { checks, missing };
}

export function ensureFirstRunBootstrap({
  appKind = "ai",
  bundleDir,
  dataDir = null,
  env = process.env,
  platform = process.platform,
}) {
  const resolvedDataDir = dataDir
    ? path.resolve(dataDir)
    : resolveDefaultDataDir(appKind, env, platform);
  const firstRun = !fs.existsSync(path.join(resolvedDataDir, "first-run-status.json"));

  for (const sub of ["", "workspaces", "logs", "sandbox"]) {
    fs.mkdirSync(sub ? path.join(resolvedDataDir, sub) : resolvedDataDir, {
      recursive: true,
    });
  }

  const configPath = path.join(resolvedDataDir, "config.local.yaml");
  let configCreated = false;
  if (!fs.existsSync(configPath)) {
    fs.writeFileSync(configPath, buildDefaultConfigYaml(appKind), "utf8");
    configCreated = true;
  }

  const { checks, missing } = probeBundleCompleteness(bundleDir, platform);
  const ok = checks.echoShell && checks.echoSdk && checks.appDist;
  const status = {
    ok,
    appKind,
    firstRun,
    zeroElectron: true,
    bundleDir: path.resolve(bundleDir),
    dataDir: resolvedDataDir,
    configPath,
    configCreated,
    checks,
    missing,
    checkedAt: new Date().toISOString(),
  };
  fs.writeFileSync(
    path.join(resolvedDataDir, "first-run-status.json"),
    JSON.stringify(status, null, 2) + "\n",
    "utf8",
  );
  return status;
}

export function saveQuickConnectModel({
  dataDir = null,
  appKind = "ai",
  entryId = "default",
  provider = "openai",
  baseUrl,
  model,
  apiKey,
  env = process.env,
  platform = process.platform,
}) {
  if (!baseUrl || !model || !apiKey) {
    throw new Error("baseUrl, model, and apiKey are required for quick-connect");
  }
  const resolvedDataDir = dataDir
    ? path.resolve(dataDir)
    : resolveDefaultDataDir(appKind, env, platform);
  fs.mkdirSync(resolvedDataDir, { recursive: true });
  const modelsPath = path.join(resolvedDataDir, "custom_models.json");
  let existing = {};
  if (fs.existsSync(modelsPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(modelsPath, "utf8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        existing = parsed;
      }
    } catch {
      existing = {};
    }
  }
  existing[entryId] = {
    provider: String(provider),
    base_url: String(baseUrl).replace(/\/+$/, ""),
    model: String(model),
    api_key: String(apiKey),
    supports_tool_use: true,
    updated_at: new Date().toISOString(),
  };
  fs.writeFileSync(modelsPath, JSON.stringify(existing, null, 2) + "\n", {
    encoding: "utf8",
    mode: 0o600,
  });
  return {
    ok: true,
    entryId,
    provider: String(provider),
    baseUrl: String(baseUrl).replace(/\/+$/, ""),
    model: String(model),
    customModelsPath: modelsPath,
    apiKeyConfigured: true,
  };
}
