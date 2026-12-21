import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { renderWithProviders } from "@/test/harness";

import { RsiEvolutionPanel, type RsiSnapshot } from "./rsi-evolution-panel";

const apiMocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}));

vi.mock("@/core/api/request", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/core/api/request")>();
  return {
    ...actual,
    untypedApi: {
      ...actual.untypedApi,
      get: (...args: unknown[]) => apiMocks.get(...args),
      post: (...args: unknown[]) => apiMocks.post(...args),
    },
  };
});

const SAMPLE_SNAPSHOT: RsiSnapshot = {
  schema: "echo.rsi_snapshot.v1",
  hard_gate: {
    schema: "echo.rsi_hard_gate.v1",
    passed: true,
    composite_score: 1,
    grade: "S+",
    reason: "ok",
    memory_passed: 8,
    memory_total: 8,
    memory_pass_rate: 1,
    swe_has_run: false,
    swe_passed: 0,
    swe_total: 0,
    swe_pass_rate: null,
  },
  dual_helix: { paired_count: 1, echo_wins: 0, codex_wins: 1, ties: 0 },
  counts: { total: 0, proposed: 0, applied: 0, rolled_back: 0, samples: 2 },
  proposals: [],
  harness_squared: {
    schema: "echo.harness_squared.improvement.v1",
    version: 3,
    total_cycles: 2,
    adopted_count: 4,
    rejected_count: 1,
    component_stats: {
      guardrails: { proposed: 2, adopted: 2, promoted: 1, rolled_back: 0 },
      memory: { proposed: 2, adopted: 2, promoted: 1, rolled_back: 0 },
    },
    meta_lessons: ["Always verify exit code on Windows PowerShell."],
  },
};

describe("RsiEvolutionPanel Harness² card", () => {
  beforeEach(() => {
    apiMocks.get.mockReset();
    apiMocks.post.mockReset();
    apiMocks.get.mockResolvedValue(SAMPLE_SNAPSHOT);
  });

  it("renders 8 Harness² component badges, meta-lessons, and submits Shadow/LLM run options", async () => {
    apiMocks.post.mockResolvedValue({
      ok: true,
      mode: "parallel",
      probe_mode: "shadow_snapshot",
      proposer_mode: "llm",
      reference_trace: { error_count: 2, verification_passed: false },
      final_trace: { error_count: 0, verification_passed: true },
      composed_patches: [
        {
          component: "guardrails",
          kind: "invariant",
          scope: "guardrails.coding",
          rationale: "Check exit code",
        },
      ],
      registered_candidate_ids: ["cand_1"],
      duration_ms: 14.2,
      improvement_harness: SAMPLE_SNAPSHOT.harness_squared,
    });

    renderWithProviders(<RsiEvolutionPanel />, { locale: "zh-CN" });

    await waitFor(() =>
      expect(screen.getByTestId("harness2-control-card")).toBeInTheDocument(),
    );
    expect(await screen.findByText("v3")).toBeInTheDocument();
    expect(screen.getByText(/Guardrails: 2\/1/)).toBeInTheDocument();
    expect(screen.getByText(/Always verify exit code/)).toBeInTheDocument();

    fireEvent.change(screen.getByTestId("input-harness2-goal"), {
      target: { value: "Verify PowerShell path quoting" },
    });
    fireEvent.change(screen.getByTestId("select-harness2-domain"), {
      target: { value: "coding" },
    });
    fireEvent.click(screen.getByTestId("toggle-harness2-shadow"));
    fireEvent.click(screen.getByTestId("toggle-harness2-llm"));
    fireEvent.click(screen.getByTestId("btn-harness2-parallel"));

    await waitFor(() => expect(apiMocks.post).toHaveBeenCalledOnce());
    expect(apiMocks.post).toHaveBeenCalledWith(
      "/api/observability/rsi/harness2/run",
      expect.objectContaining({
        body: {
          goal: "Verify PowerShell path quoting",
          task_domain: "coding",
          mode: "parallel",
          k: 2,
          dry_run: false,
          use_shadow: true,
          use_llm_proposer: true,
        },
      }),
    );

    await waitFor(() =>
      expect(screen.getByTestId("harness2-last-run")).toBeInTheDocument(),
    );
    expect(screen.getByTestId("harness2-last-run")).toHaveTextContent("2 → 0");
    expect(screen.getByTestId("harness2-last-run")).toHaveTextContent("已验证通过");
  });
});
