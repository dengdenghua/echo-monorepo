import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  dismissProactiveSignal,
  isProactiveSignalDismissed,
  selectTopProactiveWhisper,
  type ProactiveWhisper,
} from "./proactive-ambient-engine";
import { ProactiveAmbientWhisper } from "./proactive-ambient-whisper";
import type { StorageUsage } from "./files";

const NOW = Date.parse("2026-11-26T10:00:00Z");

function storageSample(usedPercent: number, freeBytes: number): StorageUsage {
  const totalBytes = 100_000;
  return {
    schema: "echo.storage.usage.v1",
    readOnly: true,
    generatedAt: NOW,
    disk: {
      totalBytes,
      usedBytes: totalBytes - freeBytes,
      freeBytes,
      usedPercent,
      reserveBytes: 0,
      availableForUploadsBytes: freeBytes,
    },
    trash: { bytes: 0, files: 0 },
    library: {
      logicalBytes: 0,
      files: 0,
      directories: 0,
      scannedEntries: 0,
      maxEntries: 0,
      truncated: false,
      skippedLinks: 0,
    },
    categories: [],
    topFolders: [],
    quotas: [],
    uploads: { reservedBytes: 0, active: 0 },
  };
}

describe("proactive-ambient-engine", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("prioritizes high-signal events (handoff > health > recovery > storage > ambient > browser)", () => {
    const top = selectTopProactiveWhisper(
      {
        incomingTvHandoffs: [
          {
            id: "tv-1",
            direction: "tv-to-desktop",
            title: "续看纪录片笔记",
            summary: "TV 端已暂停在 24:10",
            prompt: "接着整理 TV 端纪录片时间点笔记",
            createdAt: NOW,
          },
        ],
        serviceHealth: {
          checkedAt: "2026-11-26T09:59:00Z",
          state: "warning",
          alerts: { total: 1, critical: 0, warning: 1, codes: ["DISK_TEMP"] },
          recoverySummary: {
            active: 0,
            lastStatus: null,
            lastReason: null,
            lastOutcome: null,
            lastUpdatedAt: null,
          },
        },
        failedCount: 2,
        trashCount: 8,
        pendingAmbientSuggestions: [
          {
            id: "amb-1",
            project: ".",
            title: "整理早报",
            description: "生成今日要点",
            prompt: "生成今日要点",
            confidence: 0.9,
            category: "next_step",
            status: "pending",
            created_at: "2026-11-26T09:00:00Z",
          },
        ],
      },
      "alice",
      NOW,
    );

    expect(top?.id).toBe("tv-handoff:tv-1");
    expect(top?.category).toBe("handoff");

    // Snoozing top signal for alice falls through cleanly to service health, while bob still sees handoff.
    dismissProactiveSignal("alice", top!.id, NOW);
    expect(isProactiveSignalDismissed("alice", top!.id, NOW)).toBe(true);
    expect(isProactiveSignalDismissed("bob", top!.id, NOW)).toBe(false);

    const secondForAlice = selectTopProactiveWhisper(
      {
        incomingTvHandoffs: [
          {
            id: "tv-1",
            direction: "tv-to-desktop",
            title: "续看纪录片笔记",
            summary: "TV 端已暂停在 24:10",
            prompt: "接着整理 TV 端纪录片时间点笔记",
            createdAt: NOW,
          },
        ],
        serviceHealth: {
          checkedAt: "2026-11-26T09:59:00Z",
          state: "warning",
          alerts: { total: 1, critical: 0, warning: 1, codes: ["DISK_TEMP"] },
          recoverySummary: {
            active: 0,
            lastStatus: null,
            lastReason: null,
            lastOutcome: null,
            lastUpdatedAt: null,
          },
        },
        failedCount: 2,
      },
      "alice",
      NOW + 60_000,
    );
    expect(secondForAlice?.category).toBe("health");

    // After 12h + 1ms, the snooze expires cleanly.
    const afterExpiry = selectTopProactiveWhisper(
      {
        incomingTvHandoffs: [
          {
            id: "tv-1",
            direction: "tv-to-desktop",
            title: "续看纪录片笔记",
            createdAt: NOW,
          },
        ],
      },
      "alice",
      NOW + 12 * 60 * 60 * 1000 + 1,
    );
    expect(afterExpiry?.category).toBe("handoff");
  });

  it.each([
    [99.5, 500, "磁盘已用 99.5%，剩余 500 B"],
    [100, 1, "磁盘即将用满，剩余 1 B"],
    [100, 0, "磁盘已用 100%，剩余 0 B"],
  ] as const)(
    "reports remaining space for %s%% used with %s bytes free",
    (pct, free, title) => {
      const result = selectTopProactiveWhisper(
        { storageUsage: storageSample(pct, free) },
        "alice",
        NOW,
      );
      expect(result?.title).toBe(title);
      expect(result?.preparedPrompt).toContain(title);
      expect(result?.id).toBe("storage:100:0");
    },
  );

  it("ignores low-signal storage and stale browser activity (>15 min)", () => {
    const result = selectTopProactiveWhisper(
      {
        storageUsage: storageSample(79.9, 20_100),
        trashCount: 1,
        relayHumanActivity: [
          {
            kind: "navigation",
            at: NOW - 20 * 60 * 1000,
            url: "https://example.com/old",
            title: "Old Page",
          },
        ],
      },
      "alice",
      NOW,
    );
    expect(result).toBeNull();
  });

  it("surfaces fresh Chrome relay web activity within 15 minutes", () => {
    const result = selectTopProactiveWhisper(
      {
        relayHumanActivity: [
          {
            kind: "click",
            at: NOW - 2 * 60 * 1000,
            tabId: 42,
            url: "https://news.ycombinator.com",
            title: "Hacker News",
          },
        ],
      },
      "alice",
      NOW,
    );
    expect(result?.category).toBe("browser");
    expect(result?.title).toContain("Hacker News");
  });
});

describe("ProactiveAmbientWhisper", () => {
  const sampleWhisper: ProactiveWhisper = {
    id: "storage:84:12",
    category: "storage",
    priority: 70,
    eyebrow: "主动感知 · 存储健康",
    title: "磁盘已用 84% · 废纸篓共 12 项",
    detail: "先按安全策略体检并列清单供你勾选清理，绝不盲删",
    preparedPrompt: "请审计当前存储状况",
    actionLabel: "生成清理清单",
  };

  it("renders null when whisper is absent", () => {
    const { container } = render(
      <ProactiveAmbientWhisper
        whisper={null}
        onExecute={vi.fn()}
        onEdit={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("wires execute, edit, refresh, and dismiss actions", () => {
    const onExecute = vi.fn();
    const onEdit = vi.fn();
    const onDismiss = vi.fn();
    const onRefreshInsights = vi.fn();

    render(
      <ProactiveAmbientWhisper
        whisper={sampleWhisper}
        onExecute={onExecute}
        onEdit={onEdit}
        onDismiss={onDismiss}
        onRefreshInsights={onRefreshInsights}
      />,
    );

    expect(screen.getByTestId("proactive-ambient-whisper")).toBeTruthy();
    fireEvent.click(screen.getByTestId("proactive-whisper-execute"));
    expect(onExecute).toHaveBeenCalledWith(sampleWhisper);

    fireEvent.click(screen.getByTestId("proactive-whisper-edit"));
    expect(onEdit).toHaveBeenCalledWith(sampleWhisper);

    fireEvent.click(screen.getByRole("button", { name: "刷新主动洞察" }));
    expect(onRefreshInsights).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("proactive-whisper-dismiss"));
    expect(onDismiss).toHaveBeenCalledWith(sampleWhisper);
  });
});
