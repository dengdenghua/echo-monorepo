import { beforeEach, describe, expect, it } from "vitest";

import {
  archiveMessageBranch,
  clearThreadBranches,
  computeBranchAnchor,
  getSlotBranches,
  selectMessageBranch,
} from "./message-branches";

describe("message-branches store", () => {
  beforeEach(() => {
    clearThreadBranches();
  });

  it("archives prior versions and lets user switch across historical and live branches", () => {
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
  });

  it("deduplicates identical archived snapshots", () => {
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
});
