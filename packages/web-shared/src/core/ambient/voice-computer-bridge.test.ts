import { describe, expect, it, vi } from "vitest";

import type { ComputerCopilotStatus } from "@/core/computer/api";

import {
  decideVoiceRoute,
  dispatchVoiceToCopilot,
  executeRealtimeComputerTool,
  isVoiceStopPhrase,
  REALTIME_COMPUTER_TOOLS,
  routeVoiceToComputerCopilot,
  shouldSpeculativelyPrewarm,
  speculativePrewarmSpeech,
} from "./voice-computer-bridge";

function status(activeRun: Partial<NonNullable<ComputerCopilotStatus["active_run"]>> | null) {
  return {
    ok: true,
    active_count: activeRun ? 1 : 0,
    active_run: activeRun
      ? {
          run_id: "run-1",
          goal: "把图表改成柱状图",
          guide_only: false,
          iteration: 3,
          uia_fast_steps: 2,
          vision_steps: 1,
          redacted_regions: 0,
          last_intent: "点击图表类型",
          queued_steering: 0,
          takeover_requested: false,
          ...activeRun,
        }
      : null,
    privacy_mask: { enabled: true, always_sensitive_count: 0, context_sensitive_count: 0 },
    features: {
      uia_fast_path: true,
      privacy_blackout: true,
      human_takeover: true,
      guide_mode: true,
      live_barge_in: true,
    },
  } satisfies ComputerCopilotStatus;
}

