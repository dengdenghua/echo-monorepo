import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import {
  ChevronRightIcon,
  GlobeIcon,
  LayoutGridIcon,
  PlusIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";

import type { PersonalAppInfo } from "@/components/store/personal-app-viewer";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/core/i18n/hooks";
import { creationRoute } from "@/core/i18n/locales/asset-creation";
import type { WorkbenchCopy } from "@/core/i18n/locales/workbench";
import { EchoEntityIcon } from "@/core/icons/echo-entity-icon";
import {
  type WorkspaceWebShortcut,
  workspaceWebAppRoute,
} from "@/core/workbench/apps";
import {
  type ActiveWorkbenchTarget,
  WORKBENCH_HOME_ROUTE,
  workbenchPersonalAppRoute,
} from "@/core/workspace/workbench-application";
import { cn } from "@/lib/utils";

import type { BusinessAppItem } from "./workbench-items";
import { useWorkbenchShellActions } from "./workbench-shell-context";

const NAV_LINK_CLASS =
  "flex min-h-8 shrink-0 items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.045] hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
const ACTIVE_NAV_CLASS = "bg-foreground/[0.075] font-medium text-foreground";

export function WorkbenchSidebar({
  copy,
  activeTarget,
  businessItems,
  personalApps,
  webShortcuts,
  collapsed = false,
  isOverlay = false,
  onNavigateItem,
}: {
  copy: WorkbenchCopy;
  activeTarget: ActiveWorkbenchTarget;
  businessItems: readonly BusinessAppItem[];
  personalApps: readonly PersonalAppInfo[];
  webShortcuts: readonly WorkspaceWebShortcut[];
  collapsed?: boolean;
  isOverlay?: boolean;
  onNavigateItem?: () => void;
}) {
  const { locale } = useI18n();
  const { openWebDialog } = useWorkbenchShellActions();
  const [filterText, setFilterText] = useState("");
  const [showUninstalled, setShowUninstalled] = useState(false);
  const needle = filterText.trim().toLowerCase();

  const sortedBusiness = useMemo(() => {
    const filtered = businessItems.filter((item) =>
      !needle
        ? true
        : `${item.name} ${item.category} ${item.app.id}`
            .toLowerCase()
            .includes(needle),
    );
    return [...filtered].sort((a, b) => Number(b.isReady) - Number(a.isReady));
  }, [businessItems, needle]);

  const readyBusiness = useMemo(
    () => sortedBusiness.filter((item) => item.isReady || item.isInstalled),
    [sortedBusiness],
  );
  const uninstalledBusiness = useMemo(
    () => sortedBusiness.filter((item) => !item.isReady && !item.isInstalled),
    [sortedBusiness],
  );
  const uninstalledOpen =
    showUninstalled ||
    Boolean(needle) ||
    (activeTarget.kind === "builtin" &&
      uninstalledBusiness.some((item) => item.app.id === activeTarget.app.id));

  const renderBusinessLink = (item: BusinessAppItem) => {
    const isActive =
      activeTarget.kind === "builtin" && activeTarget.app.id === item.app.id;
    return (
      <Link
        key={item.app.id}
        to={item.app.workspaceRoute}
        aria-current={isActive ? "page" : undefined}
        className={cn(
          NAV_LINK_CLASS,
          "whitespace-nowrap",
          isActive && ACTIVE_NAV_CLASS,
        )}
      >
        <EchoEntityIcon
          id={item.app.id}
          name={item.name}
          iconKey={item.app.icon}
          kind="app"
          size="xs"
          className={cn("size-5 rounded-md", !item.isInstalled && "opacity-65")}
        />
        <span className="min-w-0 flex-1 truncate">{item.name}</span>
        {!item.isInstalled ? (
          <span className="hidden rounded bg-muted px-1.5 py-0.5 text-micro font-normal text-muted-foreground md:inline">
            {copy.status.notInstalled}
          </span>
        ) : null}
      </Link>
    );
  };

  const filteredPersonal = useMemo(
    () =>
      personalApps.filter((item) =>
        !needle
          ? true
          : `${item.app.name} ${item.app.description}`
              .toLowerCase()
              .includes(needle),
      ),
    [personalApps, needle],
  );

  const filteredWeb = useMemo(
    () =>
      webShortcuts.filter((item) =>
        !needle
          ? true
          : `${item.name} ${item.url}`.toLowerCase().includes(needle),
      ),
    [webShortcuts, needle],
  );

  const createAppTo = creationRoute("app", locale);

  return (
    <aside
      data-testid="workbench-sidebar"
      data-collapsed={collapsed ? "true" : "false"}
      aria-label={copy.navLabel}
      onClick={(event) => {
        if (
          onNavigateItem &&
          event.target instanceof Element &&
          event.target.closest("a")
        ) {
          onNavigateItem();
        }
      }}
      className={cn(
        "flex shrink-0 flex-col border-b border-border/60 bg-muted/20 md:h-full md:w-[228px] md:border-b-0 md:border-r",
        isOverlay &&
          !collapsed &&
          "fixed inset-y-0 left-0 z-40 h-full w-[228px] border-b-0 border-r bg-background shadow-lg",
        collapsed && "hidden md:hidden",
      )}
    >
      <div className="hidden px-3 pb-2 pt-3 md:block">
        <div className="relative">
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            value={filterText}
            onChange={(event) => setFilterText(event.target.value)}
            placeholder={copy.sidebarSearchPlaceholder}
            aria-label={copy.sidebarSearchPlaceholder}
            className="h-8 bg-background/80 pl-8 pr-7 text-xs"
          />
          {filterText ? (
            <button
              type="button"
              onClick={() => setFilterText("")}
              aria-label={copy.clearSearch}
              className="absolute right-1.5 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <XIcon className="size-3" />
            </button>
          ) : null}
        </div>
      </div>

      <nav
        aria-label={copy.navLabel}
        className="flex gap-1 overflow-x-auto px-2 py-2 md:min-h-0 md:flex-1 md:flex-col md:overflow-y-auto md:overflow-x-hidden md:px-2.5 md:py-1"
      >
        <Link
          to={WORKBENCH_HOME_ROUTE}
          aria-current={activeTarget.kind === "home" ? "page" : undefined}
          className={cn(
            NAV_LINK_CLASS,
            "whitespace-nowrap",
            activeTarget.kind === "home" && ACTIVE_NAV_CLASS,
          )}
        >
          <LayoutGridIcon className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{copy.overview}</span>
        </Link>

        {/* Business Applications */}
        <div className="hidden pt-3 md:block">
          <div className="flex items-center justify-between px-2.5 pb-1 text-micro font-medium text-muted-foreground">
            <span>{copy.groups.businessApps}</span>
            <span>{sortedBusiness.length}</span>
          </div>
        </div>
        {readyBusiness.map(renderBusinessLink)}
        {uninstalledBusiness.length > 0 ? (
          <>
            <button
              type="button"
              data-testid="workbench-sidebar-more-uninstalled"
              aria-expanded={uninstalledOpen}
              onClick={() => setShowUninstalled((prev) => !prev)}
              className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-foreground/[0.045] hover:text-foreground"
            >
              <ChevronRightIcon
                className={cn(
                  "size-3.5 shrink-0 transition-transform",
                  uninstalledOpen && "rotate-90",
                )}
              />
              <span className="truncate">
                {copy.sidebarHints.moreInstallable(uninstalledBusiness.length)}
              </span>
            </button>
            {uninstalledOpen
              ? uninstalledBusiness.map(renderBusinessLink)
              : null}
          </>
        ) : null}

        {/* Personal AI Apps */}
        <div className="hidden items-center justify-between px-2.5 pb-1 pt-3 text-micro font-medium text-muted-foreground md:flex">
          <span>{copy.groups.personalApps}</span>
          <div className="flex items-center gap-1.5">
            {filteredPersonal.length > 0 ? (
              <span>{filteredPersonal.length}</span>
            ) : null}
            <Link
              to={createAppTo}
              aria-label={copy.actions.createApp}
              title={copy.actions.createApp}
              className="grid size-5 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <PlusIcon className="size-3.5" />
            </Link>
          </div>
        </div>
        {filteredPersonal.map((item) => {
          const isActive =
            activeTarget.kind === "personal" && activeTarget.id === item.id;
          return (
            <Link
              key={item.id}
              to={workbenchPersonalAppRoute(item.id)}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                NAV_LINK_CLASS,
                "whitespace-nowrap",
                isActive && ACTIVE_NAV_CLASS,
              )}
            >
              <EchoEntityIcon
                id={item.app.id}
                name={item.app.name}
                tags={[item.app.description]}
                kind="app"
                size="xs"
                className="size-5 rounded-md"
              />
              <span className="min-w-0 flex-1 truncate">{item.app.name}</span>
            </Link>
          );
        })}

        {/* Custom Web Apps */}
        <div className="hidden items-center justify-between px-2.5 pb-1 pt-3 text-micro font-medium text-muted-foreground md:flex">
          <span>{copy.groups.webApps}</span>
          <div className="flex items-center gap-1.5">
            {filteredWeb.length > 0 ? <span>{filteredWeb.length}</span> : null}
            <button
              type="button"
              onClick={openWebDialog}
              aria-label={copy.actions.addWebApp}
              title={copy.actions.addWebApp}
              className="grid size-5 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <PlusIcon className="size-3.5" />
            </button>
          </div>
        </div>
        {filteredWeb.map((shortcut) => {
          const isActive =
            activeTarget.kind === "web" && activeTarget.url === shortcut.url;
          return (
            <Link
              key={shortcut.id}
              to={workspaceWebAppRoute(shortcut)}
              aria-current={isActive ? "page" : undefined}
              className={cn(
                NAV_LINK_CLASS,
                "whitespace-nowrap",
                isActive && ACTIVE_NAV_CLASS,
              )}
            >
              <GlobeIcon className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{shortcut.name}</span>
            </Link>
          );
        })}
      </nav>
    </aside>
  );
}
