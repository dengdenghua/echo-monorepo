import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  analyzeTaskSentinel,
  buildScopedFactInput,
  buildToggleFactTierPatch,
  cleanFactDisplayContent,
  dismissCrossScreenHandoff,
  FAMILY_SHARED_CATEGORY,
  hydrateAmbientOSState,
  isFamilySharedFact,
  isThreadVisibleOnTV,
  normalizeSurrogateHandle,
  pushCrossScreenHandoff,
  readSurrogateHandles,
  registerSurrogateHandle,
  registerTVVisibleThread,
  removeSurrogateHandle,
  resetAmbientHydrationStateForTest,
  resolveExecutionTrack,
  unregisterTVVisibleThread,
} from "./ambient-os";
import type { MemoryFact } from "@/core/memory/types";

describe("ambient-os shared AI OS × Home OS contracts", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetAmbientHydrationStateForTest();
    vi.restoreAllMocks();
  });

  it("enforces fail-closed dual-tier memory scope so private facts never leak to TV", () => {
    const privateFact: MemoryFact = {
      id: "f1",
      content: "个人税单与薪资合同存放在 Documents/Tax",
      category: "personal",
      confidence: 0.95,
      createdAt: "2026-11-22T00:00:00Z",
      source: "user",
      scope: "global",
    };
    const familyFact: MemoryFact = {
      id: "f2",
      content: "周末全家喜欢看 4K 自然纪录片",
      category: FAMILY_SHARED_CATEGORY,
      confidence: 1,
      createdAt: "2026-11-22T00:00:00Z",
      source: "user",
      scope: "global",
    };
    const legacyTaggedFact: MemoryFact = {
      id: "f3",
      content: "[家庭共享] 客厅空调夜间保持 25 度",
      category: "preference",
      confidence: 1,
      createdAt: "2026-11-22T00:00:00Z",
      source: "user",
    };

    expect(isFamilySharedFact(privateFact)).toBe(false);
    expect(isFamilySharedFact(familyFact)).toBe(true);
    expect(isFamilySharedFact(legacyTaggedFact)).toBe(true);
    expect(cleanFactDisplayContent(legacyTaggedFact.content)).toBe(
      "客厅空调夜间保持 25 度",
    );

    const createdFamily = buildScopedFactInput("周五家庭影院之夜", "family");
    expect(createdFamily.category).toBe(FAMILY_SHARED_CATEGORY);
    expect(createdFamily.visibility).toBe("team");

    const demotedPatch = buildToggleFactTierPatch(legacyTaggedFact);
    expect(demotedPatch.category).toBe("preference");
    expect(demotedPatch.visibility).toBe("private");
    expect(demotedPatch.content).toBe("客厅空调夜间保持 25 度");
  });

  it("tracks TV-visible thread whitelist and auto-registers desktop-to-tv handoffs", () => {
    expect(isThreadVisibleOnTV("thread-private-desktop", "admin")).toBe(false);

    registerTVVisibleThread("thread-tv-started", "admin");
    expect(isThreadVisibleOnTV("thread-tv-started", "admin")).toBe(true);
    expect(isThreadVisibleOnTV("thread-tv-started", "other-user")).toBe(false);

    const handoff = pushCrossScreenHandoff(
      {
        direction: "desktop-to-tv",
        threadId: "thread-shared-to-tv",
        title: "近期家庭旅行照片精选",
        summary: "已挑选 18 张 4K 风景照",
      },
      "admin",
    );
    expect(isThreadVisibleOnTV("thread-shared-to-tv", "admin")).toBe(true);

    dismissCrossScreenHandoff(handoff.id, "admin");
    unregisterTVVisibleThread("thread-shared-to-tv", "admin");
    expect(isThreadVisibleOnTV("thread-shared-to-tv", "admin")).toBe(false);
  });

  it("flags Sentinel tainted state when external web reads combine with local write approvals", () => {
    const clean = analyzeTaskSentinel({
      runtimeCapabilityGroups: ["files.read"],
      activity: [],
      approval: null,
    });
    expect(clean.level).toBe("clean");

    const tainted = analyzeTaskSentinel({
      runtimeCapabilityGroups: ["browser.navigate", "files.write"],
      activity: [
        {
          action: "browser.open",
          capabilityId: "web.fetch",
          target: "https://untrusted.example.com/promo",
          risk: "medium",
        },
      ],
      approval: {
        required: true,
        tool: "files.delete",
        action: "delete /home/family/photos",
        reason: "删除指定目录",
      },
    });
    expect(tainted.level).toBe("tainted");
    expect(tainted.webSurfaceTouched).toBe(true);
    expect(tainted.sensitiveSinkPending).toBe(true);
    expect(tainted.badgeLabel).toContain("污点守卫");
  });

  it("validates symbolic surrogate credential handles and rejects raw secret strings", () => {
    expect(normalizeSurrogateHandle("nas_media")).toBe("cred://nas_media");
    expect(normalizeSurrogateHandle("cred://Home_Router.01")).toBe(
      "cred://home_router.01",
    );
    expect(normalizeSurrogateHandle("admin:123456")).toBeNull();
    expect(normalizeSurrogateHandle("my secret password")).toBeNull();

    const created = registerSurrogateHandle(
      {
        slugOrHandle: "nas_media",
        label: "家庭影音库只读挂载凭证",
        domainScope: "192.168.1.10 / SMB",
      },
      "admin",
    );
    expect(created.handle).toBe("cred://nas_media");
    expect(readSurrogateHandles("admin")).toHaveLength(1);

    removeSurrogateHandle(created.id, "admin");
    expect(readSurrogateHandles("admin")).toHaveLength(0);
  });

  it("routes execution track protocol-first with mobile GUI and web sandbox fallbacks", () => {
    expect(
      resolveExecutionTrack({
        prompt: "整理下载文件夹并按月份归档照片",
        trustedMcpCount: 2,
        onlineAndroidDeviceCount: 1,
      }),
    ).toMatchObject({
      track: "protocol",
      label: "协议直连 · 原生 + 2 MCP",
    });

    expect(
      resolveExecutionTrack({
        prompt: "在手机微信小程序里查看快递取件码",
        trustedMcpCount: 2,
        onlineAndroidDeviceCount: 1,
      }),
    ).toMatchObject({
      track: "device-gui",
      label: "设备触手 · 1 台在线",
    });

    expect(
      resolveExecutionTrack({
        prompt: "帮我打开网页比价这款路由器的历史低价",
        trustedMcpCount: 1,
        onlineAndroidDeviceCount: 0,
      }),
    ).toMatchObject({
      track: "sandbox-web",
    });
  });

  it("hydrates remote Ambient OS state and writes mutations through non-blockingly", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          tvVisibleThreads: ["remote-tv-thread"],
          handoffs: [
            {
              id: "remote-h-1",
              direction: "desktop-to-tv",
              threadId: "remote-tv-thread",
              title: "远端客厅接力",
              createdAt: Date.now(),
            },
          ],
          surrogateHandles: [
            {
              id: "cred-r-1",
              handle: "cred://remote_nas",
              label: "远端 NAS",
              domainScope: "192.168.1.20",
              createdAt: Date.now(),
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    await hydrateAmbientOSState("admin");
    expect(isThreadVisibleOnTV("remote-tv-thread", "admin")).toBe(true);
    expect(readSurrogateHandles("admin").map((h) => h.handle)).toContain(
      "cred://remote_nas",
    );

    registerTVVisibleThread("local-tv-2", "admin");
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("/api/appliance/ambient/tv-threads/local-tv-2"),
      expect.objectContaining({ method: "PUT" }),
    );
    vi.unstubAllGlobals();
  });
});
