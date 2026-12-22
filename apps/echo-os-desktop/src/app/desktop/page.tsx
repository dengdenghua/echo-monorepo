import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { useModuleAvailabilitySnapshot } from "@/core/modules/enabled-modules";
import { useWorkbenchAvailabilitySync } from "@/core/workbench/availability";
import { authReturnToFromSearch } from "@/core/auth/return-to";
import { chooseShellMode } from "@/core/router/shell-mode";
import { normalizeWorkspaceRoute } from "@/core/router/desktop-workspace-route";
import { useDesktopAuthSession } from "@/appliance/use-desktop-auth-session";
import { currentActorId } from "@/core/auth/api";
import { cn } from "@/lib/utils";
import { useAuth } from "@/providers/AuthProvider";
import {
  desktopWallpaperFrame,
  wallpaperBrightness,
  DesktopWallpaperToneContext,
  DesktopWallpaperVariantContext,
  desktopWallpaperSources,
} from "@/appliance/desktop-wallpaper";
import {
  DESKTOP_WALLPAPER_LABELS,
  useDesktopAppearance,
} from "@/appliance/use-desktop-appearance";
import { useLiquidGlassPointer } from "@/appliance/use-liquid-glass-pointer";
import { useSystemControls } from "@/appliance/use-system-controls";
import { useSystemUpdates } from "@/appliance/use-system-updates";
import { useDesktopOverlays } from "@/appliance/use-desktop-overlays";
import { MacNativeLiquidGlass } from "@/appliance/native-liquid-glass";
import {
  hasDeviceOperatorAccess,
  type ApplianceAuthStatus,
} from "@/appliance/auth";
import { useAgentDesktopHealth } from "@/appliance/agent-health";
import { ApplianceSessionGate } from "@/appliance/login";
import { useEchoTaskProjection } from "@/appliance/task-space";
import "../../styles/echo-atmosphere.css";
import { MacDesktopWallpaperArtwork } from "@/appliance/shell/mac-app-icon";
import { SuperDeviceHandoffBanner } from "@/appliance/super-device-handoff-banner";
import {
  buildOrderedDesktopShellApps,
  CORE_DOCK_APP_ROUTES,
  DESKTOP_APPS,
  filterVisibleDesktopApps,
  IS_NATIVE_DESKTOP,
  OPERATOR_ONLY_APP_ROUTES,
  shouldOpenDesktopAppDirectly,
  shouldShowActivityMonitorApp,
  shouldShowDecisionInboxApp,
} from "./desktop-apps-registry";
import {
  DesktopLoginGate,
  DesktopOwnerLoginGate,
  usesDesktopOwnerLogin,
} from "./desktop-login-gate";
import { useDesktopMode } from "./use-desktop-mode";
import { useDesktopAgents, useDesktopShellApps } from "./use-desktop-shell-apps";
import { useDesktopApprovals } from "./use-desktop-approvals";
import { useDesktopNotifications } from "./use-desktop-notifications";
import { useDesktopSuggestions } from "./use-desktop-suggestions";
import { useDesktopOrganizerState } from "./use-desktop-organizer-state";
import { useDesktopWindowActions } from "./use-desktop-window-actions";
import { useDesktopAppLauncher } from "./use-desktop-app-launcher";
import { useDesktopShortcuts } from "./use-desktop-shortcuts";
import { useDesktopSpotlight } from "./use-desktop-spotlight";
import { useDesktopIntentRunner } from "./use-desktop-intent-runner";
import { DesktopMenuBarSection } from "./desktop-menubar-section";
import { DesktopIntentStage } from "./desktop-intent-stage";
import { DesktopOrganizerDrawer } from "./desktop-organizer-drawer";
import { DesktopDockSection } from "./desktop-dock-section";
import { DesktopWindowLayer } from "./desktop-window-layer";
import { DesktopOverlays } from "./desktop-overlays";

export {
  buildOrderedDesktopShellApps,
  CORE_DOCK_APP_ROUTES,
  DESKTOP_APPS,
  filterVisibleDesktopApps,
  OPERATOR_ONLY_APP_ROUTES,
  shouldOpenDesktopAppDirectly,
  shouldShowActivityMonitorApp,
  shouldShowDecisionInboxApp,
};

