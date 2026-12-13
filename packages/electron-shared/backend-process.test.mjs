import { mkdtempSync, existsSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { spawn } from "node:child_process";
import backendProcess from "./backend-process.cjs";
const {
  loginManagedDesktopOwner,
  startManagedBackend,
  shutdownManagedBackend,
  probeBackendHealth,
  terminateBackendChild,
  writeBackendPidFile,
  removeBackendPidFile,
  reapStaleBackendPid,
} = backendProcess;

async function loopbackServer(body) {
  const server = createServer((_request, response) => response.end(JSON.stringify(body)));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  return {
    port,
    baseURL: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    }),
  };
}

describe("managed backend readiness", () => {
  const health = { status: "ok", runtime: { name: "echo-ai-runtime" } };

  it("leaves a compatible running gateway under its original owner's control", async () => {
    const { baseURL, close } = await loopbackServer(health);
    try {
      expect(await startManagedBackend({ command: "must-not-launch", baseURL })).toBeNull();
      expect((await probeBackendHealth(baseURL)).healthy).toBe(true);
    } finally {
      await close();
    }
  });

  it("does not launch over an unrelated HTTP server", async () => {
    const { baseURL, close } = await loopbackServer({ status: "ok" });
    try {
      await expect(startManagedBackend({ command: "must-not-launch", baseURL }))
        .rejects.toThrow(/incompatible/);
      expect((await probeBackendHealth(baseURL)).running).toBe(true);
    } finally {
      await close();
    }
  });

  it("reports spawn and premature exit failures before the readiness deadline", async () => {
    const { baseURL, close } = await loopbackServer(health);
    await close();
    await expect(startManagedBackend({ command: "missing-echo-launch-test", baseURL }))
      .rejects.toMatchObject({ code: "ENOENT" });
    await expect(startManagedBackend({ command: process.execPath, args: ["-e", "process.exit(37)"], baseURL }))
      .rejects.toThrow(/before readiness \(37\)/);
  });

  it("terminates its own unready child on timeout", async () => {
    const { baseURL, close } = await loopbackServer(health);
    await close();
    const dir = mkdtempSync(path.join(tmpdir(), "echo-start-"));
    const pidFile = path.join(dir, "child");
    try {
      const code = "require('node:fs').writeFileSync(process.argv[1], String(process.pid));setInterval(()=>{},1000)";
      await expect(startManagedBackend({
        command: process.execPath, args: ["-e", code, pidFile], baseURL, timeoutMs: 1400,
      })).rejects.toThrow(/did not become healthy/);
      const pid = Number(readFileSync(pidFile, "utf8"));
      await expect.poll(() => {
        try { process.kill(pid, 0); return true; } catch { return false; }
      }).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("returns the managed child only after /api/health identifies Echo", async () => {
    const { port, baseURL, close } = await loopbackServer(health);
    await close();
    const script = `require('node:http').createServer((req, res) => {
      res.end(req.url === "/api/health" ? JSON.stringify(${JSON.stringify(health)}) : "{}");
    }).listen(${port}, "127.0.0.1");
    if (process.env.ECHO_MANAGED_BACKEND_STDIN === "1")
      process.stdin.resume().once("end", () => process.exit(0));`;
    const child = await startManagedBackend({
      command: process.execPath, args: ["-e", script], baseURL, timeoutMs: 3500,
    });
    try {
      expect(child.pid).toBeGreaterThan(0);
      expect((await probeBackendHealth(baseURL)).healthy).toBe(true);
    } finally {
      await shutdownManagedBackend(child, 1500);
      expect(child.exitCode).toBe(0);
    }
  });
});

describe("desktop owner session", () => {
  const notOwned = { ok: false, reason: "backend-not-owned" };
  const health = { status: "ok", runtime: { name: "echo-ai-runtime" } };
  afterEach(() => vi.unstubAllEnvs());

  async function startOwnerFixture(external = "") {
    vi.stubEnv("ECHO_DESKTOP", "1");
    vi.stubEnv("ECHO_BACKEND_URL", external);
    vi.stubEnv("ECHO_DEPLOYMENT_MODE", "local");
    vi.stubEnv("ECHO_DESKTOP_OWNER_TOKEN", "inherited-value");
    const { port, baseURL, close } = await loopbackServer(health);
    await close();
    const script = `
      const proof = process.env.ECHO_DESKTOP_OWNER_TOKEN;
      if (process.env.ECHO_BACKEND_URL ? proof : !proof || proof.length < 32) process.exit(12);
      let count = 0;
      require("node:http").createServer(async (req, res) => {
        if (req.url === "/api/health") return res.end(JSON.stringify(${JSON.stringify(health)}));
        if (req.url !== "/api/auth/local/login" || req.method !== "POST") {
          res.statusCode = 403;
          return res.end();
        }
        let data = "";
        for await (const chunk of req) data += chunk;
        const { username, password } = JSON.parse(data);
        if (!proof || password !== proof || username !== "owner") {
          res.statusCode = 401;
          return res.end();
        }
        count++;
        if (count === 2) {
          res.writeHead(307, { Location: "/redirect-target" });
          return res.end();
        }
        const user = { actor_id: "local:owner", username, display_name: null, provider: "local", extra: "discard" };
        res.end(JSON.stringify({ access_token: count === 3 ? proof : "test-session", expires_in: 60, user }));
      }).listen(${port}, "127.0.0.1");
      process.stdin.resume().once("end", () => process.exit(0));`;
    const child = await startManagedBackend({
      command: process.execPath, args: ["-e", script], baseURL, timeoutMs: 5000,
    });
    return { child, baseURL };
  }

  it("binds the proof to one live child and returns only the local session", async () => {
    const { child, baseURL } = await startOwnerFixture();
    try {
      expect(process.env.ECHO_DESKTOP_OWNER_TOKEN).toBe("inherited-value");
      expect(await loginManagedDesktopOwner(child, baseURL + "/other")).toEqual(notOwned);
      expect(await loginManagedDesktopOwner(child, "https://example.invalid")).toEqual(notOwned);
      expect(await loginManagedDesktopOwner({ pid: child.pid }, baseURL)).toEqual(notOwned);
      const reused = await startManagedBackend({ command: "must-not-launch", baseURL });
      expect(await loginManagedDesktopOwner(reused, baseURL)).toEqual(notOwned);
      expect(await loginManagedDesktopOwner(child, baseURL)).toEqual({
        ok: true, access_token: "test-session", expires_in: 60,
        user: { actor_id: "local:owner", username: "owner", display_name: null, provider: "local" },
      });
      expect(await loginManagedDesktopOwner(child, baseURL)).toEqual({
        ok: false, reason: "rejected", status: 307,
      });
      expect(await loginManagedDesktopOwner(child, baseURL)).toEqual({
        ok: false, reason: "rejected", status: 200,
      });
    } finally {
      await shutdownManagedBackend(child, 1500);
    }
    expect(await loginManagedDesktopOwner(child, baseURL)).toEqual(notOwned);
  });

  it("never issues or forwards a proof in external backend mode", async () => {
    const { child, baseURL } = await startOwnerFixture("https://example.invalid");
    try {
      expect(await loginManagedDesktopOwner(child, baseURL)).toEqual(notOwned);
    } finally {
      await shutdownManagedBackend(child, 1500);
    }
  });
});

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