describe("voice-computer-bridge", () => {
  it("recognises stop phrases in Chinese and English", () => {
    expect(isVoiceStopPhrase("停下")).toBe(true);
    expect(isVoiceStopPhrase("我自己来。")).toBe(true);
    expect(isVoiceStopPhrase(" Stop! ")).toBe(true);
    expect(isVoiceStopPhrase("停在右边就好")).toBe(false);
  });

  it("decides routes from the known active run", () => {
    const run = { run_id: "r", takeover_requested: false };
    expect(decideVoiceRoute("图例放右边", null)).toBe("chat");
    expect(decideVoiceRoute("图例放右边", run)).toBe("steer");
    expect(decideVoiceRoute("停止", run)).toBe("stop");
    expect(decideVoiceRoute("图例放右边", { ...run, takeover_requested: true })).toBe("chat");
    expect(decideVoiceRoute("   ", run)).toBe("chat");
  });

  it("falls through to chat when no run is active", async () => {
    const steer = vi.fn();
    const result = await routeVoiceToComputerCopilot("打开邮件", {
      fetchStatus: async () => status(null),
      steer,
    });
    expect(result).toEqual({ handled: false, reason: "no_active_run" });
    expect(steer).not.toHaveBeenCalled();
  });

  it("steers the active run with source=voice", async () => {
    const steer = vi.fn().mockResolvedValue({ ok: true, accepted: true, run_id: "run-1", queued: 1 });
    const result = await routeVoiceToComputerCopilot("  保留柱状图，  图例放右边 ", {
      fetchStatus: async () => status({}),
      steer,
    });
    expect(steer).toHaveBeenCalledWith("保留柱状图， 图例放右边", { runId: "run-1", source: "voice" });
    expect(result).toEqual({ handled: true, kind: "steer", runId: "run-1", queued: 1 });
  });

  it("takes over immediately on a stop phrase", async () => {
    const steer = vi.fn();
    const takeover = vi.fn().mockResolvedValue({ ok: true, active: true, run_id: "run-1" });
    const result = await routeVoiceToComputerCopilot("暂停", {
      fetchStatus: async () => status({}),
      steer,
      takeover,
    });
    expect(takeover).toHaveBeenCalledWith("live_stop:voice", "run-1");
    expect(steer).not.toHaveBeenCalled();
    expect(result).toEqual({ handled: true, kind: "stop", runId: "run-1" });
  });

  it("never reports stale or mismatched acknowledgements as voice control", async () => {
    for (const reply of [
      { ok: false, active: false, accepted: false, reason: "stale_run" },
      { ok: true, active: true, accepted: true, run_id: "other" },
      { ok: false, active: true, accepted: true, run_id: "run-1" },
    ]) {
      const deps = {
        fetchStatus: vi.fn().mockResolvedValue({
          ok: true, active_run: { run_id: "run-1", takeover_requested: false },
        }),
        steer: vi.fn().mockResolvedValue(reply),
        takeover: vi.fn().mockResolvedValue(reply),
      };
      expect(await dispatchVoiceToCopilot("停下", "stop", "run-1", deps)).toBe(false);
      expect(await dispatchVoiceToCopilot("向右", "steer", "run-1", deps)).toBe(false);
      expect((await routeVoiceToComputerCopilot("停下", deps)).handled).toBe(false);
      expect((await routeVoiceToComputerCopilot("向右", deps)).handled).toBe(false);
    }
    const takeover = vi.fn();
    expect(await dispatchVoiceToCopilot("停下", "stop", "", { takeover })).toBe(false);
    expect(takeover).not.toHaveBeenCalled();
  });

  it("never throws when the backend is unreachable", async () => {
    const result = await routeVoiceToComputerCopilot("继续", {
      fetchStatus: async () => {
        throw new Error("offline");
      },
    });
    expect(result).toEqual({ handled: false, reason: "status_unavailable" });
    const accepted = await dispatchVoiceToCopilot("继续", "steer", "run-1", {
      steer: vi.fn().mockRejectedValue(new Error("boom")),
    });
    expect(accepted).toBe(false);
  });

  it("reports rejected steering so callers can fall back", async () => {
    const accepted = await dispatchVoiceToCopilot("继续", "steer", "run-1", {
      steer: vi.fn().mockResolvedValue({ ok: false, accepted: false, reason: "no_active_run" }),
    });
    expect(accepted).toBe(false);
  });

  it("exposes status, stop, annotate, and clear_annotations tools to the realtime model", () => {
    expect(REALTIME_COMPUTER_TOOLS.map((t) => t.name)).toEqual([
      "computer_status",
      "computer_stop",
      "computer_annotate",
      "computer_clear_annotations",
    ]);
  });

  it("rejects malformed annotations before reaching the desktop", async () => {
    const annotate = vi.fn();
    for (const raw of [
      '{"kind":"splash","x":2,"y":3}',
      '{"kind":["arrow"],"x":2,"y":3}',
      '{"kind":"pointer","x":1e309,"y":3}',
    ]) {
      const result = await executeRealtimeComputerTool("computer_annotate", raw, { annotate });
      expect(result.ok).toBe(false);
    }
    expect(annotate).not.toHaveBeenCalled();
  });

  it("executes realtime tools including annotations and clear", async () => {
    const running = await executeRealtimeComputerTool("computer_status", "", {
      fetchStatus: async () => status({}),
    });
    expect(running).toMatchObject({ ok: true, running: true, mode: "act", step: 3 });

    const idle = await executeRealtimeComputerTool("computer_status", "{}", {
      fetchStatus: async () => status(null),
    });
    expect(idle).toEqual({ ok: true, running: false });

    const takeover = vi.fn().mockResolvedValue({ ok: true, active: true, run_id: "run-1" });
    const stopped = await executeRealtimeComputerTool("computer_stop", '{"reason":"user_requested"}', {
      takeover,
    });
    expect(takeover).toHaveBeenCalledWith("voice:user_requested");
    expect(stopped).toEqual({ ok: true, stopped: true, run_id: "run-1" });

    const annotate = vi.fn().mockResolvedValue({
      ok: true,
      displayed: true,
      active_count: 1,
      annotation: { id: "ann_1", kind: "arrow", x: 320, y: 180, text: "点这里", ttl_ms: 5000 },
    });
    const annotated = await executeRealtimeComputerTool(
      "computer_annotate",
      '{"kind":"arrow","x":320,"y":180,"text":"点这里"}',
      { annotate },
    );
    expect(annotate).toHaveBeenCalledWith({ kind: "arrow", x: 320, y: 180, text: "点这里" });
    expect(annotated).toEqual({ ok: true, displayed: true, annotation_id: "ann_1", active_count: 1 });

    const clearAnnotations = vi.fn().mockResolvedValue({ ok: true, cleared: 1, active_count: 0 });
    const cleared = await executeRealtimeComputerTool("computer_clear_annotations", "{}", {
      clearAnnotations,
    });
    expect(clearAnnotations).toHaveBeenCalledWith(undefined);
    expect(cleared).toEqual({ ok: true, cleared: 1, active_count: 0 });

    expect(await executeRealtimeComputerTool("rm_rf", "not json")).toEqual({
      ok: false,
      error: "unknown_tool:rm_rf",
    });
  });

  it("speculatively pre-routes substantive interim speech and warms UIA only for GUI tiers", async () => {
    expect(shouldSpeculativelyPrewarm("帮我")).toBe(false);
    expect(shouldSpeculativelyPrewarm("停下")).toBe(false);
    expect(shouldSpeculativelyPrewarm("帮我把桌面的图表改成柱状图")).toBe(true);

    const warmUiaTree = vi.fn().mockResolvedValue({ ok: true, available: true });
    const guiPreview = await speculativePrewarmSpeech("帮我点击设置里的深色模式开关", {
      previewRoute: vi.fn().mockResolvedValue({
        ok: true,
        goal: "帮我点击设置里的深色模式开关",
        tier: "uia_structured",
        tier_rank: 3,
        label: "UIA",
        rationale: "desktop",
        preferred_tools: [],
        fallback_order: [],
        avoid_blind_pixels: true,
        capabilities: [],
      }),
      warmUiaTree,
    });
    expect(guiPreview?.tier).toBe("uia_structured");
    expect(warmUiaTree).toHaveBeenCalledWith(60);

    warmUiaTree.mockClear();
    const cliPreview = await speculativePrewarmSpeech("查询一下今天的天气预报情况", {
      previewRoute: vi.fn().mockResolvedValue({
        ok: true,
        goal: "查询一下今天的天气预报情况",
        tier: "cli_api",
        tier_rank: 1,
        label: "CLI",
        rationale: "api",
        preferred_tools: [],
        fallback_order: [],
        avoid_blind_pixels: true,
        capabilities: [],
      }),
      warmUiaTree,
    });
    expect(cliPreview?.tier).toBe("cli_api");
    expect(warmUiaTree).not.toHaveBeenCalled();
  });
});
