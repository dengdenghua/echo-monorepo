import { mkdtempSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import backendProcess from "./backend-process.cjs";
const {
  terminateBackendChild,
  writeBackendPidFile,
  removeBackendPidFile,
  reapStaleBackendPid,
} = backendProcess;

describe("backend process ownership", () => {
  it.skipIf(process.platform !== "win32")(
    "Windows shutdown also terminates the owned server descendant",
    async () => {
      const script = `const {spawn}=require('node:child_process');
    const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{windowsHide:true,stdio:'ignore'});
    process.stdout.write(child.pid+'\\n');setInterval(()=>{},1000);`;
      const child = spawn(process.execPath, ["-e", script], {
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
      });
      const descendant = await new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("child did not start")),
          5000,
        );
        child.stdout.once("data", (data) => {
          clearTimeout(timer);
          resolve(Number(data.toString().trim()));
        });
        child.once("error", reject);
      });
      const alive = (pid) => {
        try {
          process.kill(pid, 0);
          return true;
        } catch {
          return false;
        }
      };
      try {
        expect(alive(descendant)).toBe(true);
        terminateBackendChild(child);
        for (let attempt = 0; attempt < 40 && alive(descendant); attempt++)
          await new Promise((resolve) => setTimeout(resolve, 50));
        expect(
          alive(descendant),
          "server descendant survived desktop shutdown",
        ).toBe(false);
      } finally {
        if (alive(descendant)) process.kill(descendant);
        if (alive(child.pid)) child.kill();
      }
    },
  );

  it("writes, reaps stale backend PID files, and cleans up", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "echo-pid-"));
    const pidFile = path.join(dir, "backend.pid.json");
    const stale = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"], {
      windowsHide: true,
      stdio: "ignore",
    });
    const alive = (pid) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    try {
      writeBackendPidFile(pidFile, { pid: stale.pid, port: 18310 });
      expect(existsSync(pidFile)).toBe(true);
      const reaped = reapStaleBackendPid(pidFile, {
        isExpectedProcess: (pid) => pid === stale.pid,
      });
      expect(reaped).toBe(true);
      expect(existsSync(pidFile)).toBe(false);
      for (let attempt = 0; attempt < 40 && alive(stale.pid); attempt++)
        await new Promise((resolve) => setTimeout(resolve, 50));
      expect(alive(stale.pid)).toBe(false);

      writeBackendPidFile(pidFile, { pid: process.pid, port: 18310 });
      removeBackendPidFile(pidFile, process.pid + 9999);
      expect(existsSync(pidFile)).toBe(true);
      removeBackendPidFile(pidFile, process.pid);
      expect(existsSync(pidFile)).toBe(false);
    } finally {
      if (alive(stale.pid)) stale.kill();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
