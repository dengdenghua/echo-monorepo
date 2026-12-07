import { BrainIcon, FileTextIcon, NetworkIcon } from "lucide-react";
import { lazy, Suspense } from "react";
import { useSearchParams } from "react-router-dom";

import {
  WorkspaceBody,
  WorkspaceContainer,
} from "@/components/workspace/workspace-container";
import { useI18n } from "@/core/i18n/hooks";
import { knowledgeWorkspaceCopy } from "@/core/i18n/locales/knowledge-workspace";
import { cn } from "@/lib/utils";

const LazyKnowledgeGraphPanel = lazy(() =>
  import("@/components/workspace/knowledge-graph-panel").then((m) => ({
    default: m.KnowledgeGraphPanel,
  })),
);
const LazyMemoryAssetsPanel = lazy(() =>
  import("@/components/workspace/memory-assets-panel").then((m) => ({
    default: m.MemoryAssetsPanel,
  })),
);
const LazyWikiPanel = lazy(() =>
  import("@/components/workspace/wiki-panel").then((m) => ({
    default: m.WikiPanel,
  })),
);

type KnowledgeTabValue = "graph" | "memory" | "wiki";

function isKnowledgeTab(value: string | null): value is KnowledgeTabValue {
  return value === "graph" || value === "memory" || value === "wiki";
}

export default function KnowledgePage() {
  const { t, locale } = useI18n();
  const wsCopy = knowledgeWorkspaceCopy(locale).knowledge;
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get("tab");
  const activeTab: KnowledgeTabValue = isKnowledgeTab(tabParam)
    ? tabParam
    : "graph";

  const tabs = [
    { value: "graph", icon: NetworkIcon, label: t.knowledgeGraph.graph },
    { value: "memory", icon: BrainIcon, label: t.evolutionDashboard.memories },
    { value: "wiki", icon: FileTextIcon, label: wsCopy.wikiTab },
  ] as const;

  const setActiveTab = (value: KnowledgeTabValue) => {
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("tab", value);
        return next;
      },
      { replace: true },
    );
  };

  const selectTab = (value: KnowledgeTabValue) => {
    setActiveTab(value);
    requestAnimationFrame(() => {
      document.getElementById(`knowledge-tab-${value}`)?.focus();
    });
  };

  return (
    <WorkspaceContainer>
      <WorkspaceBody>
        <div className="flex h-full min-h-0 w-full flex-col bg-card">
          <div className="flex h-12 shrink-0 items-center justify-between border-b border-border bg-muted px-3">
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
                    onClick={() => setActiveTab(tab.value)}
                    onKeyDown={(event) => {
                      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
                        return;
                      }
                      event.preventDefault();
                      const offset = event.key === "ArrowRight" ? 1 : -1;
                      selectTab(
                        tabs[(index + offset + tabs.length) % tabs.length]!.value,
                      );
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

          <div className="min-h-0 flex-1 overflow-auto border-0 bg-card p-3">
            <Suspense
              fallback={
                <div
                  className="flex h-64 items-center justify-center text-xs text-muted-foreground"
                  aria-busy="true"
                />
              }
            >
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
                    <LazyKnowledgeGraphPanel />
                  )}
                  {activeTab === "memory" && tab.value === "memory" && (
                    <LazyMemoryAssetsPanel />
                  )}
                  {activeTab === "wiki" && tab.value === "wiki" && (
                    <LazyWikiPanel />
                  )}
                </div>
              ))}
            </Suspense>
          </div>
        </div>
      </WorkspaceBody>
    </WorkspaceContainer>
  );
}
