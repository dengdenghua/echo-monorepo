"use strict";

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

// A frozen Python executable owns a bootloader and a server child on Windows.
// Terminating only the bootloader leaves the server holding its port and its
// previous desktop session credentials across the next application launch.
function terminateBackendChild(child) {
  if (process.platform === "win32" && Number.isInteger(child.pid)) {
    const taskkill = path.join(
      process.env.SystemRoot || "C:\\Windows",
      "System32",
      "taskkill.exe",
    );
    const result = spawnSync(
      taskkill,
      ["/PID", String(child.pid), "/T", "/F"],
      {
        windowsHide: true,
        stdio: "ignore",
        timeout: 5000,
      },
    );
    if (!result.error && result.status === 0) return;
  }
  if (typeof child.kill === "function") child.kill();
}

function defaultMatchesBackendPid(pid, expectedImageName) {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  if (!expectedImageName) return false;
  if (process.platform === "win32") {
    const tasklist = path.join(
      process.env.SystemRoot || "C:\\Windows",
      "System32",
      "tasklist.exe",
    );
    const res = spawnSync(tasklist, ["/FI", `PID eq ${pid}`, "/FO", "CSV", "/NH"], {
      windowsHide: true,
      encoding: "utf8",
      timeout: 3000,
    });
    if (res.error || res.status !== 0) return false;
    return String(res.stdout || "")
      .toLowerCase()
      .includes(String(expectedImageName).toLowerCase());
  }
  const ps = spawnSync("ps", ["-p", String(pid), "-o", "comm="], {
    encoding: "utf8",
    timeout: 3000,
  });
  if (ps.error || ps.status !== 0) return false;
  return String(ps.stdout || "")
    .toLowerCase()
    .includes(path.basename(expectedImageName).toLowerCase());
}

function writeBackendPidFile(pidFilePath, { pid, port }) {
  if (!pidFilePath || !Number.isInteger(pid) || pid <= 0) return;
  try {
    fs.mkdirSync(path.dirname(pidFilePath), { recursive: true });
    fs.writeFileSync(
      pidFilePath,
      JSON.stringify({ pid, port: String(port || "") }),
      "utf8",
    );
  } catch {
    /* non-fatal telemetry write */
  }
}

function removeBackendPidFile(pidFilePath, expectedPid = null) {
  if (!pidFilePath) return;
  try {
    if (expectedPid != null) {
      const raw = JSON.parse(fs.readFileSync(pidFilePath, "utf8"));
      if (raw?.pid !== expectedPid) return;
    }
    fs.unlinkSync(pidFilePath);
  } catch {
    /* missing or already cleaned */
  }
}

function reapStaleBackendPid(
  pidFilePath,
  { expectedImageName = "echo-backend", isExpectedProcess } = {},
) {
  if (!pidFilePath) return false;
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(pidFilePath, "utf8"));
  } catch {
    return false;
  }
  const pid = Number(parsed?.pid);
  const matcher = isExpectedProcess || defaultMatchesBackendPid;
  let reaped = false;
  if (Number.isInteger(pid) && pid > 0 && pid !== process.pid && matcher(pid, expectedImageName)) {
    terminateBackendChild({
      pid,
      kill: (sig) => {
        try {
          process.kill(pid, sig || "SIGTERM");
        } catch {
          /* already exited */
        }
      },
    });
    reaped = true;
  }
  removeBackendPidFile(pidFilePath);
  return reaped;
}

module.exports = {
  terminateBackendChild,
  writeBackendPidFile,
  removeBackendPidFile,
  reapStaleBackendPid,
};
