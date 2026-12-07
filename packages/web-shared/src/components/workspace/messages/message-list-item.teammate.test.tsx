import { screen } from "@testing-library/react";
import type { Message } from "@/core/api/types";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

vi.mock("@/providers/AuthProvider", () => ({
  useAuth: () => ({
    authStatus: { enabled: true },
    user: { actor_id: "local:alice", user_id: "local:alice" },
  }),
  useOptionalAuth: () => ({
    authStatus: { enabled: true },
    user: { actor_id: "local:alice", user_id: "local:alice" },
  }),
}));

vi.mock("@/core/threads/hooks", () => ({
  useForkThread: () => ({ mutate: vi.fn(), isPending: false }),
}));

import { MessageListItem } from "./message-list-item";

describe("MessageListItem multi-human teammate display", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("left-aligns teammate messages with sender display name and hides edit action", () => {
    const teammateMessage = {
      id: "msg-bob-1",
      type: "human",
      content: "大家好，我是 Bob",
      additional_kwargs: {
        sender_actor_id: "local:bob",
        sender_display_name: "Bob",
        sender_participant_id: "actor-local:bob",
      },
    } as Message;

    const { container } = renderWithProviders(
      <MessageListItem message={teammateMessage} threadId="thread-collab" />,
      { locale: "zh-CN" },
    );

    expect(
      container.querySelector('[data-teammate-message="true"]'),
    ).toBeInTheDocument();
    expect(screen.getByText("Bob")).toBeInTheDocument();
    expect(screen.getByText("大家好，我是 Bob")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /编辑/ })).toBeNull();
  });

  it("keeps current user's messages right-aligned with edit action available", () => {
    const ownMessage = {
      id: "msg-alice-1",
      type: "human",
      content: "你好，我是 Alice",
      additional_kwargs: {
        sender_actor_id: "local:alice",
        sender_display_name: "Alice",
        sender_participant_id: "owner-local:alice",
      },
    } as Message;

    const { container } = renderWithProviders(
      <MessageListItem message={ownMessage} threadId="thread-collab" />,
      { locale: "zh-CN" },
    );

    expect(container.querySelector('[data-teammate-message="true"]')).toBeNull();
    expect(screen.getByText("你好，我是 Alice")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /编辑/ })).toBeInTheDocument();
  });
});
