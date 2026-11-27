import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import ModelSettingsPage from "../model-settings-page";

vi.mock("@/components/workspace/model-cookbook", () => ({
  ModelCookbook: () => null,
}));

vi.mock("@/providers/AuthProvider", () => ({
  useAuth: () => ({
    user: { user_id: "actor-a", actor_id: "actor-a", username: "Alice" },
  }),
  useOptionalAuth: () => ({
    user: { user_id: "actor-a", actor_id: "actor-a", username: "Alice" },
  }),
}));

function okResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

describe("ModelSettingsPage quick-jump strip", () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    localStorage.clear();
    fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/api/models")) {
          return okResponse({ models: [] });
        }
        return okResponse({ default: "", models: [] });
      });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders compact 5-engine quick strip and Echo Media shortcut without extra tabs or mount fetches", async () => {
    const user = userEvent.setup();

    renderWithProviders(<ModelSettingsPage />, { locale: "zh-CN" });

    const strip = await screen.findByTestId("model-settings-quick-strip");
    expect(screen.getAllByRole("tab")).toHaveLength(2);
    expect(screen.getByRole("tab", { name: "我的模型" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "账号与本地" })).toBeInTheDocument();

    for (const id of ["codebuddy", "antigravity", "dsh", "codex", "opencode"]) {
      expect(within(strip).getByTestId(`quick-engine-${id}`)).toBeInTheDocument();
    }

    const initialUrls = fetchSpy.mock.calls.map(([url]) => String(url));
    expect(initialUrls.some((url) => /\/coder\//.test(url))).toBe(false);

    const closed = vi.fn();
    window.addEventListener("echo:close-settings", closed);
    try {
      await user.click(within(strip).getByTestId("quick-open-echo-media"));
      expect(closed).toHaveBeenCalledTimes(1);
      expect(window.location.hash).toBe(
        "#/workspace/agents?tab=plugins&plugin=echo_media",
      );
    } finally {
      window.removeEventListener("echo:close-settings", closed);
    }

    await user.click(within(strip).getByTestId("quick-engine-dsh"));
    expect(screen.getByRole("tab", { name: "账号与本地" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });
});
