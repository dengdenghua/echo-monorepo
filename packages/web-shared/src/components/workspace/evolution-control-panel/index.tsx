/**
 * Evolution control panel — companion to EvolutionDashboard.
 *
 * The dashboard shows "what the agent learned". This panel surfaces
 * the seven new backend control surfaces added in the recent evolution
 * overhaul:
 *
 *  1. Budget + circuit breakers   (GET /api/evolution/budget/snapshot)
 *  2. Skill proposals from intel  (GET /api/intel-evolution/skills/proposals)
 *  3. Model proposals             (GET /api/intel-evolution/models/proposals)
 *  4. MCP proposals               (GET /api/intel-evolution/mcp/proposals)
 *  5. Curriculum goals            (GET /api/evolution/curriculum/goals)
 *  6. Framework benchmarks        (GET /api/intel-evolution/frameworks/benchmarks)
 *  7. Protocol drift + repair     (GET /api/intel-evolution/protocols/drift,
 *                                  GET /api/intel-evolution/protocols/repair/proposals)
 *  plus the A/B dispatch snapshot (GET /api/evolution/dispatch/snapshot)
 *
 * All UI is intentionally functional rather than polished — the
 * existing EvolutionDashboard is the primary narrative surface; this
 * panel is the operator console.
 */

import { CheckCircle2Icon } from "lucide-react";
import { useState } from "react";

import { untypedApi } from "@/core/api/request";
import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";

import { BudgetSection } from "./budget-section";
import {
  CurriculumSection,
  FrameworkBenchmarksSection,
} from "./curriculum-benchmark-sections";
import { DispatchSection } from "./dispatch-section";
import {
  McpProposalsSection,
  ModelProposalsSection,
  SkillProposalsSection,
} from "./proposal-sections";
import { ProtocolDriftSection } from "./protocol-drift-section";
import type { EvolutionApi } from "./types";

// ---------------------------------------------------------------------------
// API helpers
// ---------------------------------------------------------------------------

async function apiGet<T>(path: string): Promise<T> {
  return untypedApi.get<T>(path, {
    reason: "evolution control panel operator endpoint",
    errorMessage: (failure) => `GET ${path} → ${failure.status}`,
  });
}

async function apiPost<T>(path: string, body?: unknown): Promise<T> {
  return untypedApi.post<T>(path, {
    reason: "evolution control panel operator endpoint",
    body,
    errorMessage: (failure) => `POST ${path} → ${failure.status}`,
  });
}

const evolutionApi: EvolutionApi = { get: apiGet, post: apiPost };

// ---------------------------------------------------------------------------
// Public component
// ---------------------------------------------------------------------------

type SectionKey =
  | "budget"
  | "skill_proposals"
  | "models"
  | "mcp"
  | "curriculum"
  | "frameworks"
  | "drift"
  | "dispatch";

const SECTION_ORDER: SectionKey[] = [
  "budget",
  "skill_proposals",
  "models",
  "mcp",
  "curriculum",
  "frameworks",
  "drift",
  "dispatch",
];

export function EvolutionControlPanel() {
  const { t } = useI18n();
  const [active, setActive] = useState<SectionKey>("budget");

  const sectionLabels: Record<SectionKey, string> = {
    budget: t.evolutionControl.sections.budget,
    skill_proposals: t.evolutionControl.sections.skillProposals,
    models: t.evolutionControl.sections.models,
    mcp: t.evolutionControl.sections.mcp,
    curriculum: t.evolutionControl.sections.curriculum,
    frameworks: t.evolutionControl.sections.frameworks,
    drift: t.evolutionControl.sections.drift,
    dispatch: t.evolutionControl.sections.dispatch,
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-muted/25 px-3 py-2 text-xs">
        <div className="flex items-center gap-1.5 font-semibold tracking-wide text-muted-foreground">
          <CheckCircle2Icon className="size-3.5 text-primary" />
          {t.evolutionControl.panelTitle}
        </div>
        <div
          className="flex flex-wrap gap-1"
          role="group"
          aria-label={t.evolutionControl.panelTitle}
        >
          {SECTION_ORDER.map((k) => (
            <button
              type="button"
              key={k}
              onClick={() => setActive(k)}
              aria-pressed={active === k}
              className={cn(
                "rounded-lg px-3 py-1 text-xs font-medium transition-colors",
                active === k
                  ? "bg-primary text-primary-foreground shadow-[var(--shadow-xs)]"
                  : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {sectionLabels[k]}
            </button>
          ))}
        </div>
      </div>

      {active === "budget" && <BudgetSection api={evolutionApi} />}
      {active === "skill_proposals" && (
        <SkillProposalsSection api={evolutionApi} />
      )}
      {active === "models" && <ModelProposalsSection api={evolutionApi} />}
      {active === "mcp" && <McpProposalsSection api={evolutionApi} />}
      {active === "curriculum" && <CurriculumSection api={evolutionApi} />}
      {active === "frameworks" && (
        <FrameworkBenchmarksSection api={evolutionApi} />
      )}
      {active === "drift" && <ProtocolDriftSection api={evolutionApi} />}
      {active === "dispatch" && <DispatchSection api={evolutionApi} />}
    </div>
  );
}

export default EvolutionControlPanel;
