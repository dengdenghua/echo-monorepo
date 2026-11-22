import { afterEach, describe, expect, it, vi } from "vitest";

import {
  CONTINUITY_SCHEMA,
  decideContinuityApproval,
  fetchContinuitySnapshot,
  requestContinuityHandoff,
} from "./api";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("core/continuity/api", () => {
  it("fetches continuity snapshot with optional device_id filter", async () => {
    const payload = {
      schema: CONTINUITY_SCHEMA,
      pending_approvals: [
        {
          item_id: "approval:apr_1",
          kind: "approval_request",
          run_id: "run-1",
          title: "Approve deploy",
          phase: "awaiting_approval",
          summary: "Grant storage access",
          status: "pending",
          source_device: "desktop",
          target_devices: ["pixel-9"],
          risk_level: "high",
          approval_id: "apr_1",
          decided_by: "",
          decision_reason: "",
          route: "",
          stalled_seconds: 0,
          created_at: 1,
          updated_at: 2,
        },
      ],
      active_tasks: [],
      stall_alerts: [],
      handoffs: [],
      events: [],
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const snap = await fetchContinuitySnapshot("pixel-9");
    expect(snap.schema).toBe(CONTINUITY_SCHEMA);
    expect(snap.pending_approvals).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      "/api/continuity/snapshot?device_id=pixel-9",
    );
  });

  it("posts encoded approval decisions and handoffs", async () => {
    const item = {
      schema: CONTINUITY_SCHEMA,
      item_id: "approval:apr/1",
      kind: "approval_request",
      run_id: "run-1",
      title: "Confirm",
      phase: "approved",
      summary: "",
      status: "approved",
      source_device: "desktop",
      target_devices: [],
      risk_level: "high",
      approval_id: "apr/1",
      decided_by: "operator",
      decision_reason: "OK",
      route: "",
      stalled_seconds: 0,
      created_at: 1,
      updated_at: 2,
    };
    const fetchMock = vi.fn().mockImplementation(
      async () =>
        new Response(JSON.stringify({ schema: CONTINUITY_SCHEMA, item }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const decisionRes = await decideContinuityApproval("apr/1", {
      approved: true,
      reason: "OK",
    });
    expect(decisionRes.item.status).toBe("approved");
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain(
      "/api/continuity/approvals/apr%2F1/decision",
    );

    await requestContinuityHandoff({
      run_id: "run-1",
      title: "Continue on Phone",
      target_device: "pixel-9",
    });
    expect(String(fetchMock.mock.calls[1]?.[0])).toContain(
      "/api/continuity/handoff",
    );
  });
});
