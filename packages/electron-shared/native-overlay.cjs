const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

function resolveNativeOverlayPython(searchRoots = []) {
  const roots = [
    ...searchRoots,
    path.resolve(__dirname, "..", ".."),
    path.resolve(__dirname, "..", "echo-runtime"),
  ];
  for (const root of roots) {
    if (!root) continue;
    const candidates = [
      path.join(root, ".venv", "Scripts", "python.exe"),
      path.join(root, ".venv", "bin", "python"),
      path.join(root, "packages", "echo-runtime", ".venv", "Scripts", "python.exe"),
    ];
    for (const exe of candidates) {
      if (fs.existsSync(exe)) {
        const runtimeDir = fs.existsSync(path.join(root, "packages", "echo-runtime", "runtime"))
          ? path.join(root, "packages", "echo-runtime")
          : root;
        return { pythonCommand: exe, runtimeRoot: runtimeDir };
      }
    }
  }
  return { pythonCommand: "", runtimeRoot: "" };
}

/**
 * Zero-Electron native desktop intent overlay host for Echo Shell.
 * Allocates a per-launch feedback file + session token for the managed backend
 * and launches the lightweight Win32 layered overlay sidecar on Windows.
 */
function createNativeOverlayHost({
  directory = os.tmpdir(),
  searchRoots = [],
  pythonCommand = "",
  runtimeRoot = "",
  spawnFn = spawn,
  platform = process.platform,
  env = process.env,
} = {}) {
  const session = crypto.randomBytes(16).toString("hex");
  const file = path.join(directory, `automation-feedback-${session}.json`);
  let child = null;
  let running = false;

  return {
    file,
    session,
    get running() {
      return running;
    },
    start() {
      if (running) return;
      running = true;
      try {
        fs.mkdirSync(directory, { recursive: true });
      } catch {
        // Best-effort directory setup; backend falls back gracefully.
      }
      env.ECHO_AUTOMATION_FEEDBACK_FILE = file;
      env.ECHO_AUTOMATION_FEEDBACK_SESSION = session;

      if (platform !== "win32") return;
      const resolved = pythonCommand
        ? { pythonCommand, runtimeRoot: runtimeRoot || path.resolve(__dirname, "..", "echo-runtime") }
        : resolveNativeOverlayPython(searchRoots);
      if (!resolved.pythonCommand) return;
      try {
        child = spawnFn(
          resolved.pythonCommand,
          [
            "-m",
            "runtime.execution.suckers.computer_native_overlay",
            "--file",
            file,
            "--session",
            session,
          ],
          {
            cwd: resolved.runtimeRoot || undefined,
            env: { ...env },
            stdio: "ignore",
            windowsHide: true,
          },
        );
        child?.unref?.();
        child?.once?.("exit", () => {
          child = null;
        });
      } catch {
        child = null;
      }
    },
    stop() {
      running = false;
      if (child) {
        try {
          child.kill();
        } catch {
          // Process may have already exited.
        }
        child = null;
      }
      if (env.ECHO_AUTOMATION_FEEDBACK_FILE === file) {
        delete env.ECHO_AUTOMATION_FEEDBACK_FILE;
      }
      if (env.ECHO_AUTOMATION_FEEDBACK_SESSION === session) {
        delete env.ECHO_AUTOMATION_FEEDBACK_SESSION;
      }
      try {
        fs.unlinkSync(file);
      } catch {
        // Ignore if never created or already removed.
      }
    },
  };
}

module.exports = { createNativeOverlayHost, resolveNativeOverlayPython };
