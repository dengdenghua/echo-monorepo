import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useNavigate } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_MODEL_ROUTE_EVENT } from "@/core/realtime/default-model-route";
import {
  COMPANION_PORTAL_CHANNEL,
  COMPANION_PORTAL_HOST_CLOSED_EVENT,
  PORTAL_FRAME_ATTR,
  PORTAL_LABEL_ATTR,
  PORTAL_TARGET_ATTR,
  isTrustedPortalOrigin,
} from "./companion-portal";
import {
  resetWebCompanionPositions,
  setWebCompanionVisible,
} from "./companion-preferences";
import { clearCompanionFiles } from "./companion-file-queue";
import { WebCompanionPet } from "./web-companion-pet";

function RouteSwitcher() {
  const navigate = useNavigate();
  return (
    <button type="button" data-testid="switch-to-desktop" onClick={() => navigate("/desktop")}>
      Go Desktop
    </button>
  );
}

describe("WebCompanionPet", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    clearCompanionFiles();
    Reflect.deleteProperty(window, "__ECHO_DESKTOP__");
    Reflect.deleteProperty(window, "echo");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 404 })));
  });

  afterEach(() => {
    clearCompanionFiles();
    delete document.documentElement.dataset.tvOverlayOpen;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(window, "__ECHO_DESKTOP__");
    Reflect.deleteProperty(window, "echo");
  });

  it("stays hidden inside the Electron desktop shell", () => {
    (window as unknown as { __ECHO_DESKTOP__?: boolean }).__ECHO_DESKTOP__ = true;
    render(
      <MemoryRouter initialEntries={["/desktop"]}>
        <WebCompanionPet brand="Echo OS" forceVisible />
      </MemoryRouter>,
    );
    expect(screen.queryByTestId("web-companion-pet")).toBeNull();
  });

  it("renders synced role, engine, and continuity approvals in web browser mode", async () => {
    sessionStorage.setItem("echo_user", JSON.stringify({ actor_id: "user-1" }));
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/continuity/snapshot")) {
        return new Response(
          JSON.stringify({
            pending_approvals: [{ approval_id: "a-1", title: "手机端授权确认", route: "/workspace/devices" }],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/sync/bootstrap")) {
        return new Response(
          JSON.stringify({
            engines: {
              engines: [
                { id: "dsh", display_name: "DeepSeek DSH", available: true },
                { id: "gemini", display_name: "Google Gemini", available: true },
              ],
            },
            roles: {
              roles: [{ id: "coder", display_name: "研发工程师", default_engine: "dsh" }],
            },
          }),
          { status: 200 },
        );
      }
      if (url.includes("/api/task-runs")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                task_run: {
                  task_id: "t-1",
                  thread_id: "th-1",
                  status: "running",
                  title: "重构桌宠同步",
                  agent_name: "研发工程师",
                  execution_engine: "dsh",
                  updated_at: new Date().toISOString(),
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 404 });
    });

    const routeEvents: string[] = [];
    const listener = (e: Event) => {
      routeEvents.push(String((e as CustomEvent<{ principal?: string }>).detail?.principal || ""));
    };
    window.addEventListener(DEFAULT_MODEL_ROUTE_EVENT, listener);

    render(
      <MemoryRouter initialEntries={["/desktop"]}>
        <WebCompanionPet brand="Echo OS" forceVisible />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("web-companion-pet")).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByTestId("web-companion-status").textContent).toBe("正在处理");
      expect(screen.getByTestId("web-companion-meta").textContent).toBe("研发工程师 · DSH");
    });

    fireEvent.contextMenu(screen.getByTestId("web-companion-pet"));
    expect(screen.getByTestId("web-companion-menu")).toBeInTheDocument();
    expect(screen.getByText("处理跨设备待确认 (1)")).toBeInTheDocument();

    fireEvent.click(screen.getByText("Google Gemini"));
    expect(localStorage.getItem("echo:execution-engine-last:user-1")).toBe("gemini");
    expect(routeEvents).toContain("user-1");

    fireEvent.contextMenu(screen.getByTestId("web-companion-pet"));
    fireEvent.click(screen.getByText("收起玩伴"));
    expect(screen.queryByTestId("web-companion-pet")).toBeNull();
    expect(screen.getByTestId("web-companion-wake")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("web-companion-wake"));
    expect(screen.getByTestId("web-companion-pet")).toBeInTheDocument();

    window.removeEventListener(DEFAULT_MODEL_ROUTE_EVENT, listener);
  });

  it("stays silent inside embedded preview iframe until portal:enter arrives and exits cleanly on portal:recall", async () => {
    const parentPostSpy = vi.spyOn(window, "postMessage");

    render(
      <MemoryRouter initialEntries={["/desktop?tv_preview=1"]}>
        <WebCompanionPet brand="Echo OS" forceVisible />
      </MemoryRouter>,
    );

    // Embedded preview must never spawn a duplicate clone by default
    expect(screen.queryByTestId("web-companion-pet")).toBeNull();

    // Parent triggers portal entry into embedded iframe
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: window.location.origin,
          data: {
            channel: COMPANION_PORTAL_CHANNEL,
            type: "portal:enter",
            targetId: "tv-work-preview",
            transferId: "tx-1",
            entryPoint: { nx: 0.75, ny: 0.6 },
          },
        }),
      );
    });

    const pet = await screen.findByTestId("web-companion-pet");
    expect(pet).toHaveAttribute("data-embedded", "true");
    expect(pet).toHaveAttribute("data-portal-state", "portal-in");
    expect(parentPostSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: COMPANION_PORTAL_CHANNEL,
        type: "portal:entered",
        targetId: "tv-work-preview",
        transferId: "tx-1",
      }),
      expect.any(String),
    );

    // Parent triggers recall back out of iframe
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: window.location.origin,
          data: {
            channel: COMPANION_PORTAL_CHANNEL,
            type: "portal:recall",
            targetId: "tv-work-preview",
            transferId: "tx-2",
          },
        }),
      );
    });

    await waitFor(
      () => {
        expect(screen.queryByTestId("web-companion-pet")).toBeNull();
      },
      { timeout: 1500 },
    );
    expect(parentPostSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: COMPANION_PORTAL_CHANNEL,
        type: "portal:exited",
        targetId: "tv-work-preview",
        transferId: "tx-2",
      }),
      expect.any(String),
    );
  });

  it("transfers single presence into a portal target via menu and recalls on orb click or host close", async () => {
    const childPostSpy = vi.fn();

    render(
      <MemoryRouter initialEntries={["/tv"]}>
        <div
          data-testid="mock-preview-target"
          {...{
            [PORTAL_TARGET_ATTR]: "tv-work-preview",
            [PORTAL_LABEL_ATTR]: "工作模式",
          }}
        >
          <iframe
            title="preview"
            data-testid="mock-preview-frame"
            {...{ [PORTAL_FRAME_ATTR]: "tv-work-preview" }}
          />
        </div>
        <WebCompanionPet brand="Echo OS" forceVisible />
      </MemoryRouter>,
    );

    const targetEl = screen.getByTestId("mock-preview-target");
    targetEl.getBoundingClientRect = () =>
      ({ left: 200, top: 100, right: 900, bottom: 500, width: 700, height: 400 }) as DOMRect;
    const frameEl = screen.getByTestId("mock-preview-frame") as HTMLIFrameElement;
    Object.defineProperty(frameEl, "contentWindow", {
      value: { postMessage: childPostSpy },
      configurable: true,
    });

    const outerPet = screen.getByTestId("web-companion-pet");
    fireEvent.contextMenu(outerPet);
    const enterBtn = await screen.findByText("穿越进「工作模式」");
    fireEvent.click(enterBtn);

    // Outer pet hides and is replaced strictly by the recall orb after portal-out
    const orb = await screen.findByTestId("web-companion-portal-orb", {}, { timeout: 1500 });
    expect(orb).toHaveAttribute("data-portal-target", "tv-work-preview");
    expect(screen.queryByTestId("web-companion-pet")).toBeNull();
    expect(childPostSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: COMPANION_PORTAL_CHANNEL,
        type: "portal:enter",
        targetId: "tv-work-preview",
      }),
      expect.any(String),
    );

    // Clicking recall orb sends portal:recall and brings outer pet back
    fireEvent.click(orb);
    expect(childPostSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: COMPANION_PORTAL_CHANNEL,
        type: "portal:recall",
        targetId: "tv-work-preview",
      }),
      expect.any(String),
    );

    await waitFor(
      () => {
        expect(screen.getByTestId("web-companion-pet")).toBeInTheDocument();
        expect(screen.queryByTestId("web-companion-portal-orb")).toBeNull();
      },
      { timeout: 1500 },
    );

    // Enter again and simulate closing the preview host window directly
    fireEvent.contextMenu(screen.getByTestId("web-companion-pet"));
    fireEvent.click(await screen.findByText("穿越进「工作模式」"));
    await screen.findByTestId("web-companion-portal-orb", {}, { timeout: 1500 });

    await act(async () => {
      window.dispatchEvent(
        new CustomEvent(COMPANION_PORTAL_HOST_CLOSED_EVENT, {
          detail: { targetId: "tv-work-preview" },
        }),
      );
    });

    await waitFor(
      () => {
        expect(screen.getByTestId("web-companion-pet")).toBeInTheDocument();
      },
      { timeout: 1500 },
    );
  });

  it("keeps outer TV pet above the bottom dock and animates portal transition when switching to /desktop", async () => {
    render(
      <MemoryRouter initialEntries={["/tv"]}>
        <Routes>
          <Route
            path="/tv"
            element={
              <>
                <div className="tv-launcher" data-testid="tv-launcher-mock" />
                <RouteSwitcher />
              </>
            }
          />
          <Route path="/desktop" element={<div>Desktop</div>} />
        </Routes>
        <WebCompanionPet brand="Echo OS" forceVisible />
      </MemoryRouter>,
    );

    const pet = screen.getByTestId("web-companion-pet");
    // Under default jsdom 768px height with 220px TV dock clearance, top <= 768 - 152 - 220 = 396
    const topPx = Number.parseInt(pet.style.top, 10);
    expect(topPx).toBeLessThanOrEqual(420);

    fireEvent.click(screen.getByTestId("switch-to-desktop"));

    await waitFor(
      () => {
        expect(screen.getByTestId("web-companion-pet")).toHaveAttribute("data-portal-state", "portal-in");
      },
      { timeout: 1500 },
    );
  });

  it("re-clamps TV pet above the launcher when scrolling down reveals lower rows", async () => {
    let launcherTop = 640;
    const launcher = document.createElement("div");
    launcher.className = "tv-launcher";
    launcher.getBoundingClientRect = () =>
      ({ left: 40, top: launcherTop, right: 1240, bottom: launcherTop + 110, width: 1200, height: 110 }) as DOMRect;
    document.body.appendChild(launcher);

    try {
      render(
        <MemoryRouter initialEntries={["/tv"]}>
          <WebCompanionPet brand="Echo OS" forceVisible />
        </MemoryRouter>,
      );

      const pet = screen.getByTestId("web-companion-pet");
      expect(Number.parseInt(pet.style.top, 10)).toBeLessThanOrEqual(420);

      launcherTop = 410;
      await act(async () => {
        window.dispatchEvent(new Event("scroll"));
      });

      await waitFor(
        () => {
          expect(Number.parseInt(screen.getByTestId("web-companion-pet").style.top, 10)).toBeLessThanOrEqual(238);
        },
        { timeout: 1500 },
      );
    } finally {
      launcher.remove();
    }
  });

  it("lights up target portal rim when dragging nearby and enters portal on drop", async () => {
    const childPostSpy = vi.fn();

    render(
      <MemoryRouter initialEntries={["/tv"]}>
        <div
          data-testid="drop-preview-target"
          {...{
            [PORTAL_TARGET_ATTR]: "tv-work-preview",
            [PORTAL_LABEL_ATTR]: "工作模式",
          }}
        >
          <iframe
            title="preview"
            data-testid="drop-preview-frame"
            {...{ [PORTAL_FRAME_ATTR]: "tv-work-preview" }}
          />
        </div>
        <WebCompanionPet brand="Echo OS" forceVisible />
      </MemoryRouter>,
    );

    const targetEl = screen.getByTestId("drop-preview-target");
    targetEl.getBoundingClientRect = () =>
      ({ left: 100, top: 80, right: 600, bottom: 380, width: 500, height: 300 }) as DOMRect;
    const frameEl = screen.getByTestId("drop-preview-frame") as HTMLIFrameElement;
    Object.defineProperty(frameEl, "contentWindow", {
      value: { postMessage: childPostSpy },
      configurable: true,
    });

    const trigger = screen.getByTestId("web-companion-trigger");
    fireEvent.pointerDown(trigger, { button: 0, clientX: 800, clientY: 360 });
    fireEvent.pointerMove(trigger, { clientX: 350, clientY: 230 });

    expect(targetEl).toHaveAttribute("data-companion-portal-hover", "true");
    expect(screen.getByTestId("web-companion-portal-hint").textContent).toBe("松手穿入工作模式");

    fireEvent.pointerUp(trigger, { clientX: 350, clientY: 230 });

    expect(targetEl).not.toHaveAttribute("data-companion-portal-hover");
    const orb = await screen.findByTestId("web-companion-portal-orb", {}, { timeout: 1500 });
    expect(orb).toHaveAttribute("data-portal-target", "tv-work-preview");
    expect(childPostSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        channel: COMPANION_PORTAL_CHANNEL,
        type: "portal:enter",
        targetId: "tv-work-preview",
        entryPoint: { nx: 0.5, ny: 0.5 },
      }),
      expect.any(String),
    );
  });

  it("enforces strict portal origin matching when running on a real origin", () => {
    expect(isTrustedPortalOrigin("http://localhost:13000", "http://localhost:13000")).toBe(true);
    expect(isTrustedPortalOrigin("null", "http://localhost:13000")).toBe(false);
    expect(isTrustedPortalOrigin("", "http://localhost:13000")).toBe(false);
    expect(isTrustedPortalOrigin("https://evil.example", "http://localhost:13000")).toBe(false);
    expect(isTrustedPortalOrigin("https://evil.example", "null")).toBe(false);
    expect(isTrustedPortalOrigin("null", "null")).toBe(true);
    expect(isTrustedPortalOrigin("", "")).toBe(true);
  });

  it("reacts to visibility toggles and position resets emitted from Settings", async () => {
    render(
      <MemoryRouter initialEntries={["/desktop"]}>
        <WebCompanionPet brand="Echo OS" forceVisible />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("web-companion-pet")).toBeInTheDocument();

    await act(async () => {
      setWebCompanionVisible(false);
    });
    expect(screen.queryByTestId("web-companion-pet")).toBeNull();
    expect(screen.getByTestId("web-companion-wake")).toBeInTheDocument();

    await act(async () => {
      setWebCompanionVisible(true);
      resetWebCompanionPositions();
    });
    expect(screen.getByTestId("web-companion-pet")).toBeInTheDocument();
  });

  it("hides the companion on /tv when an overlay is open and restores it when closed", async () => {
    render(
      <MemoryRouter initialEntries={["/tv"]}>
        <WebCompanionPet brand="Echo OS" forceVisible />
      </MemoryRouter>,
    );

    expect(screen.getByTestId("web-companion-pet")).toBeInTheDocument();

    await act(async () => {
      document.documentElement.dataset.tvOverlayOpen = "1";
      window.dispatchEvent(new CustomEvent("echo:tv-overlay-change"));
    });
    expect(screen.queryByTestId("web-companion-pet")).toBeNull();

    await act(async () => {
      document.documentElement.dataset.tvOverlayOpen = "0";
      window.dispatchEvent(new CustomEvent("echo:tv-overlay-change"));
    });
    expect(screen.getByTestId("web-companion-pet")).toBeInTheDocument();
  });

  it("shows tactile file drop hint on drag and forwards dropped files via echo:companion-file-drop", () => {
    const dispatched: File[] = [];
    const listener = (event: Event) => {
      const files = (event as CustomEvent<{ files?: File[] }>).detail?.files ?? [];
      dispatched.push(...files);
    };
    window.addEventListener("echo:companion-file-drop", listener);

    try {
      render(
        <MemoryRouter initialEntries={["/desktop"]}>
          <WebCompanionPet brand="Echo OS" forceVisible />
        </MemoryRouter>,
      );

      const pet = screen.getByTestId("web-companion-pet");
      const noteFile = new File(["hello"], "meeting-notes.md", {
        type: "text/markdown",
      });

      fireEvent.dragEnter(pet, { dataTransfer: { files: [noteFile] } });
      expect(
        screen.getByTestId("web-companion-file-drop-hint"),
      ).toHaveTextContent("松手喂给回芽处理");
      expect(pet).toHaveAttribute("data-file-drop", "true");

      fireEvent.drop(pet, { dataTransfer: { files: [noteFile] } });
      expect(
        screen.queryByTestId("web-companion-file-drop-hint"),
      ).not.toBeInTheDocument();
      expect(dispatched).toEqual([noteFile]);
    } finally {
      window.removeEventListener("echo:companion-file-drop", listener);
    }
  });

  it("queues unclaimed cross-route dropped files and navigates back to /desktop on click", () => {
    render(
      <MemoryRouter initialEntries={["/tv"]}>
        <Routes>
          <Route path="/tv" element={<div data-testid="tv-marker">TV</div>} />
          <Route
            path="/desktop"
            element={<div data-testid="desktop-marker">Desktop</div>}
          />
        </Routes>
        <WebCompanionPet brand="Echo OS" forceVisible />
      </MemoryRouter>,
    );

    const pet = screen.getByTestId("web-companion-pet");
    const pdfFile = new File(["pdf"], "living-room-manual.pdf", {
      type: "application/pdf",
    });

    fireEvent.drop(pet, { dataTransfer: { files: [pdfFile] } });
    const handoffCard = screen.getByTestId("web-companion-handoff-card");
    expect(handoffCard).toHaveTextContent("已暂存 1 个文件");

    fireEvent.click(
      screen.getByRole("button", { name: "带回意图桌面" }),
    );
    expect(screen.getByTestId("desktop-marker")).toBeInTheDocument();
  });

  it("renders a 1-click action micro-card when a task needs attention", async () => {
    sessionStorage.setItem("echo_user", JSON.stringify({ actor_id: "user-1" }));
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("/api/task-runs")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                task_run: {
                  task_id: "t-wait",
                  thread_id: "th-wait",
                  status: "waiting_approval",
                  title: "发送周报邮件",
                  updated_at: new Date().toISOString(),
                },
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 200 });
    });

    render(
      <MemoryRouter initialEntries={["/desktop"]}>
        <Routes>
          <Route path="/desktop" element={<div />} />
          <Route
            path="/workspace/realtime/:threadId"
            element={<div data-testid="thread-marker">Opened</div>}
          />
        </Routes>
        <WebCompanionPet brand="Echo OS" forceVisible />
      </MemoryRouter>,
    );

    const actionCard = await screen.findByTestId("web-companion-action-card");
    expect(actionCard).toHaveTextContent("立即处理");
    fireEvent.click(actionCard);
    expect(screen.getByTestId("thread-marker")).toBeInTheDocument();
  });

  it("renders interactive organ pills and forwards dropped URLs/text via echo:companion-text-drop", () => {
    const droppedTexts: string[] = [];
    const quickActions: string[] = [];
    const onTextDrop = (event: Event) => {
      const detail = (event as CustomEvent<{ text?: string; claimed?: boolean }>).detail;
      if (detail?.text) {
        detail.claimed = true;
        droppedTexts.push(detail.text);
      }
    };
    const onQuickAction = (event: Event) => {
      const detail = (event as CustomEvent<{ action?: string }>).detail;
      if (detail?.action) quickActions.push(detail.action);
    };
    window.addEventListener("echo:companion-text-drop", onTextDrop);
    window.addEventListener("echo:companion-quick-action", onQuickAction);

    try {
      render(
        <MemoryRouter initialEntries={["/desktop"]}>
          <WebCompanionPet brand="Echo OS" forceVisible />
        </MemoryRouter>,
      );

      const organBar = screen.getByTestId("web-companion-organ-bar");
      expect(organBar).toHaveTextContent("任务");
      expect(organBar).toHaveTextContent("中转站");
      expect(organBar).toHaveTextContent("意图");

      fireEvent.click(screen.getByRole("button", { name: "任务" }));
      expect(quickActions).toEqual(["open-task-space"]);

      const pet = screen.getByTestId("web-companion-pet");
      fireEvent.drop(pet, {
        dataTransfer: {
          files: [],
          types: ["text/plain"],
          getData: (type: string) => (type === "text/plain" ? "总结这份需求文档" : ""),
        },
      });
      expect(droppedTexts).toEqual(["总结这份需求文档"]);
    } finally {
      window.removeEventListener("echo:companion-text-drop", onTextDrop);
      window.removeEventListener("echo:companion-quick-action", onQuickAction);
    }
  });
});
