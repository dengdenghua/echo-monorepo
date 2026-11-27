import { ExternalLinkIcon, GlobeIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { Link, useLocation } from "react-router-dom";

import { Button } from "@/components/ui/button";
import type { WorkbenchCopy } from "@/core/i18n/locales/workbench";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";
import {
  setWorkspaceWebShortcut,
  type WorkspaceWebShortcut,
  workspaceWebAppRoute,
} from "@/core/workbench/apps";

import { extractHostname } from "./workbench-items";
import { useWorkbenchShellActions } from "./workbench-shell-context";

export function WorkbenchWebAppsSection({
  items,
  copy,
  showEmptyGuide,
}: {
  items: readonly WorkspaceWebShortcut[];
  copy: WorkbenchCopy;
  showEmptyGuide: boolean;
}) {
  const { search } = useLocation();
  const { openWebDialog } = useWorkbenchShellActions();

  if (items.length === 0 && !showEmptyGuide) {
    return null;
  }

  return (
    <section
      aria-label={copy.groups.webApps}
      data-testid="workbench-web-section"
      className="space-y-3"
    >
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold text-foreground">
          {copy.groups.webApps}
        </h2>
        <span className="text-xs text-muted-foreground">{items.length}</span>
      </div>

      {items.length > 0 ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((shortcut) => {
            const targetRoute = preserveWorkbenchPresentation(
              workspaceWebAppRoute(shortcut),
              search,
            );
            const host = extractHostname(shortcut.url);
            return (
              <div
                key={shortcut.id}
                data-testid={`workbench-web-card-${shortcut.id}`}
                className="group flex flex-col justify-between gap-3 rounded-xl border border-border/70 bg-card/70 p-4 transition-colors hover:border-foreground/20 hover:bg-card"
              >
                <Link
                  to={targetRoute}
                  className="flex items-start gap-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <div className="grid size-9 shrink-0 place-items-center overflow-hidden rounded-lg border border-border/70 bg-background text-muted-foreground">
                    {shortcut.logoUrl ? (
                      <img
                        src={shortcut.logoUrl}
                        alt=""
                        className="size-5 object-contain"
                      />
                    ) : (
                      <GlobeIcon className="size-4" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-foreground">
                      {shortcut.name}
                    </div>
                    <div
                      title={shortcut.url}
                      className="mt-0.5 truncate text-xs text-muted-foreground"
                    >
                      {host}
                    </div>
                  </div>
                </Link>

                <div className="flex items-center justify-between gap-2 border-t border-border/50 pt-2.5">
                  <div className="flex items-center gap-1">
                    <a
                      href={shortcut.url}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`${copy.actions.openInNewTab} ${shortcut.name}`}
                      title={copy.actions.openInNewTab}
                      className="grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <ExternalLinkIcon className="size-3.5" />
                    </a>
                    <button
                      type="button"
                      onClick={() => setWorkspaceWebShortcut(shortcut, false)}
                      aria-label={`${copy.actions.remove} ${shortcut.name}`}
                      title={copy.actions.remove}
                      className="grid size-7 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2Icon className="size-3.5" />
                    </button>
                  </div>
                  <Button
                    asChild
                    size="sm"
                    variant="secondary"
                    className="h-7 px-2.5 text-xs"
                  >
                    <Link to={targetRoute}>{copy.actions.openInWorkbench}</Link>
                  </Button>
                </div>
              </div>
            );
          })}

          <button
            type="button"
            onClick={openWebDialog}
            className="flex min-h-[116px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border/80 bg-muted/15 p-4 text-xs font-medium text-muted-foreground transition-colors hover:border-foreground/30 hover:bg-muted/30 hover:text-foreground"
          >
            <PlusIcon className="size-4" />
            <span>{copy.actions.addWebApp}</span>
          </button>
        </div>
      ) : (
        <div className="flex flex-col items-start justify-between gap-3 rounded-xl border border-dashed border-border/80 bg-muted/20 p-5 sm:flex-row sm:items-center">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-medium text-foreground">
              <GlobeIcon className="size-4 text-muted-foreground" />
              <span>{copy.webEmpty.title}</span>
            </div>
            <p className="text-xs text-muted-foreground">
              {copy.webEmpty.description}
            </p>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="shrink-0"
            onClick={openWebDialog}
          >
            <PlusIcon className="mr-1.5 size-3.5" />
            {copy.webEmpty.addFirst}
          </Button>
        </div>
      )}
    </section>
  );
}
