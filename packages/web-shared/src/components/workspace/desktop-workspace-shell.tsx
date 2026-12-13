import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
  type SVGProps,
} from "react";
import {
  Link,
  Outlet,
  useLocation,
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import {
  GlobeIcon,
  LayersIcon,
  Maximize2Icon,
  MenuIcon,
  PanelLeftOpenIcon,
  SearchIcon,
  SparklesIcon,
} from "lucide-react";
import {
  BrowserStoreProvider,
  setAppMode,
} from "@/components/browser/browser-store";
import { useElectronTitleBar } from "@/components/electron-title-bar";
import { DESKTOP_TITLE_BAR_HEIGHT } from "@/core/workspace/window-chrome";
import { useEngines } from "@/core/engines/api";
import { useWorkspaceFocusView } from "@/core/settings/workspace-view-mode";
import { hubCopy } from "@/core/i18n/locales/hub";
import { desktopDockCopy } from "@/core/i18n/locales/desktop-dock";
import { getAppearanceThemeCopy } from "@/core/i18n/locales/appearance-theme";
import { roomActionCopy } from "@/core/i18n/locales/room-actions";
import { workbenchCopy } from "@/core/i18n/locales/workbench";
import { BrandLoadingPanel } from "@/components/brand/brand-progress";
import { usePersonalApps } from "@/components/store/use-personal-apps";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useI18n } from "@/core/i18n/hooks";
import { currentActorScope } from "@/core/auth/api";
import { useActiveAgentId } from "@/core/agents/active";
import { moduleById } from "@/core/modules/catalog";
import { moduleMatchesLocation } from "@/core/modules/module-routing";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";
import { getWorkbenchStatusBar } from "@/core/workspace/host-extensions";
import {
  useWorkspaceWebShortcuts,
  WORKBENCH_BUILTIN_APPS,
  workspaceWebAppRoute,
} from "@/core/workbench/apps";
import { useWorkbenchAvailabilitySync } from "@/core/workbench/availability";
import { useWorkbenchPackages } from "@/core/workbench/use-workbench-packages";
import { BROWSER_WORKSPACE_ROUTE } from "@/core/workspace/sidebar-routing";
import {
  readDesktopSidebarOpen,
  saveDesktopSidebarOpen,
} from "@/core/workspace/desktop-sidebar-preference";
import {
  DESKTOP_PIN_KEY,
  desktopCopy,
  parseDesktopPins,
  toggleDesktopPin,
} from "@/core/workspace/desktop-navigation";
import {
  closeDesktopTab,
  openDesktopTab,
  resolveDockTabFromRoute,
  useDesktopDockTabs,
  type DesktopDockTab,
} from "@/core/workspace/desktop-tabs";
import { stringAt } from "@/core/utils/guards";
import { cn } from "@/lib/utils";
import { MODULE_ICONS, WORKBENCH_APP_ICONS } from "./module-icons";
import {
  RailAppearanceIcon,
  RailAssistantIcon,
  RailAutomationIcon,
  RailChatIcon,
  RailDevicesIcon,
  RailHubIcon,
  RailKnowledgeIcon,
  RailObservabilityIcon,
  RailOrganizationsIcon,
  RailSearchIcon,
  RailWorkbenchIcon,
} from "./rail-icons";
import {
  isKnowledgeApplication,
  isMainConversationRoute,
  useConversationHomeRoute,
} from "@/core/workspace/knowledge-application";
import {
  isWorkbenchApplication,
  useLastWorkbenchRoute,
  WORKBENCH_HOME_ROUTE,
} from "@/core/workspace/workbench-application";
import {
  DesktopRailDock,
  type DockShortcutEntry,
} from "./desktop-rail-dock";
import { AgentFooter } from "./sidebar-footer";
import { AppearanceQuickDialog } from "./appearance/appearance-quick-dialog";
import { DesktopShellBackdrop } from "./appearance/desktop-shell-backdrop";
import { WorkspaceSurfaceSwitch } from "./workspace-surface-switch";
import {
  DesktopShellContext,
  DesktopSidebarState,
  DesktopToolbarTarget,
} from "./desktop-shell-context";
import {
  useEchoDesktopWindowChrome,
  useWorkspaceWindowPromote,
} from "./embedded-window-bridge";

