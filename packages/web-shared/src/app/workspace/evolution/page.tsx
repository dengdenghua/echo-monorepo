import {
  GitBranchIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
} from "lucide-react";
import { lazy, Suspense } from "react";
import { useSearchParams } from "react-router-dom";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DualHelixEvolutionPanel } from "@/components/workspace/dual-helix-evolution-panel";
import type { EvolutionAdvancedTool } from "@/components/workspace/evolution-governance-panel";
import { useI18n } from "@/core/i18n/hooks";
import { evolutionWorkbenchCopy } from "@/core/i18n/locales/evolution-workbench";

const EvolutionGovernancePanel = lazy(() =>
  import("@/components/workspace/evolution-governance-panel").then(
    (module) => ({
      default: module.EvolutionGovernancePanel,
    }),
  ),
);

function SectionLoading({ label }: { label: string }) {
  return (
    <div className="space-y-3" role="status" aria-label={label}>
      <div className="h-24 animate-pulse rounded-2xl border bg-muted/30" />
      <div className="h-64 animate-pulse rounded-2xl border bg-muted/20" />
    </div>
  );
}

type EvolutionSection = "overview" | "candidates" | "governance";

function normalizeSection(value: string | null): EvolutionSection {
  if (value === "candidates" || value === "deployments") return "candidates";
  if (
    value === "experiments" ||
    value === "evidence" ||
    value === "governance"
  ) {
    return "governance";
  }
  return "overview";
}

function parseGovernanceTool(
  rawSection: string | null,
  detail: string | null,
): EvolutionAdvancedTool | undefined {
  if (rawSection === "experiments" || rawSection === "evidence") {
    return "experiments";
  }
  if (
    detail === "experiments" ||
    detail === "control" ||
    detail === "reflex" ||
    detail === "runtime"
  ) {
    return detail;
  }
  return undefined;
}

const SECTION_TAB =
  "h-9 shrink-0 gap-1.5 rounded-none border-x-0! border-t-0! border-b-2 border-transparent bg-transparent px-2.5 text-xs shadow-none sm:px-3 data-[state=active]:border-foreground data-[state=active]:bg-transparent data-[state=active]:shadow-none dark:data-[state=active]:border-foreground dark:data-[state=active]:bg-transparent";

export default function EvolutionPage() {
  const { t, locale } = useI18n();
  const copy = evolutionWorkbenchCopy(locale);
  const [searchParams, setSearchParams] = useSearchParams();
  const rawSection = searchParams.get("section");
  const detail = searchParams.get("detail");
  const section = normalizeSection(rawSection);
  const candidateView =
    rawSection === "deployments" ? "deployments" : "candidates";
  const governanceInitialTool = parseGovernanceTool(rawSection, detail);

  const changeSection = (next: string) => {
    const params = new URLSearchParams(searchParams);
    if (next === "overview") params.delete("section");
    else params.set("section", next);
    if (next !== "governance") {
      params.delete("detail");
    }
    setSearchParams(params, { replace: true });
  };

  return (
    <div
      data-testid="evolution-page"
      className="flex h-full min-h-0 w-full flex-col bg-background"
    >
      <header className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-4 py-2.5">
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold">
            {t.evolutionDashboard.title}
          </div>
          <div className="truncate text-xs text-muted-foreground">
            {copy.header.subtitle}
          </div>
        </div>
        <Tabs
          value={section}
          onValueChange={changeSection}
          className="max-w-full overflow-x-auto"
        >
          <TabsList className="h-9 min-w-max rounded-none bg-transparent p-0">
            <TabsTrigger value="overview" className={SECTION_TAB}>
              <SparklesIcon className="hidden size-3.5 sm:block" />
              {copy.header.tabs.overview}
            </TabsTrigger>
            <TabsTrigger value="candidates" className={SECTION_TAB}>
              <GitBranchIcon className="hidden size-3.5 sm:block" />
              {copy.header.tabs.candidates}
            </TabsTrigger>
            <TabsTrigger value="governance" className={SECTION_TAB}>
              <SlidersHorizontalIcon className="hidden size-3.5 sm:block" />
              {copy.header.tabs.governance}
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </header>

      <div className="min-h-0 flex-1 overflow-auto bg-background p-4 sm:p-6">
        <Tabs
          value={section}
          onValueChange={changeSection}
          className="mx-auto w-full max-w-5xl"
        >
          <TabsContent value="overview" className="mt-0">
            <DualHelixEvolutionPanel view="overview" />
          </TabsContent>
          <TabsContent value="candidates" className="mt-0">
            <DualHelixEvolutionPanel view={candidateView} />
          </TabsContent>
          <TabsContent value="governance" className="mt-0">
            <Suspense fallback={<SectionLoading label={t.common.loading} />}>
              <EvolutionGovernancePanel initialTool={governanceInitialTool} />
            </Suspense>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}
