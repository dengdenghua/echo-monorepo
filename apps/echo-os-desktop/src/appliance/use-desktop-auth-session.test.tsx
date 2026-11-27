import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ApplianceAuthStatusError, fetchApplianceAuthStatus } from "./auth";
import { useDesktopAuthSession } from "./use-desktop-auth-session";

vi.mock("./auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./auth")>();
  return {
    ...actual,
    fetchApplianceAuthStatus: vi.fn(),
  };
});

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
  },
}));

describe("useDesktopAuthSession", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("handles locked -> login success -> signed-out transitions cleanly", async () => {
    const retryAuth = vi.fn().mockResolvedValue(undefined);
    vi.mocked(fetchApplianceAuthStatus)
      .mockResolvedValueOnce({
        authRequired: true,
        authenticated: false,
        role: null,
      })
      .mockResolvedValueOnce({
        authRequired: true,
        authenticated: true,
        role: "operator",
      });

    const { result } = renderHook(() =>
      useDesktopAuthSession({
        authLoading: false,
        authError: null,
        authStatus: { enabled: true },
        isAuthenticated: false,
        retryAuth,
      }),
    );

    await waitFor(() => {
      expect(result.current.applianceAuthed).toBe(false);
    });
    expect(result.current.applianceAuthRequired).toBe(true);

    act(() => {
      result.current.handleLoginSuccess();
    });

    await waitFor(() => {
      expect(result.current.applianceAuthed).toBe(true);
    });
    expect(retryAuth).toHaveBeenCalledTimes(1);
    expect(result.current.applianceRole).toBe("operator");

    act(() => {
      result.current.markSignedOut();
    });
    expect(result.current.applianceAuthed).toBe(false);
    expect(result.current.applianceRole).toBeNull();
  });

  it("allows local operator bypass when /api/appliance/auth/status returns 404", async () => {
    const retryAuth = vi.fn().mockResolvedValue(undefined);
    vi.mocked(fetchApplianceAuthStatus).mockRejectedValueOnce(
      new ApplianceAuthStatusError("Not Found", 404),
    );

    const { result } = renderHook(() =>
      useDesktopAuthSession({
        authLoading: false,
        authError: null,
        authStatus: { enabled: false },
        isAuthenticated: false,
        retryAuth,
      }),
    );

    await waitFor(() => {
      expect(result.current.applianceAuthed).toBe(true);
    });
    expect(result.current.applianceAuthRequired).toBe(false);
    expect(result.current.applianceRole).toBe("operator");
  });
});
