import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const realtimeDir = dirname(fileURLToPath(import.meta.url));
const readSource = (file: string) =>
  readFileSync(join(realtimeDir, file), "utf8");

const pageSource = readSource("page.tsx");
// The header JSX and its member control moved to realtime-chat-header.tsx.
const headerSource = readSource("realtime-chat-header.tsx");
// The page plus the modules it was split into, for contracts that only care
// that the realtime surface as a whole keeps a behaviour.
const surfaceSource = [
  "page.tsx",
  "realtime-chat-header.tsx",
  "realtime-chat-input.tsx",
  "use-collaboration-roster.ts",
  "use-embedded-design-chat.ts",
]
  .map(readSource)
  .join("\n");

function sourceBetween(source: string, start: string, end: string): string {
  const startIndex = source.indexOf(start);
  expect(startIndex).toBeGreaterThanOrEqual(0);
  const endIndex = source.indexOf(end, startIndex + start.length);
  expect(endIndex).toBeGreaterThan(startIndex);
  return source.slice(startIndex, endIndex);
}

describe("realtime compact chat header contract", () => {
  it("uses one responsive shell for every non-Echo conversation", () => {
    expect(pageSource).toMatch(/header=\{\s*<RealtimeChatHeader\b/);
    const header = sourceBetween(headerSource, "return (", "{projectDetachDialog}");

    expect(header).toContain("!isEchoAssistant ? (");
    expect(header).toContain("<RealtimeGroupHeaderLayout");
    expect(header).not.toContain("isGroupConversation ? (");
    // Keep the phone drawer trigger in the leading slot. Absolute positioning
    // lets it overlap the conversation title at narrow widths.
    const leading = sourceBetween(header, "leading={", "title={headerTitle}");
    expect(leading).toContain("!embeddedDesignChat ? (");
    expect(leading).toContain("<ChatHeaderMenuButton");
    expect(leading).toContain("setChatsDrawerOpen(true)");
    expect(leading).toContain("md:hidden");
    expect(leading).not.toContain("absolute");
    expect(pageSource).toMatch(/embeddedDesignChat\s*\? "px-3"/);
    expect(header).toMatch(
      /members=\{\s*embeddedDesignChat \? null : headerMemberSurface\s*\}/,
    );
    expect(header).toContain(
      "workbench={embeddedDesignChat ? null : headerActions}",
    );
    expect(surfaceSource).toContain('getAttribute("data-echo-design-chat")');
    expect(surfaceSource).toContain(
      "!embeddedDesignChat && selectedCollaborators.length > 0",
    );
    expect(surfaceSource).toContain(
      "embeddedDesignChat ? null : automationTarget",
    );
    expect(pageSource).toContain(
      "allToolEvents={embeddedDesignChat ? [] : allToolEvents}",
    );
  });

  it("combines the two member domains without merging their counts", () => {
    const memberSurface = sourceBetween(
      headerSource,
      "const headerMemberSurface",
      "const headerActions",
    );

    expect(memberSurface).toContain("<RealtimeChatHeaderMemberSurface");
    expect(memberSurface).toContain("aiMembers={headerMemberControl}");
    expect(headerSource).toContain("humanInviteAction={headerHumanInvite}");
  });

  it("keeps linked rooms live and counts their actual online participants", () => {
    expect(pageSource).toContain("<CollaborationRealtimeBridge");
    expect(pageSource).toContain("roomId={collabSessionQuery.data?.room_id}");
    expect(headerSource).toContain("countOnlineRoomParticipants(");
  });

  it("uses the persisted header title for overflow sharing", () => {
    const sharing = sourceBetween(
      headerSource,
      "const headerShareTitle",
      "const headerWorkbench",
    );

    expect(sharing).toContain("headerThreadTitle");
    expect(sharing).toContain("title: headerShareTitle");
  });

  it("keeps REC independent and mounts the explicit share affordance", () => {
    const actions = sourceBetween(headerSource, "const headerActions", "return (");

    expect(actions).toContain("recording={headerRecorder}");
    expect(actions).toContain("share={");
    expect(actions).toContain("<ShareMenu");
    expect(actions).toContain("iconOnly");
    expect(actions).not.toContain("RealtimeChatHeaderOverflowMenu");
  });

  it("keeps WorkspaceContextMenu and RightPanelMenu keys distinct and syncs Echo Assistant title", () => {
    expect(headerSource).toContain('key={`workspace-context:${threadId}`}');
    expect(pageSource).toContain('key={`right-panel:${threadId}`}');
    expect(headerSource).toContain(
      'document.title = `${assistantTitle} - ${t.pages.appName}`',
    );
  });
});