const CommandPalette = lazy(() =>
  import("./command-palette").then((m) => ({ default: m.CommandPalette })),
);
const OnboardingGuide = lazy(() =>
  import("./onboarding").then((m) => ({ default: m.OnboardingGuide })),
);

type CoreEntry = {
  id: string;
  to: string;
  label: string;
  icon: ComponentType<SVGProps<SVGSVGElement>>;
  active: boolean;
};

// This route parent stays mounted while its content changes. In particular,
// navigation buttons never belong to either of the two changing surfaces.
export function DesktopWorkspaceShell({
  embeddedInWindow = false,
}: {
  embeddedInWindow?: boolean;
} = {}) {
  const [params] = useSearchParams();
  const embedded = params.get("embedded");
  const actor = currentActorScope();
  if (embedded === "design" || embedded === "app") return <Outlet />;
  return (
    <DesktopShellContext.Provider value={true}>
      <DesktopFrame
        key={actor}
        actor={actor}
        embeddedInWindow={embeddedInWindow}
      />
    </DesktopShellContext.Provider>
  );
}

function DesktopFrame({
  actor,
  embeddedInWindow,
}: {
  actor: string;
  embeddedInWindow: boolean;
}) {
  const navigate = useNavigate();
  const [toolbarTarget, setToolbarTarget] = useState<HTMLDivElement | null>(
    null,
  );
  const [sidebarOpen, setSidebarOpen] = useState(readDesktopSidebarOpen);
  const shellRef = useRef<HTMLDivElement>(null);
  const autoCollapsedSidebarRef = useRef(false);
  const updateSidebarOpen = useCallback(
    (open: boolean, options?: { persist?: boolean }) => {
      autoCollapsedSidebarRef.current = false;
      if (options?.persist !== false) {
        saveDesktopSidebarOpen(open);
      }
      setSidebarOpen(open);
    },
    [],
  );
  const { t, locale } = useI18n();
  const { focusView, toggleFocusView } = useWorkspaceFocusView();
  const focusCopy = roomActionCopy(locale);
  const copy = desktopCopy(locale);
  const appearanceCopy = getAppearanceThemeCopy(locale);
  const dockCopy = desktopDockCopy(locale);
  const wbCopy = workbenchCopy(locale);
  const hubAppsCopy = hubCopy(locale).apps;
  const enginesQuery = useEngines(true);
  const hubUpdateCount =
    enginesQuery.data?.engines.filter(
      (engine) =>
        engine.supported &&
        engine.update_available &&
        engine.state !== "installing" &&
        engine.state !== "pending_activation",
    ).length ?? 0;
  const { pathname, search } = useLocation();
  const echoDesktopOwnsChrome = useEchoDesktopWindowChrome();
  const promoteToWorkbench = useWorkspaceWindowPromote();
  const [paletteOpenSignal, setPaletteOpenSignal] = useState(0);
  const inDesktopWindow = embeddedInWindow || echoDesktopOwnsChrome;
  useEffect(() => {
    if (!inDesktopWindow || typeof ResizeObserver === "undefined") return;
    const node = shellRef.current;
    if (!node) return;
    const applyWidth = (width: number) => {
      if (width <= 0) return;
      if (width < 860) {
        if (!autoCollapsedSidebarRef.current) {
          autoCollapsedSidebarRef.current = true;
          setSidebarOpen(false);
        }
      } else if (width >= 920 && autoCollapsedSidebarRef.current) {
        autoCollapsedSidebarRef.current = false;
        setSidebarOpen(readDesktopSidebarOpen());
      }
    };
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? node.clientWidth;
      applyWidth(width);
    });
    observer.observe(node);
    applyWidth(node.clientWidth);
    return () => observer.disconnect();
  }, [inDesktopWindow]);
  const brandLabel =
    typeof document !== "undefined" &&
    document.documentElement.dataset.echoBrand === "ECHO OS"
      ? "Echo OS"
      : "Echo AI";
  const WorkbenchStatusBar = getWorkbenchStatusBar();
  const activeAgentId = useActiveAgentId() ?? "general";
  const conversationReturn = useConversationHomeRoute();
  const conversationNavigation = isMainConversationRoute(pathname);
  const {
    contentTopInset,
    controlsSafeInset,
    controlsSide,
    integratedToolbar,
  } = useElectronTitleBar();
  const effectiveContentTopInset = inDesktopWindow ? "0px" : contentTopInset;
  const effectiveIntegratedToolbar = !inDesktopWindow && integratedToolbar;
  useWorkbenchAvailabilitySync();
  const packages = useWorkbenchPackages(true);
  const personalCatalog = usePersonalApps(true);
  const webShortcuts = useWorkspaceWebShortcuts();
  const openTabs = useDesktopDockTabs();
  const lastWorkbenchRoute = useLastWorkbenchRoute();

  const pinKey = `${DESKTOP_PIN_KEY}:${actor}`;
  const [pins, setPins] = useState(() => {
    try {
      return parseDesktopPins(localStorage.getItem(pinKey));
    } catch {
      return parseDesktopPins(null);
    }
  });
  const [more, setMore] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const browser =
    pathname === BROWSER_WORKSPACE_ROUTE || pathname === "/workspace/browser";
  useEffect(() => {
    try {
      setAppMode(browser ? "browser" : "workspace");
    } catch {
      /* Storage may be restricted. */
    }
  }, [browser]);
  useLayoutEffect(() => {
    // Close before the new surface paints, never after its first interaction.
    setMore(false);
  }, [pathname, search]);
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === pinKey) setPins(parseDesktopPins(event.newValue));
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [pinKey]);

  const personalAppNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const entry of personalCatalog.data?.apps ?? []) {
      const id = entry.id || entry.app?.id;
      const name = entry.app?.name;
      if (id && name) map.set(id, name);
    }
    return map;
  }, [personalCatalog.data?.apps]);

  const resolvedRouteTab = useMemo(
    () =>
      resolveDockTabFromRoute(pathname, search, webShortcuts, personalAppNames),
    [pathname, personalAppNames, search, webShortcuts],
  );

  const suppressingTabIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (!resolvedRouteTab) {
      suppressingTabIdRef.current = null;
      return;
    }
    if (suppressingTabIdRef.current === resolvedRouteTab.id) {
      return;
    }
    suppressingTabIdRef.current = null;
    openDesktopTab(resolvedRouteTab);
  }, [resolvedRouteTab]);

  const handleCloseTab = useCallback(
    (tab: DesktopDockTab, isActive: boolean) => {
      if (isActive) {
        suppressingTabIdRef.current = tab.id;
      }
      const nextRoute = closeDesktopTab(tab.id);
      if (isActive) {
        void navigate(
          preserveWorkbenchPresentation(
            nextRoute ?? WORKBENCH_HOME_ROUTE,
            search,
          ),
          { replace: true },
        );
      }
    },
    [navigate, search],
  );

  const isOrgAgentCreation =
    pathname === "/workspace/agents/new" &&
    new URLSearchParams(search).get("return") !== "hud";

  // Lower-zone customizable entries (never repeats the 5 permanent top core icons)
  const customEntries = useMemo<DockShortcutEntry[]>(() => {
    const urlParam = new URLSearchParams(search).get("url");
    const shortcutItems: DockShortcutEntry[] = [
      {
        id: "local-knowledge",
        to: preserveWorkbenchPresentation("/workspace/storage", search),
        label: copy.knowledge,
        icon: RailKnowledgeIcon,
        group: "shortcut",
        active: isKnowledgeApplication(pathname),
      },
      {
        id: "observability",
        to: preserveWorkbenchPresentation("/workspace/observability", search),
        label: copy.activity,
        icon: RailObservabilityIcon,
        group: "shortcut",
        active: pathname === "/workspace/observability",
      },
      {
        id: "automation",
        to: preserveWorkbenchPresentation(
          "/workspace/intelligence?surface=chat",
          search,
        ),
        label: t.sidebar.navIntelligence,
        icon: RailAutomationIcon,
        group: "shortcut",
        active:
          pathname === "/workspace/intelligence" ||
          pathname.startsWith("/workspace/intelligence/"),
      },
    ];

    const workbenchItems: DockShortcutEntry[] = WORKBENCH_BUILTIN_APPS.filter(
      (app) =>
        app.delivery === "core" ||
        (Boolean(app.packageId) && packages.installedSet.has(app.packageId!)),
    ).map((app) => ({
      id: `wb:${app.id}`,
      to: preserveWorkbenchPresentation(app.workspaceRoute, search),
      label: wbCopy.localizedApps[app.id]?.name ?? app.name,
      icon: WORKBENCH_APP_ICONS[app.icon],
      group: "workbench",
      active:
        pathname === app.workspaceRoute ||
        pathname.startsWith(`${app.workspaceRoute}/`),
    }));

    const webItems: DockShortcutEntry[] = webShortcuts.map((shortcut) => ({
      id: shortcut.id,
      to: preserveWorkbenchPresentation(workspaceWebAppRoute(shortcut), search),
      label: shortcut.name,
      icon: GlobeIcon,
      group: "web",
      active: pathname === "/workspace/web-app" && urlParam === shortcut.url,
    }));

    return [...shortcutItems, ...workbenchItems, ...webItems];
  }, [
    copy.activity,
    copy.knowledge,
    packages.installedSet,
    pathname,
    search,
    t.sidebar.navIntelligence,
    wbCopy.localizedApps,
    webShortcuts,
  ]);

  const activeDockTabId = resolvedRouteTab?.id ?? null;
  const openTabIds = useMemo(
    () => new Set(openTabs.map((tab) => tab.id)),
    [openTabs],
  );
  const hasActiveLowerItem =
    Boolean(activeDockTabId && openTabIds.has(activeDockTabId)) ||
    pins.some((id) => customEntries.find((entry) => entry.id === id)?.active);
  const sidebarStateValue = useMemo(
    () => ({ open: sidebarOpen, setOpen: updateSidebarOpen }),
    [sidebarOpen, updateSidebarOpen],
  );

  const hrModule = moduleById("hr");
  const assistantModule = moduleById("assistant");

  const coreEntries: CoreEntry[] = [
    {
      id: "chat",
      to: preserveWorkbenchPresentation(conversationReturn, search),
      label: copy.chats,
      icon: RailChatIcon,
      active: isMainConversationRoute(pathname),
    },
    {
      id: "workbench",
      to: preserveWorkbenchPresentation(
        isWorkbenchApplication(pathname) && !hasActiveLowerItem
          ? WORKBENCH_HOME_ROUTE
          : lastWorkbenchRoute,
        search,
      ),
      label: copy.workbench,
      icon: RailWorkbenchIcon,
      active: isWorkbenchApplication(pathname) && !hasActiveLowerItem,
    },
    {
      id: "hr",
      to: preserveWorkbenchPresentation(
        hrModule?.to ?? "/workspace/agents?surface=chat",
        search,
      ),
      label: stringAt(t.sidebar, hrModule?.labelKey ?? "navHR") ?? "HUB",
      icon: MODULE_ICONS.hr ?? RailHubIcon,
      active:
        !isOrgAgentCreation &&
        Boolean(hrModule && moduleMatchesLocation(hrModule, pathname, search)),
    },
    {
      id: "assistant",
      to: preserveWorkbenchPresentation(
        assistantModule?.to ?? "/workspace/realtime/echo-assistant?agent=echo",
        search,
      ),
      label:
        stringAt(t.sidebar, assistantModule?.labelKey ?? "navAssistant") ??
        "Assistant",
      icon: MODULE_ICONS.assistant ?? RailAssistantIcon,
      active:
        pathname.startsWith("/workspace/realtime/echo-assistant") &&
        new URLSearchParams(search).get("agent") === "echo",
    },
    {
      id: "organizations",
      to: preserveWorkbenchPresentation("/workspace/organizations", search),
      label: copy.organizations,
      icon: RailOrganizationsIcon,
      active:
        pathname.startsWith("/workspace/organizations") ||
        pathname.startsWith("/workspace/team") ||
        isOrgAgentCreation,
    },
  ];

  const devices: CoreEntry = {
    id: "devices",
    to: preserveWorkbenchPresentation("/workspace/devices", search),
    label: copy.devices,
    icon: RailDevicesIcon,
    active: pathname.startsWith("/workspace/devices"),
  };

  const savePins = (next: string[]) => {
    setPins(next);
    try {
      localStorage.setItem(pinKey, JSON.stringify(next));
    } catch {
      /* Private mode still supports this session. */
    }
  };
  const togglePin = (id: string) => savePins(toggleDesktopPin(pins, id));

  const railLink = (entry: CoreEntry) => {
    const badgeCount = entry.id === "hr" ? hubUpdateCount : 0;
    const tooltipText =
      badgeCount > 0
        ? `${entry.label} · ${hubAppsCopy.updatesTooltip(badgeCount)}`
        : entry.label;
    return (
      <Tooltip key={entry.id}>
        <TooltipTrigger asChild>
          <Link
            to={entry.to}
            className="desktop-rail-button relative"
            data-desktop-app={entry.id}
            aria-label={entry.label}
            aria-current={entry.active ? "page" : undefined}
          >
            <entry.icon />
            {badgeCount > 0 ? (
              <span
                data-testid="hub-rail-update-badge"
                aria-hidden="true"
                className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-micro font-semibold leading-none text-primary-foreground ring-2 ring-[var(--desktop-ground)]"
              >
                {badgeCount}
              </span>
            ) : null}
          </Link>
        </TooltipTrigger>
        <TooltipContent side="right" sideOffset={10}>{tooltipText}</TooltipContent>
      </Tooltip>
    );
  };

  return (
    <DesktopSidebarState.Provider value={sidebarStateValue}>
      <BrowserStoreProvider>
        <TooltipProvider delayDuration={250}>
          <div
            ref={shellRef}
            className="desktop-workspace-shell"
            data-testid="desktop-workspace-shell"
            data-workspace-mode={focusView ? "focus" : "team"}
            data-embedded-window={inDesktopWindow ? "true" : undefined}
            style={{ paddingTop: effectiveContentTopInset }}
          >
            <DesktopShellBackdrop />
            <header
              className="desktop-toolbar"
              aria-label={brandLabel}
              data-surface={browser ? "browser" : "agent"}
              data-window-toolbar={
                effectiveIntegratedToolbar ? controlsSide : undefined
              }
              style={
                inDesktopWindow
                  ? { paddingLeft: "72px" }
                  : effectiveIntegratedToolbar
                    ? {
                        height: DESKTOP_TITLE_BAR_HEIGHT,
                        minHeight: DESKTOP_TITLE_BAR_HEIGHT,
                        paddingLeft:
                          controlsSide === "left"
                            ? `calc(12px + ${controlsSafeInset})`
                            : undefined,
                        paddingRight:
                          controlsSide === "right"
                            ? `calc(12px + ${controlsSafeInset})`
                            : undefined,
                      }
                    : undefined
              }
            >
              <WorkspaceSurfaceSwitch active={browser ? "browser" : "agent"} />
              <div
                className="desktop-toolbar-slot"
                ref={setToolbarTarget}
                hidden={!browser}
              />
              {conversationNavigation && !sidebarOpen && (
                <button
                  type="button"
                  className="desktop-sidebar-reopen"
                  aria-label={t.sidebar.expandSidebar}
                  title={t.sidebar.expandSidebar}
                  aria-expanded={false}
                  onClick={() => updateSidebarOpen(true)}
                >
                  <PanelLeftOpenIcon className="size-4" />
                </button>
              )}
              <button
                className={cn(
                  "desktop-mobile-menu",
                  !conversationNavigation && "invisible",
                )}
                aria-label={copy.navigation}
                onClick={() =>
                  window.dispatchEvent(new Event("echo:desktop-sidebar"))
                }
              >
                <MenuIcon className="size-[18px]" />
              </button>
              <button
                type="button"
                className="desktop-search"
                onClick={() => setPaletteOpenSignal((n) => n + 1)}
                aria-label={copy.search}
              >
                <SearchIcon className="size-3.5" />
                <span>{copy.search}</span>
                <kbd>{inDesktopWindow ? "Ctrl Shift P" : "Ctrl K"}</kbd>
              </button>
              {!browser && inDesktopWindow && promoteToWorkbench ? (
                <div className="ml-auto flex shrink-0 items-center">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        data-testid="desktop-window-promote-workbench"
                        aria-label="全屏工作台"
                        onClick={promoteToWorkbench}
                        className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition hover:bg-foreground/[0.06] hover:text-foreground"
                      >
                        <Maximize2Icon className="size-3.5" />
                        <span className="hidden sm:inline">全屏工作台</span>
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="bottom" sideOffset={8}>
                      切换到全屏工作台
                    </TooltipContent>
                  </Tooltip>
                </div>
              ) : null}
              {!browser && WorkbenchStatusBar ? (
                <div className="ml-auto flex shrink-0 items-center">
                  <WorkbenchStatusBar
                    embeddedInWindow={inDesktopWindow}
                    activeAgentId={activeAgentId}
                    currentSearch={search}
                    variant="toolbar"
                  />
                </div>
              ) : null}
            </header>
            <div className="desktop-body">
              <nav className="desktop-app-rail" aria-label={copy.apps}>
                {/* Upper Permanent Core Zone */}
                <div
                  className="desktop-rail-core"
                  data-testid="desktop-rail-core"
                >
                  {(focusView
                    ? coreEntries.filter(
                        (entry) =>
                          entry.id === "chat" ||
                          entry.id === "assistant" ||
                          entry.id === "workbench" ||
                          entry.active,
                      )
                    : coreEntries
                  ).map(railLink)}
                </div>

                {/* Divider + "..." + Lower Custom & File/Web Tab Dock */}
                {!focusView && (
                  <DesktopRailDock
                  moreOpen={more}
                  onMoreOpenChange={setMore}
                  moreLabel={copy.more}
                  closeLabel={copy.close}
                  pinLabel={copy.pin}
                  unpinLabel={copy.unpin}
                  pinHint={copy.pinHint}
                  contentTopInset={effectiveContentTopInset}
                  pins={pins}
                  onTogglePin={togglePin}
                  customEntries={customEntries}
                  groupTitles={{
                    shortcut: dockCopy.pinnedAppsGroup,
                    workbench: dockCopy.workbenchAppsGroup,
                    web: dockCopy.savedWebGroup,
                  }}
                  openTabs={openTabs}
                  activeTabId={activeDockTabId}
                  onCloseTab={handleCloseTab}
                  onBeforeActivateTab={() => {
                    suppressingTabIdRef.current = null;
                  }}
                />
                )}

                {/* Bottom Utility Zone */}
                <div className="desktop-rail-bottom">
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        data-testid="desktop-focus-mode-toggle"
                        className={cn(
                          "desktop-rail-button",
                          focusView && "text-primary bg-primary/12",
                        )}
                        aria-pressed={focusView}
                        aria-label={focusView ? focusCopy.restore : focusCopy.simplify}
                        onClick={toggleFocusView}
                      >
                        {focusView ? (
                          <SparklesIcon className="size-[18px]" aria-hidden="true" />
                        ) : (
                          <LayersIcon className="size-[18px]" aria-hidden="true" />
                        )}
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="right" sideOffset={10}>
                      {`${focusView ? focusCopy.focus : focusCopy.full} · ${focusView ? focusCopy.restore : focusCopy.simplify}`}
                    </TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        data-testid="desktop-theme-trigger"
                        className="desktop-rail-button"
                        aria-label={appearanceCopy.quickTriggerLabel}
                        onClick={() => setAppearanceOpen(true)}
                      >
                        <RailAppearanceIcon />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="right" sideOffset={10}>
                      {appearanceCopy.quickTriggerLabel}
                    </TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        className="desktop-rail-button desktop-rail-search"
                        aria-label={
                          inDesktopWindow
                            ? `${copy.search} · Ctrl Shift P`
                            : `${copy.search} · Ctrl K`
                        }
                        onClick={() => setPaletteOpenSignal((n) => n + 1)}
                      >
                        <RailSearchIcon />
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="right" sideOffset={10}>
                      {inDesktopWindow
                        ? `${copy.search} · Ctrl Shift P`
                        : `${copy.search} · Ctrl K`}
                    </TooltipContent>
                  </Tooltip>
                  {railLink(devices)}
                  <AgentFooter variant="rail" />
                </div>
              </nav>
              <div className="desktop-surface">
                <Suspense
                  fallback={
                    <BrandLoadingPanel
                      label={t.common.loading}
                      className="h-full"
                    />
                  }
                >
                  <DesktopToolbarTarget.Provider value={toolbarTarget}>
                    <Outlet />
                  </DesktopToolbarTarget.Provider>
                </Suspense>
              </div>
            </div>
            <Suspense fallback={null}>
              <CommandPalette
                embeddedInWindow={inDesktopWindow}
                openSignal={paletteOpenSignal}
              />
              <OnboardingGuide autoOpen={false} />
            </Suspense>
            <AppearanceQuickDialog
              open={appearanceOpen}
              onOpenChange={setAppearanceOpen}
            />
          </div>
        </TooltipProvider>
      </BrowserStoreProvider>
    </DesktopSidebarState.Provider>
  );
}
