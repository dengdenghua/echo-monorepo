import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useLocation } from "react-router-dom";
import { renderWithProviders } from "@/test/harness";
import TVPage from "./page";

vi.mock(import("@/core/storage/api"), async (importOriginal) => ({
  ...(await importOriginal()),
  listNASFiles: async () => [],
  listNASSources: async () => [],
  listNASDirectory: async () => [],
  nasResourceId: () => undefined,
  getNASFileContentURL: (id: string) => `/api/storage/v1/files/${id}/content`,
}));
vi.mock("@/appliance/agent-health", () => ({
  useAgentDesktopHealth: () => ({ state: "unavailable" }),
}));
vi.mock("@/appliance/task-space", () => ({
  useEchoTaskProjection: () => ({}),
  startEchoTask: vi.fn(),
}));
vi.mock("@/providers/AuthProvider", () => ({
  useAuth: () => ({ user: { actor_id: "tv-lite-test" } }),
}));
vi.mock("@/core/coder/api", () => ({
  getCoderModelProfile: async () => ({ execution_available: true }),
}));

const originalFetch = globalThis.fetch;

beforeEach(() => {
  localStorage.clear();
  HTMLElement.prototype.scrollTo = vi.fn();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

it("prompts to download desktop-env in tv-lite mode and navigates after install", async () => {
  const fetchMock = vi
    .fn()
    .mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === "/api/appliance/profile") {
        return {
          ok: true,
          json: async () => ({
            profile: "tv-lite",
            defaultShellMode: "tv",
            components: [
              {
                id: "desktop-env",
                name: "办公模式与桌面工作台",
                description: "提供完整桌面窗口与工作台环境。",
                tier: 2,
                estimatedMb: 180,
                status: "not_installed",
                installed: false,
              },
            ],
          }),
        };
      }
      if (
        url === "/api/appliance/components/desktop-env/install" &&
        init?.method === "POST"
      ) {
        return {
          ok: true,
          json: async () => ({
            component: {
              id: "desktop-env",
              name: "办公模式与桌面工作台",
              description: "提供完整桌面窗口与工作台环境。",
              tier: 2,
              estimatedMb: 180,
              status: "installed",
              installed: true,
            },
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
  globalThis.fetch = fetchMock as unknown as typeof fetch;

  function Path() {
    return <output data-testid="path">{useLocation().pathname}</output>;
  }

  renderWithProviders(
    <>
      <TVPage />
      <Path />
    </>,
    { initialRoute: "/tv" },
  );

  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/appliance/profile",
      expect.anything(),
    ),
  );

  fireEvent.click(screen.getByRole("button", { name: "办公模式" }));
  expect(
    await screen.findByRole("dialog", { name: "安装办公模式与桌面工作台" }),
  ).toBeInTheDocument();
  expect(screen.getByTestId("path")).toHaveTextContent("/tv");

  fireEvent.click(screen.getByRole("button", { name: "立即下载并进入" }));
  await waitFor(() =>
    expect(screen.getByTestId("path")).toHaveTextContent("/desktop"),
  );
});
