import { BrainIcon, FileTextIcon, NetworkIcon } from "lucide-react";
import { useState } from "react";
import { useInRouterContext, useSearchParams } from "react-router-dom";

import { KnowledgeGraphPanel } from "@/components/workspace/knowledge-graph-panel";
import { MemoryAssetsPanel } from "@/components/workspace/memory-assets-panel";
import { WikiPanel } from "@/components/workspace/wiki-panel";
import {
  WorkspaceBody,
  WorkspaceContainer,
} from "@/components/workspace/workspace-container";
import { useGlobalControlPlaneAccess } from "@/core/auth/use-control-plane-access";
import { useI18n } from "@/core/i18n/hooks";
import { knowledgeWorkspaceCopy } from "@/core/i18n/locales/knowledge-workspace";
import { cn } from "@/lib/utils";

type KnowledgeTabValue = "graph" | "memory" | "wiki";

function isKnowledgeTab(
  value: string | null,
  canViewGraph: boolean,
): value is KnowledgeTabValue {
  if (value === "graph") return canViewGraph;
  return value === "memory" || value === "wiki";
}

function KnowledgePageContent({
  tabParam,
  onTabChange,
}: {
  tabParam: string | null;
  onTabChange: (value: KnowledgeTabValue) => void;
}) {
  const { t, locale } = useI18n();
  const wsCopy = knowledgeWorkspaceCopy(locale ?? "en-US").knowledge;
  const canViewGraph = useGlobalControlPlaneAccess();
  const defaultTab: KnowledgeTabValue = canViewGraph ? "graph" : "memory";
  const activeTab: KnowledgeTabValue = isKnowledgeTab(tabParam, canViewGraph)
    ? tabParam
    : defaultTab;

  const tabs = canViewGraph
    ? ([
        { value: "graph", icon: NetworkIcon, label: t.knowledgeGraph.graph },
        { value: "memory", icon: BrainIcon, label: t.evolutionDashboard.memories },
        { value: "wiki", icon: FileTextIcon, label: wsCopy.wikiTab },
      ] as const)
    : ([
        { value: "memory", icon: BrainIcon, label: t.evolutionDashboard.memories },
        { value: "wiki", icon: FileTextIcon, label: wsCopy.wikiTab },
      ] as const);

  const selectTab = (value: KnowledgeTabValue) => {
    onTabChange(value);
    requestAnimationFrame(() => {
      document.getElementById(`knowledge-tab-${value}`)?.focus();
    });
  };

  return (
    <WorkspaceContainer>
      <WorkspaceBody>
        <div className="flex h-full min-h-0 w-full flex-col bg-background">
          <div className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/24 px-3 py-2 sm:h-12 sm:flex-nowrap sm:py-0">
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold">{wsCopy.title}</h1>
              <div className="truncate text-xs text-muted-foreground">
                {wsCopy.subtitle}
              </div>
            </div>
            <div
              role="tablist"
              aria-label={wsCopy.viewLabel}
              className="flex h-8 items-center gap-0.5 rounded-md bg-transparent p-0"
            >
              {tabs.map((tab, index) => {
                const Icon = tab.icon;
                const selected = activeTab === tab.value;
                return (
                  <button
                    key={tab.value}
                    id={`knowledge-tab-${tab.value}`}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-controls={`knowledge-panel-${tab.value}`}
                    tabIndex={selected ? 0 : -1}
                    onClick={() => onTabChange(tab.value)}
                    onKeyDown={(event) => {
                      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
                        return;
                      }
                      event.preventDefault();
                      const offset = event.key === "ArrowRight" ? 1 : -1;
                      const nextTab =
                        tabs[(index + offset + tabs.length) % tabs.length];
                      if (nextTab) selectTab(nextTab.value);
                    }}
                    className={cn(
                      "inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      selected
                        ? "bg-background text-foreground shadow-[var(--shadow-xs)]"
                        : "text-muted-foreground hover:bg-background/60 hover:text-foreground",
                    )}
                  >
                    <Icon className="size-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-auto border-0 bg-background p-3">
            {tabs.map((tab) => (
              <div
                key={tab.value}
                id={`knowledge-panel-${tab.value}`}
                role="tabpanel"
                aria-labelledby={`knowledge-tab-${tab.value}`}
                hidden={activeTab !== tab.value}
                className="h-full"
              >
                {activeTab === "graph" && tab.value === "graph" && (
                  <KnowledgeGraphPanel />
                )}
                {activeTab === "memory" && tab.value === "memory" && (
                  <MemoryAssetsPanel />
                )}
                {activeTab === "wiki" && tab.value === "wiki" && <WikiPanel />}
              </div>
            ))}
          </div>
        </div>
      </WorkspaceBody>
    </WorkspaceContainer>
  );
}

function RouterKnowledgePage() {
  const [searchParams, setSearchParams] = useSearchParams();
  return (
    <KnowledgePageContent
      tabParam={searchParams.get("tab")}
      onTabChange={(value) =>
        setSearchParams(
          (prev) => {
            const next = new URLSearchParams(prev);
            next.set("tab", value);
            return next;
          },
          { replace: true },
        )
      }
    />
  );
}

export default function KnowledgePage() {
  const inRouter = useInRouterContext();
  const [localTab, setLocalTab] = useState<KnowledgeTabValue | null>(null);
  if (inRouter) return <RouterKnowledgePage />;
  return (
    <KnowledgePageContent tabParam={localTab} onTabChange={setLocalTab} />
  );
}
