import { describe, expect, it } from "vitest";
import { executionRoster } from "./execution-roster";
import type { LiveToolEvent } from "../live-tool-timeline";

const leader = { agent_id: "eve", name: "eve", display_name: "Eve", role: "tl" as const };
const event = (
  agentId: string,
  lifecycle: "spawned" | "finished" = "spawned",
  status: LiveToolEvent["status"] = lifecycle === "spawned" ? "running" : "done",
) => ({ agentId, lifecycle, status, startedAt: 1, iteration: 0 } as LiveToolEvent);

describe("execution roster", () => {
  it("shows spawned members before their first tool output and preserves the saved roster", () => {
    const saved = [leader];
    const result = executionRoster(saved, [event("aoi")], []);
    expect(result.members.map(m => m.display_name)).toEqual(["Eve", "Zero"]);
    expect(result.members[1]?.avatar_url).toBe("/api/agents/zero/avatar");
    expect(result.focusIds.get("zero")).toBe("aoi");
    expect(result.statusById.get("zero")).toBe("running");
    expect(saved).toEqual([leader]);
  });
  it("deduplicates legacy/current identities and settles status cleanly across lifecycle events", () => {
    const stillRunning = executionRoster(
      [leader],
      [
        event("aoi", "spawned", "running"),
        { agentId: "zero", subAgentRole: "reviewer", status: "done", startedAt: 2, iteration: 1 } as LiveToolEvent,
      ],
      [],
    );
    expect(stillRunning.statusById.get("zero")).toBe("running");

    const settledDone = executionRoster([leader], [event("aoi"), event("zero", "finished", "done")], []);
    expect(settledDone.members).toHaveLength(2);
    expect(settledDone.statusById.get("zero")).toBe("done");

    const settledError = executionRoster([leader], [event("aoi"), event("zero", "finished", "error")], []);
    expect(settledError.statusById.get("zero")).toBe("error");

    const respawnedAndDone = executionRoster(
      [leader],
      [
        event("aoi", "spawned", "running"),
        event("zero", "finished", "done"),
        event("zero", "spawned", "running"),
        event("zero", "finished", "done"),
      ],
      [],
    );
    expect(respawnedAndDone.statusById.get("zero")).toBe("done");
  });
  it("does not count ordinary main-agent tools as summoned members", () => {
    expect(executionRoster([leader], [{ agentId: "eve" } as LiveToolEvent], []).members).toEqual([leader]);
  });
});
