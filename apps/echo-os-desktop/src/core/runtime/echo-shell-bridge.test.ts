import { afterEach, describe, expect, it, vi } from "vitest";
import {
  installEchoShellBridge,
  isEchoShellRuntime,
} from "./echo-shell-bridge";

describe("echo-shell-bridge", () => {
  const win = window as unknown as Record<string, unknown>;

  afterEach(() => {
    delete win.echo;
    delete win.echoIPC;
    delete win.__ECHO_DESKTOP__;
    delete win.__ECHO_SHELL__;
  });

  it("no-ops when window.echo already exists (Electron preserved)", async () => {
    const existing = { isElectron: true };
    win.echo = existing;
    win.echoIPC = { invoke: vi.fn(), send: vi.fn(), on: vi.fn() };

    expect(isEchoShellRuntime()).toBe(false);
    expect(await installEchoShellBridge()).toBe(false);
    expect(win.echo).toBe(existing);
  });

  it("no-ops when window.echoIPC is absent (regular browser)", async () => {
    expect(isEchoShellRuntime()).toBe(false);
    expect(await installEchoShellBridge()).toBe(false);
    expect(win.echo).toBeUndefined();
  });

  it("installs window.echo over Mojo window.echoIPC and routes calls & events", async () => {
    const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
    const invoke = vi.fn(async (channel: string, ...args: unknown[]) => {
      if (channel === "backend:getBaseURL") return "http://127.0.0.1:8310";
      if (channel === "app:getPlatform") return "win32";
      if (channel === "app:getVersion") return "0.3.0";
      if (channel === "dialog:open") return { canceled: false, filePaths: args };
      if (channel === "clipboard:getHistory") return [{ id: "clip-1", text: "hello", preview: "hello" }];
      if (channel === "clipboard:setAutoSync") return { autoSync: Boolean(args[0]) };
      if (channel === "desktop:searchFiles") return [{ name: "report.md", path: "C:/Docs/report.md", kind: "file" }];
      if (channel === "desktop:readFilePreview") return { ok: true, kind: "text", name: "report.md", text: "# Report" };
      if (channel === "timeMachine:listSnapshots") return [{ id: "snap-1", folderName: "Documents", fileCount: 3 }];
      if (channel === "kvm:getState") return { serverRunning: true, serverPort: 41234 };
      if (channel === "kvm:pingPeer") return { ok: true, statusCode: 200 };
      if (channel === "echoBrowser:getStatus") return { available: true, running: false, runtime: "echo-shell" };
      if (channel === "echoBrowser:listTabs") return { ok: true, tabs: [{ targetId: "tab-1", title: "Docs", url: "https://example.com" }] };
      if (channel === "echoBrowser:startRecording") return { ok: true, recording: { id: "demo-1", name: "Test" } };
      if (channel === "echoBrowser:stopRecording") return { ok: true, workflow: { id: "demo-1", stepCount: 1, replayPrompt: "run" } };
      if (channel === "system:getCapabilities") return { runtime: "echo-shell", nativeShell: false };
      if (channel === "controls:getState") return { capabilities: { nativeShell: false } };
      return null;
    });
    const send = vi.fn();
    const on = vi.fn((channel: string, fn: (...args: unknown[]) => void) => {
      let set = listeners.get(channel);
      if (!set) {
        set = new Set();
        listeners.set(channel, set);
      }
      set.add(fn);
      return () => set?.delete(fn);
    });

    win.echoIPC = { invoke, send, on };
    expect(isEchoShellRuntime()).toBe(true);
    expect(await installEchoShellBridge()).toBe(true);

    const echo = win.echo as Record<string, any>;
    expect(echo).toBeDefined();
    expect(echo.isEchoShell).toBe(true);
    expect(echo.isElectron).toBe(false);
    expect(echo.backendBaseURL).toBe("http://127.0.0.1:8310");
    expect(win.__ECHO_DESKTOP__).toBe(true);
    expect(win.__ECHO_SHELL__).toBe(true);

    expect(await echo.app.getVersion()).toBe("0.3.0");
    const openRes = await echo.dialog.open({ title: "Pick" });
    expect(openRes.filePaths).toEqual([{ title: "Pick" }]);
    expect(await echo.echoBrowser.getStatus()).toEqual({
      available: true,
      running: false,
      runtime: "echo-shell",
    });
    expect(await echo.system.getCapabilities()).toEqual({
      runtime: "echo-shell",
      nativeShell: false,
    });
    expect(await echo.systemControls.getState()).toEqual({
      capabilities: { nativeShell: false },
    });
    expect(await echo.clipboard.getHistory()).toEqual([
      { id: "clip-1", text: "hello", preview: "hello" },
    ]);
    expect(await echo.clipboard.setAutoSync(true)).toEqual({ autoSync: true });
    expect(await echo.desktop.searchFiles("report")).toEqual([
      { name: "report.md", path: "C:/Docs/report.md", kind: "file" },
    ]);
    expect(await echo.timeMachine.listSnapshots()).toEqual([
      { id: "snap-1", folderName: "Documents", fileCount: 3 },
    ]);
    expect(await echo.kvm.getState()).toEqual({
      serverRunning: true,
      serverPort: 41234,
    });
    expect(await echo.kvm.pingPeer({ host: "127.0.0.1", port: 41234 })).toEqual({
      ok: true,
      statusCode: 200,
    });
    expect(await echo.desktop.readFilePreview("C:/Docs/report.md")).toEqual({
      ok: true,
      kind: "text",
      name: "report.md",
      text: "# Report",
    });
    expect(await echo.echoBrowser.listTabs()).toEqual({
      ok: true,
      tabs: [{ targetId: "tab-1", title: "Docs", url: "https://example.com" }],
    });
    expect((await echo.echoBrowser.startRecording({ name: "Test" })).ok).toBe(true);
    expect((await echo.echoBrowser.stopRecording()).workflow.stepCount).toBe(1);

    const received: unknown[] = [];
    const unsub = echo.on("app:deep-link", (url: unknown) => received.push(url));
    for (const fn of listeners.get("app:deep-link") ?? []) {
      fn({ sender: win.echoIPC }, "echo://open/task/1");
    }
    expect(received).toEqual(["echo://open/task/1"]);
    unsub();
    expect(listeners.get("app:deep-link")?.size).toBe(0);

    let opened = 0;
    const off = echo.on("shell:open-spotlight", () => { opened += 1; });
    for (const fn of listeners.get("shell:open-spotlight") ?? []) {
      fn({ sender: win.echoIPC });
    }
    expect(opened).toBe(1);
    off();
    expect(listeners.get("shell:open-spotlight")?.size).toBe(0);

    expect(() => echo.on("unknown:channel", () => {})).toThrow(
      /unknown event channel/,
    );
  });
});
