import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const realtimeDir = dirname(fileURLToPath(import.meta.url));
const pageSource = readFileSync(join(realtimeDir, "page.tsx"), "utf8");
const lifecycleSource = readFileSync(
  join(realtimeDir, "use-turn-lifecycle.ts"),
  "utf8",
);
const collaboratorSource = readFileSync(
  join(realtimeDir, "use-collaborator-selection.ts"),
  "utf8",
);
const messageListSource = readFileSync(
  join(realtimeDir, "../../../../components/workspace/messages/message-list.tsx"),
  "utf8",
);

function sourceBetween(source: string, start: string, end: string): string {
  const startIndex = source.indexOf(start);
  expect(startIndex).toBeGreaterThanOrEqual(0);
  const endIndex = source.indexOf(end, startIndex + start.length);
  expect(endIndex).toBeGreaterThan(startIndex);
  return source.slice(startIndex, endIndex);
}

describe("first-turn thread-scoped reads", () => {
  it("keeps reads paused when the echoed first message ends the draft", () => {
    // Golden path 2026-10: the echoed user message ended the draft before
    // onStart, so outputs?area=final|deploy hit a thread the server records
    // only when the first turn settles (two 404s per failed first task).
    const fallback = sourceBetween(
      lifecycleSource,
      "if (isNewThread && persistedMessageCount > 0) {",
      "setIsNewThread(false);",
    );
    expect(fallback).toContain("if (isLoading) {");
    expect(fallback).toContain("localStartedThreadIdRef.current = threadId;");
    expect(fallback).toContain("onLocalThreadStart(threadId);");
  });

  it("releases the reads once that first turn stops loading", () => {
    const release = sourceBetween(
      lifecycleSource,
      "if (isLoading || fallbackStartedThreadIdRef.current === null) return;",
      "}, [isLoading, localStartedThreadIdRef, onLocalThreadStart]);",
    );
    expect(release).toContain("onLocalThreadStart(null);");
    expect(release).toContain("fallbackStartedThreadIdRef.current = null;");
  });

  it("gates outputs, cowork, collab and project lookups on the same flag", () => {
    expect(pageSource).toContain(
      "!chatState.isNewThread && locallyStartedThreadId !== chatState.threadId",
    );
    expect(pageSource).toContain("fetchEnabled={threadQueryable}");
    expect(pageSource).toContain("artifactFetchEnabled={threadQueryable}");
    expect(pageSource).toContain(
      "useCollaborationQueries({ threadId, isNewThread, threadQueryable })",
    );
    expect(collaboratorSource).toContain(
      "useCoworkGroup(threadQueryable ? threadId : null)",
    );
    expect(collaboratorSource).toContain(
      "useCollabSession(threadQueryable ? threadId : null)",
    );
    expect(collaboratorSource).toContain(
      "useBoundProjectState(threadQueryable ? threadId : null)",
    );
  });

  it("never shows the history skeleton on a new chat", () => {
    // Golden path 2026-10: on a cold backend the first resume of a new chat
    // read as loading, so MessageListSkeleton showed through the greeting.
    expect(pageSource).toContain("showResumeSkeleton={!isNewThread}");
    expect(messageListSource).toContain(
      "showResumeSkeleton && thread.isThreadLoading",
    );
  });
});
