import { ArrowUpRightIcon, PlusIcon, RefreshCwIcon, SparklesIcon } from "lucide-react";
import { Link, useLocation } from "react-router-dom";

import type { PersonalAppInfo } from "@/components/store/personal-app-viewer";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/core/i18n/hooks";
import { creationRoute } from "@/core/i18n/locales/asset-creation";
import type { WorkbenchCopy } from "@/core/i18n/locales/workbench";
import { EchoEntityIcon } from "@/core/icons/echo-entity-icon";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import { workbenchPersonalAppRoute } from "@/core/workspace/workbench-application";

export function WorkbenchPersonalAppsSection({
  items,
  copy,
  showEmptyGuide,
  isFetching,
  hasError,
  onRetry,
}: {
  items: readonly PersonalAppInfo[];
  copy: WorkbenchCopy;
  showEmptyGuide: boolean;
  isFetching: boolean;
  hasError: boolean;
  onRetry: () => void;
}) {
  const { locale } = useI18n();
  const { search } = useLocation();
  const createAppTo = preserveWorkbenchPresentation(
    creationRoute("app", locale),
    search,
  );

  if (items.length === 0 && !showEmptyGuide && !hasError) {
    return null;
  }

  return (
    <section
      aria-label={copy.groups.personalApps}
      data-testid="workbench-personal-section"
      className="space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2 className="text-sm font-semibold text-foreground">
            {copy.groups.personalApps}
          </h2>
          <span className="text-xs text-muted-foreground">{items.length}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs text-muted-foreground"
            disabled={isFetching}
            onClick={onRetry}
          >
            <RefreshCwIcon
              className={isFetching ? "mr-1 size-3 animate-spin" : "mr-1 size-3"}
            />
            {copy.actions.refresh}
          </Button>
          {items.length > 0 ? (
            <Button asChild size="sm" variant="outline" className="h-7 px-2.5 text-xs">
              <Link to={createAppTo}>
                <PlusIcon className="mr-1 size-3" />
                {copy.actions.createApp}
              </Link>
            </Button>
          ) : null}
        </div>
      </div>

      {hasError ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-xs text-destructive"
        >
          <span>{copy.stage.loadError}</span>
          <Button type="button" size="sm" variant="outline" onClick={onRetry}>
            {copy.stage.retry}
          </Button>
        </div>
      ) : null}

      {items.length > 0 ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => {
            const targetRoute = preserveWorkbenchPresentation(
              workbenchPersonalAppRoute(item.id),
              search,
            );
            return (
              <div
                key={item.id}
                data-testid={`workbench-personal-card-${item.app.id}`}
                className="group flex flex-col justify-between gap-3 rounded-xl border border-border/70 bg-card/70 p-4 transition-colors hover:border-foreground/20 hover:bg-card"
              >
                <Link
                  to={targetRoute}
                  className="flex items-start gap-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <EchoEntityIcon
                    id={item.app.id}
                    name={item.app.name}
                    tags={[item.app.description]}
                    kind="app"
                    size="md"
                    className="transition-transform duration-200 group-hover:scale-[1.03]"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-semibold text-foreground">
                        {item.app.name}
                      </span>
                      <Badge
                        variant="outline"
                        className="h-4 border-border/70 px-1.5 text-micro font-normal text-muted-foreground"
                      >
                        {copy.stage.version(item.app.version)}
                      </Badge>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                      {item.app.description}
                    </p>
                  </div>
                </Link>
                <div className="flex items-center justify-end border-t border-border/50 pt-2.5">
                  <Button
                    asChild
                    size="sm"
                    variant="secondary"
                    className="h-7 px-2.5 text-xs"
                  >
                    <Link to={targetRoute}>{copy.actions.open}</Link>
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      ) : showEmptyGuide && !hasError ? (
        <div className="rounded-xl border border-dashed border-border/80 bg-muted/20 p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                <SparklesIcon className="size-4 text-primary" />
                <span>{copy.personalEmpty.title}</span>
              </div>
              <p className="text-xs text-muted-foreground">
                {copy.personalEmpty.description}
              </p>
            </div>
            <Button asChild size="sm" className="shrink-0">
              <Link to={createAppTo}>
                <PlusIcon className="mr-1.5 size-3.5" />
                {copy.actions.createApp}
              </Link>
            </Button>
          </div>

          <div className="mt-4 space-y-2">
            <div className="text-xs font-medium text-muted-foreground">
              {copy.personalEmpty.templatesHeading}
            </div>
            <div className="grid gap-2.5 sm:grid-cols-3">
              {copy.personalEmpty.templates.map((tpl) => {
                const route = preserveWorkbenchPresentation(
                  taskWorkspaceRoute({
                    prompt: `$app-creator\n${tpl.prompt}`,
                  }),
                  search,
                );
                return (
                  <Link
                    key={tpl.id}
                    to={route}
                    className="group flex flex-col justify-between gap-2 rounded-lg border border-border/70 bg-background/80 p-3 text-left transition-colors hover:border-primary/40 hover:bg-background"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2 text-xs font-medium text-foreground">
                        <span className="truncate">{tpl.title}</span>
                        <ArrowUpRightIcon className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-foreground" />
                      </div>
                      <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                        {tpl.description}
                      </p>
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
