import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { untypedApi } from "@/core/api/request";

import {
  archiveMessageBranch,
  clearThreadBranches,
  computeBranchAnchor,
  getSlotBranches,
  hydrateThreadBranchesFromBackend,
  migratePromptBranches,
  resetBranchSyncState,
  selectMessageBranch,
} from "./message-branches";

describe("message-branches store", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    clearThreadBranches();
    resetBranchSyncState();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("archives prior versions and lets user switch across historical and live branches", () => {
    const postSpy = vi.spyOn(untypedApi, "post").mockResolvedValue({});
    const anchor = computeBranchAnchor("ai-2", "Explain Raft consensus");
    expect(anchor).toBeTruthy();

    archiveMessageBranch({
      threadId: "t-1",
      anchor: anchor!,
      content: "First explanation v1",
      prompt: "Explain Raft consensus",
    });
    archiveMessageBranch({
      threadId: "t-1",
      anchor: anchor!,
      content: "Second explanation v2",
      prompt: "Explain Raft consensus",
    });

    const slot = getSlotBranches("t-1", anchor);
    expect(slot.archived).toHaveLength(2);
    expect(slot.selectedIndex).toBeNull(); // latest live selected by default

    selectMessageBranch("t-1", anchor!, 0);
    expect(getSlotBranches("t-1", anchor).selectedIndex).toBe(0);

    // Selecting the live tail resets selectedIndex to null
    selectMessageBranch("t-1", anchor!, 2);
    expect(getSlotBranches("t-1", anchor).selectedIndex).toBeNull();

    vi.advanceTimersByTime(450);
    expect(postSpy).toHaveBeenCalledWith(
      "/api/threads/t-1/state",
      expect.objectContaining({
        body: {
          metadata: {
            message_branches: expect.objectContaining({
              [anchor!]: expect.objectContaining({
                archived: expect.any(Array),
              }),
            }),
          },
        },
      }),
    );
  });

  it("upgrades unambiguous legacy slots and preserves the selected winner", () => {
    const old = computeBranchAnchor(null, "Question")!;
    archiveMessageBranch({ threadId: "t-old", anchor: old, content: "Winner" });
    selectMessageBranch("t-old", old, 0);
    const first = [
      { id: "q1", type: "human" as const, content: "Question" },
      { id: "a1", type: "ai" as const, content: "Original" },
    ];
    migratePromptBranches("t-old", [
      ...first,
      { id: "q2", type: "human", content: "Question" },
      { id: "a2", type: "ai", content: "Another" },
    ]);
    expect(getSlotBranches("t-old", "m:a1").archived).toHaveLength(0);
    expect(getSlotBranches("t-old", "m:a2").archived).toHaveLength(0);
    migratePromptBranches("t-old", first);
    expect(getSlotBranches("t-old", "m:a1").selectedIndex).toBe(0);
    expect(getSlotBranches("t-old", "m:a1").archived[0]?.content).toEqual("Winner");
    expect(getSlotBranches("t-old", old).archived).toHaveLength(0);
  });

  it("deduplicates identical archived snapshots", () => {
    vi.spyOn(untypedApi, "post").mockResolvedValue({});
    const anchor = computeBranchAnchor("ai-1", "Hello");
    archiveMessageBranch({
      threadId: "t-2",
      anchor: anchor!,
      content: "Same answer",
    });
    archiveMessageBranch({
      threadId: "t-2",
      anchor: anchor!,
      content: "Same answer",
    });
    expect(getSlotBranches("t-2", anchor).archived).toHaveLength(1);
  });

  it("hydrates remote message_branches metadata and merges without duplicates", async () => {
    const anchor = computeBranchAnchor("ai-3", "Compare B-tree vs LSM")!;
    archiveMessageBranch({
      threadId: "t-sync",
      anchor,
      content: "Local snapshot",
    });
    vi.spyOn(untypedApi, "get").mockResolvedValue({
      metadata: {
        message_branches: {
          [anchor]: {
            archived: [
              { id: "r1", content: "Remote snapshot", createdAt: 1000 },
              { id: "r2", content: "Local snapshot", createdAt: 2000 },
            ],
            selectedIndex: 0,
          },
        },
      },
    });

    await hydrateThreadBranchesFromBackend("t-sync");
    const slot = getSlotBranches("t-sync", anchor);
    expect(slot.archived.map((v) => v.content)).toEqual([
      "Local snapshot",
      "Remote snapshot",
    ]);
    expect(slot.selectedIndex).toBe(0);
  });
});
