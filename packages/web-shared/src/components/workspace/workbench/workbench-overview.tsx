import { useMemo, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Clock3Icon,
  GlobeIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";

import { usePersonalApps } from "@/components/store/use-personal-apps";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/core/i18n/hooks";
import { workbenchCopy, type WorkbenchFilter } from "@/core/i18n/locales/workbench";
import { EchoEntityIcon } from "@/core/icons/echo-entity-icon";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";
import { useWorkspaceWebShortcuts } from "@/core/workbench/apps";
import { useWorkbenchPackages } from "@/core/workbench/use-workbench-packages";
import {
  clearRecentWorkbenchItems,
  useRecentWorkbenchItems,
} from "@/core/workspace/workbench-application";
import { cn } from "@/lib/utils";

import { WorkbenchBusinessAppsSection } from "./workbench-business-apps-section";
import {
  dedupePersonalApps,
  resolveBusinessAppItems,
} from "./workbench-items";
import { WorkbenchPersonalAppsSection } from "./workbench-personal-apps-section";
import { WorkbenchWebAppsSection } from "./workbench-web-apps-section";

const FILTER_ORDER: readonly WorkbenchFilter[] = [
  "all",
  "business",
  "personal",
  "web",
  "ready",
];

export function WorkbenchOverview() {
  const { locale } = useI18n();
  const { search } = useLocation();
  const copy = workbenchCopy(locale);
  const [filter, setFilter] = useState<WorkbenchFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");

  const packages = useWorkbenchPackages(true);
  const personalCatalog = usePersonalApps(true);
  const webShortcuts = useWorkspaceWebShortcuts();
  const recentItems = useRecentWorkbenchItems();

  const businessItems = useMemo(
    () =>
      resolveBusinessAppItems({
        installedSet: packages.installedSet,
        packageStatuses: packages.packageStatuses,
        runtimeStatuses: packages.runtimeStatuses,
        copy,
      }),
    [
      copy,
      packages.installedSet,
      packages.packageStatuses,
      packages.runtimeStatuses,
    ],
  );

  const personalApps = useMemo(
    () => dedupePersonalApps(personalCatalog.data?.apps),
    [personalCatalog.data?.apps],
  );

  const readyBusinessCount = useMemo(
    () => businessItems.filter((item) => item.isReady).length,
    [businessItems],
  );

  const needle = searchQuery.trim().toLowerCase();

  const visibleBusiness = useMemo(() => {
    if (filter !== "all" && filter !== "business" && filter !== "ready") {
      return [];
    }
    return businessItems.filter((item) => {
      if (filter === "ready" && !item.isReady) return false;
      if (!needle) return true;
      return `${item.name} ${item.description} ${item.category} ${item.app.id}`
        .toLowerCase()
        .includes(needle);
    });
  }, [businessItems, filter, needle]);

  const visiblePersonal = useMemo(() => {
    if (filter !== "all" && filter !== "personal" && filter !== "ready") {
      return [];
    }
    return personalApps.filter((item) => {
      if (!needle) return true;
      return `${item.app.name} ${item.app.description}`
        .toLowerCase()
        .includes(needle);
    });
  }, [filter, needle, personalApps]);

  const visibleWeb = useMemo(() => {
    if (filter !== "all" && filter !== "web" && filter !== "ready") {
      return [];
    }
    return webShortcuts.filter((item) => {
      if (!needle) return true;
      return `${item.name} ${item.url}`.toLowerCase().includes(needle);
    });
  }, [filter, needle, webShortcuts]);

  const showBusiness =
    filter === "all" || filter === "business" || filter === "ready";
  const showPersonal =
    filter === "all" || filter === "personal" || filter === "ready";
  const showWeb =
    filter === "all" || filter === "web" || filter === "ready";

  const totalVisibleMatches =
    visibleBusiness.length + visiblePersonal.length + visibleWeb.length;
  const showSearchEmpty = Boolean(needle) && totalVisibleMatches === 0;
  const showReadyEmpty =
    !needle && filter === "ready" && totalVisibleMatches === 0;

  return (
    <main
      data-testid="workbench-overview"
      className="h-full min-h-0 w-full overflow-y-auto bg-background"
    >
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 pt-6 pb-32 sm:px-8">
        {/* Hero Bar */}
        <section className="flex flex-col gap-2 border-b border-border/60 pb-5">
          <div className="space-y-1">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">
              {copy.title}
            </h1>
            <p className="text-sm text-muted-foreground">{copy.subtitle}</p>
            <p className="pt-0.5 text-xs text-muted-foreground/90">
              {copy.summaryLine(
                readyBusinessCount,
                personalApps.length,
                webShortcuts.length,
              )}
            </p>
          </div>
        </section>

        {/* Filters & Search */}
        <section className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div
            role="tablist"
            aria-label={copy.title}
            className="flex flex-wrap items-center gap-1.5"
          >
            {FILTER_ORDER.map((key) => {
              const active = filter === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  data-testid={`workbench-filter-${key}`}
                  onClick={() => setFilter(key)}
                  className={cn(
                    "h-8 rounded-full px-3.5 text-xs font-medium transition-colors",
                    active
                      ? "bg-foreground text-background"
                      : "bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground",
                  )}
                >
                  {copy.filters[key]}
                </button>
              );
            })}
          </div>

          <div className="relative w-full sm:w-72">
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              data-testid="workbench-search-input"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder={copy.searchPlaceholder}
              aria-label={copy.searchPlaceholder}
              className="h-9 pl-8 pr-8 text-sm"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label={copy.clearSearch}
                className="absolute right-2 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <XIcon className="size-3.5" />
              </button>
            ) : null}
          </div>
        </section>

        {/* Recent Section */}
        {filter === "all" && !needle && recentItems.length > 0 ? (
          <section
            aria-label={copy.groups.recent}
            data-testid="workbench-recent-section"
            className="space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                <Clock3Icon className="size-3.5 text-muted-foreground" />
                <span>{copy.groups.recent}</span>
              </div>
              <button
                type="button"
                onClick={clearRecentWorkbenchItems}
                className="text-xs text-muted-foreground transition-colors hover:text-foreground"
              >
                {copy.actions.clearRecent}
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {recentItems.map((entry) => (
                <Link
                  key={entry.key}
                  to={preserveWorkbenchPresentation(entry.to, search)}
                  className="inline-flex items-center gap-2 rounded-lg border border-border/70 bg-card/60 px-3 py-2 text-xs font-medium text-foreground transition-colors hover:border-foreground/25 hover:bg-card"
                >
                  {entry.kind === "web" ? (
                    <GlobeIcon className="size-4 text-muted-foreground" />
                  ) : (
                    <EchoEntityIcon
                      id={entry.iconKey ?? entry.key}
                      name={entry.label}
                      iconKey={entry.iconKey}
                      kind="app"
                      size="xs"
                      className="size-5 rounded-md"
                    />
                  )}
                  <span className="max-w-44 truncate">{entry.label}</span>
                </Link>
              ))}
            </div>
          </section>
        ) : null}

        {/* Empty State */}
        {showSearchEmpty || showReadyEmpty ? (
          <div
            data-testid="workbench-empty-state"
            className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border/80 bg-muted/20 px-6 py-10 text-center"
          >
            <p className="text-sm text-muted-foreground">
              {showSearchEmpty
                ? copy.emptySearch.noMatch(searchQuery.trim())
                : copy.emptyFilter.noReady}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setSearchQuery("");
                setFilter("all");
              }}
            >
              {showSearchEmpty ? copy.emptySearch.clear : copy.emptyFilter.showAll}
            </Button>
          </div>
        ) : null}

        {showBusiness ? (
          <WorkbenchBusinessAppsSection items={visibleBusiness} copy={copy} />
        ) : null}

        {showPersonal ? (
          <WorkbenchPersonalAppsSection
            items={visiblePersonal}
            copy={copy}
            showEmptyGuide={!needle && filter !== "ready"}
            isFetching={personalCatalog.isFetching}
            hasError={personalCatalog.isError}
            onRetry={() => void personalCatalog.refetch()}
          />
        ) : null}

        {showWeb ? (
          <WorkbenchWebAppsSection
            items={visibleWeb}
            copy={copy}
            showEmptyGuide={!needle && filter !== "ready"}
          />
        ) : null}
      </div>
    </main>
  );
}
