import { useQuery } from "@tanstack/react-query";
import { ArrowLeftIcon, RefreshCwIcon } from "lucide-react";
import { Link, useLocation } from "react-router-dom";

import { PersonalAppViewer } from "@/components/store/personal-app-viewer";
import { usePersonalApps } from "@/components/store/use-personal-apps";
import { useDesktopShell } from "@/components/workspace/desktop-shell-context";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { untypedApi } from "@/core/api/request";
import { useI18n } from "@/core/i18n/hooks";
import { workbenchCopy } from "@/core/i18n/locales/workbench";
import { EchoEntityIcon } from "@/core/icons/echo-entity-icon";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";
import { WORKBENCH_HOME_ROUTE } from "@/core/workspace/workbench-application";

import { dedupePersonalApps } from "./workbench-items";

export function WorkbenchPersonalAppStage({ appId }: { appId: string }) {
  const { locale } = useI18n();
  const { search } = useLocation();
  const homeRoute = preserveWorkbenchPresentation(WORKBENCH_HOME_ROUTE, search);
  const inDesktopShell = useDesktopShell();
  const copy = workbenchCopy(locale);
  const catalog = usePersonalApps(true);
  const apps = dedupePersonalApps(catalog.data?.apps);
  const item =
    apps.find((candidate) => candidate.id === appId) ??
    catalog.data?.apps.find((candidate) => candidate.id === appId) ??
    null;

  const page = useQuery({
    queryKey: ["personal-app-document", appId],
    enabled: Boolean(appId),
    queryFn: async () => {
      const response = await untypedApi.fetch(
        "get",
        `/api/deployments/${encodeURIComponent(appId)}/index.html`,
        {
          reason:
            "Authenticated personal-app HTML is rendered in an opaque sandbox.",
        },
      );
      return response.text();
    },
  });

  if (catalog.isLoading && !item) {
    return (
      <div
        role="status"
        className="flex h-full items-center justify-center p-6 text-sm text-muted-foreground"
      >
        {copy.stage.loading}
      </div>
    );
  }

  if (!item && !catalog.isLoading) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <h2 className="text-base font-semibold text-foreground">
          {copy.stage.notFoundTitle}
        </h2>
        <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
          {copy.stage.notFoundDescription}
        </p>
        <Button asChild size="sm" variant="outline">
          <Link to={homeRoute}>
            <ArrowLeftIcon className="mr-1.5 size-3.5" />
            {copy.stage.backOverview}
          </Link>
        </Button>
      </div>
    );
  }

  return (
    <div
      data-testid="workbench-personal-stage"
      className="flex h-full min-h-0 w-full flex-col bg-background"
    >
      <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-border/60 bg-muted/20 px-4">
        <div className="flex min-w-0 items-center gap-2.5">
          {item ? (
            <>
              <EchoEntityIcon
                id={item.app.id}
                name={item.app.name}
                tags={[item.app.description]}
                kind="app"
                size="xs"
                className="size-6 rounded-md"
              />
              <span className="truncate text-sm font-semibold text-foreground">
                {item.app.name}
              </span>
              <Badge
                variant="outline"
                className="h-5 px-1.5 text-xs font-normal text-muted-foreground"
              >
                {copy.stage.version(item.app.version)}
              </Badge>
            </>
          ) : null}
        </div>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-7 px-2 text-xs"
            disabled={page.isFetching}
            onClick={() => void page.refetch()}
          >
            <RefreshCwIcon
              className={
                page.isFetching ? "mr-1 size-3.5 animate-spin" : "mr-1 size-3.5"
              }
            />
            {copy.actions.refresh}
          </Button>
          {!inDesktopShell ? (
            <Button asChild size="sm" variant="ghost" className="h-7 px-2 text-xs">
              <Link to={homeRoute}>
                <ArrowLeftIcon className="mr-1 size-3.5" />
                {copy.stage.backOverview}
              </Link>
            </Button>
          ) : null}
        </div>
      </div>

      <div className="flex min-h-0 flex-1 flex-col p-3">
        {page.isError ? (
          <div
            role="alert"
            className="flex h-full flex-col items-center justify-center gap-3 text-sm text-muted-foreground"
          >
            <span>{copy.stage.loadError}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void page.refetch()}
            >
              {copy.stage.retry}
            </Button>
          </div>
        ) : page.isLoading || page.data === undefined || !item ? (
          <div
            role="status"
            className="flex h-full items-center justify-center text-sm text-muted-foreground"
          >
            {copy.stage.loading}
          </div>
        ) : (
          <PersonalAppViewer key={item.id} item={item} html={page.data} />
        )}
      </div>
    </div>
  );
}
