import { EvolutionCandidatesView } from "./evolution/evolution-candidates-view";
import { EvolutionExperimentsView } from "./evolution/evolution-experiments-view";
import { EvolutionOverviewView } from "./evolution/evolution-overview-view";

export type DualHelixEvolutionView =
  | "overview"
  | "evidence"
  | "experiments"
  | "candidates"
  | "deployments";

export function DualHelixEvolutionPanel({
  view = "overview",
}: {
  view?: DualHelixEvolutionView;
}) {
  if (view === "candidates") {
    return <EvolutionCandidatesView key="candidates" initialFilter="all" />;
  }
  if (view === "deployments") {
    return (
      <EvolutionCandidatesView key="deployments" initialFilter="deployments" />
    );
  }
  if (view === "evidence" || view === "experiments") {
    return <EvolutionExperimentsView />;
  }
  return <EvolutionOverviewView />;
}