const MacLiquidGlassOptics = lazy(() =>
  import("@/appliance/liquid-glass-optics").then((m) => ({
    default: m.MacLiquidGlassOptics,
  })),
);
const MacLiquidGlassWebGL = lazy(() =>
  import("@/appliance/liquid-glass-webgl").then((m) => ({
    default: m.MacLiquidGlassWebGL,
  })),
);
const EdgeSuperHubDrawer = lazy(() =>
  import("@/appliance/edge-superhub-drawer").then((m) => ({
    default: m.EdgeSuperHubDrawer,
  })),
);
const UniversalEdgeControl = lazy(() =>
  import("@/appliance/universal-edge-control").then((m) => ({
    default: m.UniversalEdgeControl,
  })),
);

type AuthSnapshot = ReturnType<typeof useAuth>;

interface AuthenticatedDesktopShellProps {
  authStatus: AuthSnapshot["authStatus"];
  authError: AuthSnapshot["authError"];
  user: AuthSnapshot["user"];
  isAuthenticated: AuthSnapshot["isAuthenticated"];
  authLoading: AuthSnapshot["isLoading"];
  logoutSession: AuthSnapshot["logout"];
  applianceAuthRequired: boolean | null;
  applianceRole: ApplianceAuthStatus["role"];
  onSignedOut: () => void;
}

