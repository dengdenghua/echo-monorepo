import { Button } from "@/components/ui/button";
import type { HubCopy } from "@/core/i18n/locales/hub";

import { EngineStoreSection } from "./engine-store-section";
import {
  HubAppsFilterBar,
  type HubAppStatusFilter,
} from "./hub-apps-filter-bar";
import type { HubMarketSection } from "./hub-routes";

export function HubEnginesTab({
  copy,
  enginesFilter,
  filterCounts,
  searchQuery,
  hasAnyEngineMatch,
  onFilterChange,
  onNavigateSection,
  onClearSearch,
}: {
  copy: HubCopy;
  enginesFilter: HubAppStatusFilter;
  filterCounts: { all: number; installed: number; updatable: number };
  searchQuery: string;
  hasAnyEngineMatch: boolean;
  onFilterChange: (next: HubAppStatusFilter) => void;
  onNavigateSection: (
    section: HubMarketSection,
    options?: { preserveSearch?: boolean },
  ) => void;
  onClearSearch: () => void;
}) {
  const trimmed = searchQuery.trim();
  return (
    <section aria-labelledby="engine-library-title" className="space-y-4">
      <h2 id="engine-library-title" className="sr-only">
        {copy.engines.heading}
      </h2>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <HubAppsFilterBar
          value={enginesFilter}
          counts={filterCounts}
          copy={copy.apps}
          onChange={onFilterChange}
        />
      </div>
      <EngineStoreSection
        searchQuery={searchQuery}
        statusFilter={enginesFilter}
        hideWhenEmpty
      />
      {!hasAnyEngineMatch && (trimmed || enginesFilter !== "all") ? (
        <div
          data-testid="hub-engines-empty-state"
          className="rounded-lg border border-dashed border-border/80 bg-muted/20 px-4 py-6 text-center text-sm text-muted-foreground"
        >
          <p>
            {trimmed
              ? copy.engines.noMatch(searchQuery)
              : enginesFilter === "updatable"
                ? copy.engines.noUpdates
                : copy.engines.noInstalled}
          </p>
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            {trimmed ? (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    onNavigateSection("applications", { preserveSearch: true })
                  }
                >
                  {copy.engines.searchInApps(searchQuery)}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    onNavigateSection("plugins", { preserveSearch: true })
                  }
                >
                  {copy.apps.searchInPlugins(searchQuery)}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    onNavigateSection("skills", { preserveSearch: true })
                  }
                >
                  {copy.apps.searchInSkills(searchQuery)}
                </Button>
                <Button size="sm" variant="ghost" onClick={onClearSearch}>
                  {copy.apps.clearSearch}
                </Button>
              </>
            ) : (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => onFilterChange("all")}
              >
                {copy.apps.filterAll}
              </Button>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}
