import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_MODEL_ROUTE_EVENT } from "@/core/realtime/default-model-route";
import { WebCompanionPet } from "./web-companion-pet";

describe("WebCompanionPet", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    Reflect.deleteProperty(window, "__ECHO_DESKTOP__");
    Reflect.deleteProperty(window, "echo");
  });

  afterEach(() => {
    vi.restoreAllMocks();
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
});