function AuthenticatedDesktopShell({
  authStatus,
  authError,
  user,
  isAuthenticated,
  authLoading,
  logoutSession,
  applianceAuthRequired,
  applianceRole,
  onSignedOut,
}: AuthenticatedDesktopShellProps) {
  const navigate = useNavigate();
  const [desktopSearchParams] = useSearchParams();
  const isTvPreview = desktopSearchParams.get("tv_preview") === "1";
  const overlays = useDesktopOverlays();
  const [launchpadMounted, setLaunchpadMounted] = useState(
    overlays.launchpadOpen,
  );
  useEffect(() => {
    if (overlays.launchpadOpen) setLaunchpadMounted(true);
  }, [overlays.launchpadOpen]);

  // Electron 外壳:桌面透明穿透模式(显示真实系统桌面);
  // 非 Electron(浏览器 / NAS)则铺自有极光壁纸。
  const isElectronShell =
    typeof window !== "undefined" && !!window.echo?.isElectron;

  const isDeviceOperator = hasDeviceOperatorAccess(
    applianceAuthRequired,
    true,
    applianceRole,
  );
  // 挂载 AuthenticatedDesktopShell 时系统会话已通过校验。
  useWorkbenchAvailabilitySync(true);
  const workbenchAvailability = useModuleAvailabilitySnapshot();
  const visibleDesktopApps = useMemo(
    () => filterVisibleDesktopApps(isDeviceOperator, workbenchAvailability),
    [isDeviceOperator, workbenchAvailability],
  );
  const agentDesktopHealth = useAgentDesktopHealth(true);
  const taskProjectionState = useEchoTaskProjection(true);
  const {
    projection: taskProjection,
    error: taskProjectionError,
    refresh: refreshTaskProjection,
  } = taskProjectionState;

  const actor = currentActorId(user);
  const {
    desktopMode,
    setDesktopMode,
    focusMode,
    setFocusMode,
    toggleFocusMode,
    handleToggleDesktopMode,
  } = useDesktopMode({ actor, taskProjection });

  const organizerState = useDesktopOrganizerState();

  const windowActions = useDesktopWindowActions({
    actor,
    desktopMode,
    setDesktopMode,
    setFocusMode,
    authLoading,
    authError,
    authStatusEnabled: authStatus?.enabled,
    isAuthenticated,
    trashCount: organizerState.trashEntries.length,
  });

  const appearance = useDesktopAppearance();
  const {
    theme: desktopTheme,
    setTheme: handleSelectDesktopTheme,
    toggleTheme: handleToggleDesktopTheme,
    liquidGlassStyle,
    liquidGlassIntensity,
    liquidGlassTuning,
    wallpaper,
    adaptiveAccent,
    cycleWallpaper: cycleWallpaperAppearance,
    liquidGlassVariables,
    liquidGlassUsesNativeDefaults,
  } = appearance;

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.dataset.echoDesktopTheme = desktopTheme;
    return () => {
      delete document.documentElement.dataset.echoDesktopTheme;
    };
  }, [desktopTheme]);
  const liquidGlassPointer = useLiquidGlassPointer();

  const systemControlsState = useSystemControls({
    webLogout: async () => {
      await logoutSession();
      onSignedOut();
      toast.success("已退出登录");
    },
    closeTransientPanels: () => {
      overlays.closeTransient();
    },
  });

  const desktopAgents = useDesktopAgents();
  const suggestionsState = useDesktopSuggestions({
    actor,
    isDeviceOperator,
    taskProjection,
    desktopAgents,
    trashCount: organizerState.trashEntries.length,
  });

  const appLauncher = useDesktopAppLauncher({
    isDeviceOperator,
    isElectronShell,
    workbenchAvailability,
    systemControls: systemControlsState.systemControls,
    windows: windowActions.windows,
    openWindow: windowActions.openWindow,
    closeWindow: windowActions.closeWindow,
    openWorkspace: windowActions.openWorkspace,
    openBrowser: windowActions.openBrowser,
    setOverlay: overlays.setOverlay,
    toggleOverlay: overlays.toggleOverlay,
    setPhotosOpen: windowActions.setPhotosOpen,
    setFileManagerOpen: windowActions.setFileManagerOpen,
    setDesktopDrawerOpen: organizerState.setDesktopDrawerOpen,
    setStorageCenterOpen: windowActions.setStorageCenterOpen,
    setDeviceLinkOpen: windowActions.setDeviceLinkOpen,
    setDeviceLinkIntent: windowActions.setDeviceLinkIntent,
    setHubOpen: windowActions.setHubOpen,
    setAccountSecurityOpen: windowActions.setAccountSecurityOpen,
    browserOpen: windowActions.browserOpen,
    photosOpen: windowActions.photosOpen,
    storageCenterOpen: windowActions.storageCenterOpen,
    deviceLinkOpen: windowActions.deviceLinkOpen,
    hubOpen: windowActions.hubOpen,
    accountSecurityOpen: windowActions.accountSecurityOpen,
    relayContextToWorkbench: windowActions.relayContextToWorkbench,
    recordDesktopContext: suggestionsState.recordDesktopContext,
  });

  const systemUpdatesState = useSystemUpdates({
    surfaceOpen:
      overlays.aboutOpen ||
      (windowActions.accountSecurityOpen &&
        appLauncher.accountSecuritySection === "general"),
  });

  const approvals = useDesktopApprovals({
    isDeviceOperator,
    taskProjection,
    refreshTaskProjection,
    openTaskSpace: windowActions.openTaskSpace,
    desktopAgents,
  });

  const { macShellApps, desktopShortcuts } = useDesktopShellApps({
    visibleDesktopApps,
    activeTaskCount: approvals.activeTaskCount,
    decidableApprovalCount: approvals.decidableApprovalCount,
    fileManagerOpen: windowActions.fileManagerOpen,
    taskSpaceOpen: windowActions.taskSpaceOpen,
    setTaskSpaceOpen: windowActions.setTaskSpaceOpen,
    decisionInboxOpen: windowActions.decisionInboxOpen,
    setDecisionInboxOpen: windowActions.setDecisionInboxOpen,
    showWidget: windowActions.showWidget,
    setShowWidget: windowActions.setShowWidget,
    isDesktopAppRunning: appLauncher.isDesktopAppRunning,
    chooseAppPresentation: appLauncher.chooseAppPresentation,
    openFinder: appLauncher.openFinder,
    appStoreApp: appLauncher.appStoreApp,
    libraryApplianceApps: appLauncher.libraryApplianceApps,
    openApplianceApp: appLauncher.openApplianceApp,
    nativeApps: appLauncher.nativeApps,
    nativeWindows: appLauncher.nativeWindows,
    openNativeApp: appLauncher.openNativeApp,
    nativeFileManagerApp: appLauncher.nativeFileManagerApp,
  });

  const notificationsState = useDesktopNotifications({
    notificationsOpen: overlays.notificationsOpen,
    taskProjection,
    waitingApprovalCount: approvals.waitingApprovalCount,
    desktopAgents,
    serviceHealth: suggestionsState.serviceHealth,
    incomingTvHandoffs: suggestionsState.incomingTvHandoffs,
    openTaskSpace: windowActions.openTaskSpace,
    relayContextToWorkbench: windowActions.relayContextToWorkbench,
    handleDismissTvHandoff: suggestionsState.handleDismissTvHandoff,
  });

  const shortcuts = useDesktopShortcuts({
    desktopMode,
    focusedWin: windowActions.focusedWin,
    geometries: windowActions.geometries,
    spotlightOpen: overlays.spotlightOpen,
    setOverlay: overlays.setOverlay,
    closeTransient: overlays.closeTransient,
    openSpotlight: appLauncher.openSpotlight,
    toggleFocusMode,
    lockScreen: systemControlsState.lockScreen,
    restoreWindow: windowActions.restoreWindow,
    minimizeWindow: windowActions.minimizeWindow,
    closeWindow: windowActions.closeWindow,
    closeSystemAppRef: windowActions.closeSystemAppRef,
    buildWindowSwitcherItems: windowActions.buildWindowSwitcherItems,
    onSwitchSpaceByIndex: (idx) => {
      const target = windowActions.desktopSpaces.spaces[idx];
      if (target) {
        windowActions.desktopSpaces.switchSpace(target.id);
        toast.info(`已切换到 ${target.name}`);
      }
    },
  });

  const spotlight = useDesktopSpotlight({
    visibleDesktopApps,
    windows: windowActions.windows,
    minimized: windowActions.minimized,
    focusedWin: windowActions.focusedWin,
    windowStack: windowActions.windowStack,
    restoreWindow: windowActions.restoreWindow,
    setOverlay: overlays.setOverlay,
    chooseAppPresentation: appLauncher.chooseAppPresentation,
    openApp: appLauncher.openApp,
    openBrowser: windowActions.openBrowser,
    openFinder: appLauncher.openFinder,
    openTaskThread: windowActions.openTaskThread,
    setDesktopMode,
    applyOfficeLayoutPreset: windowActions.applyOfficeLayoutPreset,
    focusMode,
    toggleFocusMode,
    desktopTheme,
    handleToggleDesktopTheme,
    desktopAgents,
    taskProjection,
    spaces: windowActions.desktopSpaces.spaces,
    onCreateSpace: () => {
      const created = windowActions.desktopSpaces.createSpace();
      if (created) toast.info(`已创建 ${created.name}`);
    },
    onSwitchSpace: windowActions.desktopSpaces.switchSpace,
    onOpenGuardrails: () => appLauncher.openSystemSettingsSection("guardrails"),
    onOpenSettingsSection: (section) =>
      appLauncher.openSystemSettingsSection(section),
    onAutoTile: windowActions.autoTileActiveSpace,
  });

  const { openSpotlight } = appLauncher;
  useEffect(() => {
    const onShellOpenSpotlight = window.echo?.on?.("shell:open-spotlight", openSpotlight);
    return () => {
      onShellOpenSpotlight?.();
    };
  }, [openSpotlight]);

  const intentRunner = useDesktopIntentRunner({
    isDeviceOperator,
    taskProjection,
    refreshTaskProjection,
    ephemeralReadyTask: suggestionsState.ephemeralReadyTask,
    setEphemeralResultTask: suggestionsState.setEphemeralResultTask,
    setAmbientSuggestionStatus: suggestionsState.setAmbientSuggestionStatus,
    setDesktopMode,
    setOverlay: overlays.setOverlay,
    setPhotosOpen: windowActions.setPhotosOpen,
    setPhotoSearchRequest: windowActions.setPhotoSearchRequest,
    setHubOpen: windowActions.setHubOpen,
    setTaskSpaceOpen: windowActions.setTaskSpaceOpen,
    openWorkspace: windowActions.openWorkspace,
    openSystemSettingsSection: appLauncher.openSystemSettingsSection,
    openFinder: appLauncher.openFinder,
    openBrowser: windowActions.openBrowser,
    handleSelectDesktopTheme,
    applyOfficeLayoutPreset: windowActions.applyOfficeLayoutPreset,
    openApp: appLauncher.openApp,
  });

  const cycleWallpaper = () => {
    cycleWallpaperAppearance();
    organizerState.setDesktopMenu(null);
  };

  const wallpaperTone = desktopTheme === "theme-white" ? "snow" : "graphite";

  const frame = desktopWallpaperFrame(wallpaper, wallpaperTone, appearance.wallpaperPhase);

  const desktop = (
    <main
      aria-label="ECHO OS 桌面"
      data-tv-preview={isTvPreview ? "true" : undefined}
      data-wallpaper-phase={appearance.wallpaperPhase}
      data-wallpaper-frame={frame}
      data-wallpaper-brightness={wallpaperBrightness(frame, wallpaperTone, appearance.customWallpaper?.luminance)}
      className={cn(
        // Clip, never scroll: a scrollIntoView() inside a window must not
        // shift the whole desktop (overflow: hidden can be scrolled by script).
        "macos-desktop-root relative h-screen overflow-clip bg-transparent",
        desktopTheme,
        desktopTheme === "theme-white" ? "text-foreground" : "text-white dark",
        desktopMode === "pure" && "is-mode-pure",
        `mac-wallpaper-${wallpaper}`,
        `mac-liquid-${liquidGlassStyle}`,
      )}
      style={liquidGlassVariables}
      data-adaptive-accent={adaptiveAccent ? "true" : undefined}
      data-launchpad-open={overlays.launchpadOpen ? "true" : undefined}
      data-dock-autohide="true"
      data-desktop-authenticated={isAuthenticated ? "true" : undefined}
      data-liquid-intensity={liquidGlassIntensity}
      data-liquid-custom="true"
      data-liquid-tuning={liquidGlassUsesNativeDefaults ? "default" : "custom"}
      data-liquid-transparency={liquidGlassTuning.transparency}
      data-liquid-refraction={liquidGlassTuning.refraction}
      data-liquid-frost={liquidGlassTuning.frost}
      data-liquid-thickness={liquidGlassTuning.thickness}
      data-liquid-dispersion={liquidGlassTuning.dispersion}
      data-liquid-saturation={liquidGlassTuning.saturation}
      data-liquid-tint={liquidGlassTuning.tint}
      data-liquid-tint-strength={liquidGlassTuning.tintStrength}
      onPointerMove={liquidGlassPointer.onPointerMove}
      onWheel={shortcuts.handleDesktopWheel}
      onContextMenu={(event) => {
        const target = event.target;
        if (
          target instanceof Element &&
          target.closest("[data-desktop-interactive]")
        ) {
          return;
        }
        event.preventDefault();
        organizerState.setDesktopMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      <Suspense fallback={null}>
        <MacLiquidGlassOptics />
      </Suspense>
      {/* 桌面壁纸。原生 OS 桌面始终铺壁纸；母体寄生模式仅浏览器铺，
          Electron 叠加时不渲染以让真实系统桌面透过来。 */}
      {(IS_NATIVE_DESKTOP || !isElectronShell) && (
        <div aria-hidden className="desktop-wallpaper absolute inset-0 z-0">
          <MacDesktopWallpaperArtwork />
          {desktopMode === "pure" && <span className="echo-reading-light" />}
          {!isTvPreview && <span className="echo-forest-light" />}
        </div>
      )}
      <MacNativeLiquidGlass
        enabled={
          liquidGlassStyle === "crystal" &&
          liquidGlassUsesNativeDefaults &&
          wallpaperTone === "graphite"
        }
        wallpaper={frame}
      />
      <Suspense fallback={null}>
        <MacLiquidGlassWebGL
          wallpaperUrl={desktopWallpaperSources(wallpaperTone, wallpaper).url}
        />
      </Suspense>
      {/* 不在这里建立层叠上下文：菜单栏（z-100）、Dock（z-90）和系统浮层
          必须与窗口层（z-40）同场比较，才能始终位于应用窗口之上。 */}
      <section className="relative flex h-full min-h-0 flex-col">
        <SuperDeviceHandoffBanner
          onRelayToWorkbench={windowActions.relayContextToWorkbench}
        />
        <Suspense fallback={null}>
          <EdgeSuperHubDrawer
            onRelayToWorkbench={windowActions.relayContextToWorkbench}
            onItemsChange={suggestionsState.setStagedHubItems}
          />
        </Suspense>
        <Suspense fallback={null}>
          <UniversalEdgeControl />
        </Suspense>
        <DesktopMenuBarSection
          navigate={navigate}
          isDeviceOperator={isDeviceOperator}
          desktopMode={desktopMode}
          setDesktopMode={setDesktopMode}
          focusMode={focusMode}
          handleToggleDesktopMode={handleToggleDesktopMode}
          toggleFocusMode={toggleFocusMode}
          desktopTheme={desktopTheme}
          handleToggleDesktopTheme={handleToggleDesktopTheme}
          onCycleWallpaper={cycleWallpaper}
          wallpaperLabel={DESKTOP_WALLPAPER_LABELS[wallpaper] ?? "自然风景"}
          desktopAgents={desktopAgents}
          tasks={taskProjection?.tasks}
          overlays={overlays}
          systemControlsState={systemControlsState}
          windowActions={windowActions}
          appLauncher={appLauncher}
          suggestionsState={suggestionsState}
          approvals={approvals}
          intentRunner={intentRunner}
          notificationsState={notificationsState}
          onToggleMissionControl={() =>
            shortcuts.setMissionControlOpen((prev) => !prev)
          }
        />
        {/* 桌面内容（意图面、任务卡、桌面图标）自成一层，整体位于窗口之下。 */}
        <DesktopIntentStage
          actor={actor}
          userIdentity={user?.actor_id || user?.user_id || "local"}
          isTvPreview={isTvPreview}
          desktopMode={desktopMode}
          setDesktopMode={setDesktopMode}
          desktopTheme={desktopTheme}
          handleSelectDesktopTheme={handleSelectDesktopTheme}
          focusMode={focusMode}
          taskProjection={taskProjection}
          taskProjectionError={taskProjectionError}
          desktopAgents={desktopAgents}
          visibleDesktopApps={visibleDesktopApps}
          desktopShortcuts={desktopShortcuts}
          windowActions={windowActions}
          appLauncher={appLauncher}
          suggestionsState={suggestionsState}
          approvals={approvals}
          intentRunner={intentRunner}
          onOpenTV={() => navigate(chooseShellMode("tv"))}
          onOpenMissionControl={() => shortcuts.setMissionControlOpen(true)}
          onOpenSpotlightWithQuery={(q) => {
            spotlight.setQuery(q);
            appLauncher.openSpotlight();
          }}
        />

        <DesktopOrganizerDrawer organizerState={organizerState} />

        <DesktopDockSection
          authLoading={authLoading}
          desktopMode={desktopMode}
          setDesktopMode={setDesktopMode}
          desktopTheme={desktopTheme}
          liquidGlassStyle={liquidGlassStyle}
          cycleWallpaper={cycleWallpaper}
          visibleDesktopApps={visibleDesktopApps}
          tasks={taskProjection?.tasks}
          waitingApprovalBadgeCount={
            taskProjection?.counts.waitingApproval ?? 0
          }
          desktopAgents={desktopAgents}
          overlays={overlays}
          organizerState={organizerState}
          windowActions={windowActions}
          appLauncher={appLauncher}
          suggestionsState={suggestionsState}
          approvals={approvals}
          intentRunner={intentRunner}
        />
      </section>

      <DesktopWindowLayer
        desktopMode={desktopMode}
        user={user}
        isDeviceOperator={isDeviceOperator}
        onSignedOut={onSignedOut}
        workbenchAvailability={workbenchAvailability}
        visibleDesktopApps={visibleDesktopApps}
        appearance={appearance}
        overlays={overlays}
        systemControlsState={systemControlsState}
        systemUpdatesState={systemUpdatesState}
        taskProjectionState={taskProjectionState}
        windowActions={windowActions}
        appLauncher={appLauncher}
        notificationsState={notificationsState}
      />

      {/* System-owned surfaces are siblings of application windows so their
          z-index is not trapped inside the desktop-content stacking context. */}
      <DesktopOverlays
        navigate={navigate}
        setDesktopMode={setDesktopMode}
        focusMode={focusMode}
        toggleFocusMode={toggleFocusMode}
        launchpadMounted={launchpadMounted}
        macShellApps={macShellApps}
        visibleDesktopApps={visibleDesktopApps}
        agentDesktopHealth={agentDesktopHealth}
        taskProjection={taskProjection}
        overlays={overlays}
        appearance={appearance}
        systemControlsState={systemControlsState}
        systemUpdatesState={systemUpdatesState}
        windowActions={windowActions}
        appLauncher={appLauncher}
        suggestionsState={suggestionsState}
        approvals={approvals}
        notificationsState={notificationsState}
        shortcuts={shortcuts}
        spotlight={spotlight}
        intentRunner={intentRunner}
      />
    </main>
  );

  return (
    <DesktopWallpaperToneContext.Provider value={wallpaperTone}>
      <DesktopWallpaperVariantContext.Provider value={wallpaper}>
        {desktop}
      </DesktopWallpaperVariantContext.Provider>
    </DesktopWallpaperToneContext.Provider>
  );
}

export function DesktopShellPage() {
  const {
    authStatus,
    authError,
    user,
    isAuthenticated,
    isLoading: authLoading,
    isBackendStarting,
    retryAuth,
    logout: logoutSession,
  } = useAuth();
  const location = useLocation();
  const {
    applianceAuthed,
    applianceAuthRequired,
    appliancePasswordRequired,
    applianceRole,
    applianceAuthError,
    retryDesktopAuth,
    handleLoginSuccess,
    markSignedOut,
  } = useDesktopAuthSession({
    authLoading,
    authError,
    authStatus,
    isAuthenticated,
    retryAuth,
  });

  const pendingDirectReturnTo = (() => {
    if (location.pathname !== "/desktop") return null;
    const params = new URLSearchParams(location.search);
    if (
      params.get("app") === "browser" ||
      params.has("workspace") ||
      !params.has("returnTo")
    ) {
      return null;
    }
    const target = authReturnToFromSearch(location.search);
    if (!target || target === "/desktop" || normalizeWorkspaceRoute(target)) {
      return null;
    }
    return target;
  })();

  // 主认证或 appliance 会话未确认时失败关闭，不渲染已登录桌面。
  if (authLoading || applianceAuthed === null) {
    return (
      <ApplianceSessionGate
        state={
          authError || applianceAuthError
            ? "unavailable"
            : isBackendStarting
              ? "starting"
              : "checking"
        }
        onRetry={retryDesktopAuth}
      />
    );
  }

  if (usesDesktopOwnerLogin(applianceAuthRequired, authStatus?.enabled)) {
    if (!isAuthenticated) return <DesktopOwnerLoginGate />;
  } else if (applianceAuthed === false) {
    return (
      <DesktopLoginGate
        onSuccess={handleLoginSuccess}
        passwordRequired={appliancePasswordRequired}
      />
    );
  }

  if (
    pendingDirectReturnTo &&
    (authStatus?.enabled === false || isAuthenticated)
  ) {
    return (
      <Navigate
        to={pendingDirectReturnTo}
        replace
        state={location.state}
      />
    );
  }

  return (
    <AuthenticatedDesktopShell
      authStatus={authStatus}
      authError={authError}
      user={user}
      isAuthenticated={isAuthenticated}
      authLoading={authLoading}
      logoutSession={logoutSession}
      applianceAuthRequired={applianceAuthRequired}
      applianceRole={applianceRole}
      onSignedOut={markSignedOut}
    />
  );
}

export default DesktopShellPage;
