import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useTeamThreadUpdateRefresh } from "./use-team-thread-refresh";

describe("useTeamThreadUpdateRefresh", () => {
  it("resumes when a peer message thread update arrives for the active thread", () => {
    const resume = vi.fn().mockResolvedValue(undefined);
    renderHook(() => useTeamThreadUpdateRefresh("thread-1", "completed", resume));

    act(() => {
      window.dispatchEvent(
        new CustomEvent("echo:team-thread-update", {
          detail: { threadId: "thread-1", reason: "message" },
        }),
      );
    });
    expect(resume).toHaveBeenCalledTimes(1);

    // Annotation/reaction/pin events and turns actively streaming skip resume.
    act(() => {
      window.dispatchEvent(
        new CustomEvent("echo:team-thread-update", {
          detail: { threadId: "thread-1", reason: "reaction" },
        }),
      );
      window.dispatchEvent(
        new CustomEvent("echo:team-thread-update", {
          detail: { threadId: "other-thread", reason: "message" },
        }),
      );
    });
    expect(resume).toHaveBeenCalledTimes(1);
  });

  it("does not resume while local turn is inProgress", () => {
    const resume = vi.fn().mockResolvedValue(undefined);
    renderHook(() =>
      useTeamThreadUpdateRefresh("thread-1", "inProgress", resume),
    );

    act(() => {
      window.dispatchEvent(
        new CustomEvent("echo:team-thread-update", {
          detail: { threadId: "thread-1", reason: "message" },
        }),
      );
    });
    expect(resume).not.toHaveBeenCalled();
  });
});
