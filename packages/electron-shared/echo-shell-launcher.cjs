"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const IS_WIN = process.platform === "win32";
const ECHO_SHELL_BIN = IS_WIN ? "echo_shell.exe" : "echo_shell";
const ECHO_CHROME_BIN = IS_WIN ? "chrome.exe" : "chrome";

function _defaultPipeName(prefix = "echo-shell") {
  const envPipe =
    prefix === "echo-shell"
      ? process.env.ECHO_SHELL_PIPE_NAME
      : process.env.EGO_BROWSER_PIPE_NAME;
  if (envPipe && String(envPipe).trim()) {
    return String(envPipe).trim();
  }
  const suffix = `${prefix}-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
  if (IS_WIN) {
    return `\\\\.\\pipe\\${suffix}`;
  }
  const baseDir = process.env.XDG_RUNTIME_DIR || os.tmpdir();
  return path.join(baseDir, `${suffix}.sock`);
}

function _firstExistingFile(candidates) {
  for (const candidate of candidates) {
    if (!candidate) continue;
    const resolved = path.resolve(String(candidate));
    try {
      if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
        return resolved;
      }
    } catch {
      // Ignore inaccessible candidate path
    }
  }
  return null;
}

/**
 * Resolve local echo_shell executable from explicit options, env overrides,
 * packaged dist/echo-runtime, or sibling echo-chromium build output.
 */
function resolveEchoShellExecutable(options = {}) {
  const workspaceRoot = options.workspaceRoot
    ? path.resolve(String(options.workspaceRoot))
    : path.resolve(__dirname, "..", "..", "..");
  const extraSearchRoots = Array.isArray(options.searchRoots)
    ? options.searchRoots.map((r) => path.resolve(String(r)))
    : [];

  const roots = [workspaceRoot, ...extraSearchRoots];
  const candidates = [
    options.exePath,
    process.env.ECHO_SHELL_EXE,
  ];
  for (const root of roots) {
    candidates.push(
      path.join(root, "dist", "echo-runtime", ECHO_SHELL_BIN),
      path.join(root, "echo-chromium", "dist", "echo-runtime", ECHO_SHELL_BIN),
      path.join(root, "echo-chromium", "src", "out", "Lean", ECHO_SHELL_BIN),
    );
    if (!IS_WIN) {
      candidates.push(
        path.join(root, "echo-chromium", "src", "out", `Lean-Linux-${process.arch === "arm64" ? "arm64" : "x64"}`, ECHO_SHELL_BIN),
        path.join(root, "echo-chromium", "dist", `echo-runtime-linux-${process.arch === "arm64" ? "arm64" : "x64"}`, ECHO_SHELL_BIN),
      );
    }
  }
  if (!IS_WIN) {
    candidates.push(
      "/opt/echo-shell/echo_shell",
      "/usr/local/lib/echo-shell/echo_shell",
    );
  }
  return _firstExistingFile(candidates);
}

/**
 * Resolve local Echo-Chromium Lean AI Browser executable if installed.
 */
function resolveEchoChromiumExecutable(options = {}) {
  const workspaceRoot = options.workspaceRoot
    ? path.resolve(String(options.workspaceRoot))
    : path.resolve(__dirname, "..", "..", "..");
  const extraSearchRoots = Array.isArray(options.searchRoots)
    ? options.searchRoots.map((r) => path.resolve(String(r)))
    : [];

  const roots = [workspaceRoot, ...extraSearchRoots];
  const candidates = [
    options.chromeExePath,
    process.env.EGO_CHROME_EXE,
  ];
  for (const root of roots) {
    candidates.push(
      path.join(root, "dist", "echo-chromium", ECHO_CHROME_BIN),
      path.join(root, "dist", "lean-browser", "Chrome-bin", ECHO_CHROME_BIN),
      path.join(root, "echo-chromium", "dist", "lean-browser", "Chrome-bin", ECHO_CHROME_BIN),
      path.join(root, "echo-chromium", "src", "out", "Lean", ECHO_CHROME_BIN),
    );
    if (!IS_WIN) {
      candidates.push(
        path.join(root, "echo-chromium", "src", "out", `Lean-Linux-${process.arch === "arm64" ? "arm64" : "x64"}`, ECHO_CHROME_BIN),
      );
    }
  }
  if (!IS_WIN) {
    candidates.push("/opt/echo-chromium/chrome");
  }
  return _firstExistingFile(candidates);
}

function deriveDevOrigin(devUrl) {
  if (!devUrl) return "";
  try {
    const parsed = new URL(String(devUrl));
    if (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return parsed.origin;
    }
    if (parsed.protocol === "file:") {
      return "file";
    }
  } catch {
    return "";
  }
  return "";
}

/**
 * Build launch arguments and mode selection for Echo Shell vs Electron fallback.
 */
function buildEchoShellLaunchSpec(options = {}) {
  const executable = resolveEchoShellExecutable(options);
  const pipeName =
    (options.pipeName && String(options.pipeName).trim()) ||
    _defaultPipeName("echo-shell");
  const allowDevOrigin =
    (options.allowDevOrigin && String(options.allowDevOrigin).trim()) ||
    (process.env.ECHO_ALLOW_DEV_ORIGIN &&
      String(process.env.ECHO_ALLOW_DEV_ORIGIN).trim()) ||
    deriveDevOrigin(options.devUrl);

  if (!executable) {
    return {
      mode: "electron-fallback",
      executable: null,
      args: [],
      pipeName,
      env: { ...process.env },
    };
  }

  const args = [`--echo-pipe=${pipeName}`];
  if (options.appRoot) {
    args.push(`--app-root=${path.resolve(String(options.appRoot))}`);
  }
  if (options.userDataDir) {
    args.push(`--user-data-dir=${path.resolve(String(options.userDataDir))}`);
  }
  if (allowDevOrigin) {
    args.push(`--allow-dev-origin=${allowDevOrigin}`);
  }
  if (options.frameless) {
    args.push("--frameless");
  }

  return {
    mode: "echo-shell",
    executable,
    args,
    pipeName,
    env: {
      ...process.env,
      ECHO_SHELL_EXE: executable,
      ECHO_SHELL_PIPE_NAME: pipeName,
    },
  };
}

/**
 * Inspect local Echo-Chromium & Echo Shell runtime availability without mutating
 * or overriding default Electron startup behavior.
 */
function detectDesktopRuntimeCapabilities(options = {}) {
  const echoShellExecutable = resolveEchoShellExecutable(options);
  const echoChromiumExecutable = resolveEchoChromiumExecutable(options);
  return {
    platform: process.platform,
    arch: process.arch,
    echoShellAvailable: Boolean(echoShellExecutable),
    echoShellExecutable,
    echoChromiumAvailable: Boolean(echoChromiumExecutable),
    echoChromiumExecutable,
    egoPipeName: _defaultPipeName("ego-browser-ipc"),
  };
}

module.exports = {
  buildEchoShellLaunchSpec,
  detectDesktopRuntimeCapabilities,
  resolveEchoChromiumExecutable,
  resolveEchoShellExecutable,
};
