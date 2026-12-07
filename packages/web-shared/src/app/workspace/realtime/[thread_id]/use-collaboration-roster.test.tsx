import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/core/i18n/hooks", () => ({
  useI18n: () => ({ locale: "zh-CN", t: { collab: { defaultTeamName: "协作组" } } }),
}));

import { useCollaborationParticipant } from "./use-collaboration-roster";

function makeSession(
  participants: Array<{
    id: string;
    actor_id?: string | null;
    role: string;
    display_name?: string;
    muted?: boolean;
  }>,
) {
  return {
    data: {
      room_id: "collab-thread-1",
      room_participants: participants,
    },
  } as unknown as Parameters<typeof useCollaborationParticipant>[0]["collabSessionQuery"];
}

describe("useCollaborationParticipant", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("matches local anonymous joiner via stored participant id", () => {
    window.localStorage.setItem("echo:teamParticipantId", "guest-bob-1");
    const { result } = renderHook(() =>
      useCollaborationParticipant({
        boundProjectQuery: { data: undefined } as never,
        threadIdentityQuery: { data: undefined } as never,
        collabSessionQuery: makeSession([
          { id: "owner-local", role: "owner", display_name: "Owner" },
          { id: "guest-bob-1", role: "member", display_name: "Guest Bob" },
        ]),
        initialPrompt: "",
        user: null,
        t: { collab: { defaultTeamName: "协作组" } } as never,
      }),
    );

    expect(result.current.currentRoomParticipant?.id).toBe("guest-bob-1");
    expect(result.current.realtimeParticipantName).toBe("Guest Bob");
    expect(result.current.canWriteConversation).toBe(true);
    expect(result.current.canManageHumanInvites).toBe(false);
  });

  it("blocks writing when participant is muted or viewer", () => {
    window.localStorage.setItem("echo:teamParticipantId", "seat-1");
    const mutedHook = renderHook(() =>
      useCollaborationParticipant({
        boundProjectQuery: { data: undefined } as never,
        threadIdentityQuery: { data: undefined } as never,
        collabSessionQuery: makeSession([
          { id: "seat-1", role: "member", display_name: "Bob", muted: true },
        ]),
        initialPrompt: "",
        user: null,
        t: { collab: { defaultTeamName: "协作组" } } as never,
      }),
    );
    expect(mutedHook.result.current.canWriteConversation).toBe(false);

    const viewerHook = renderHook(() =>
      useCollaborationParticipant({
        boundProjectQuery: { data: undefined } as never,
        threadIdentityQuery: { data: undefined } as never,
        collabSessionQuery: makeSession([
          { id: "seat-1", role: "viewer", display_name: "Carol" },
        ]),
        initialPrompt: "",
        user: null,
        t: { collab: { defaultTeamName: "协作组" } } as never,
      }),
    );
    expect(viewerHook.result.current.canWriteConversation).toBe(false);
  });
});
