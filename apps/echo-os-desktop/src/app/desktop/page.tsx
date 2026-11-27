import { chooseShellMode } from "@/core/router/shell-mode";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import { AiNetworkPulse } from "@/appliance/ai-network-pulse";
import { useDesktopAuthSession } from "@/appliance/use-desktop-auth-session";
import { cn } from "@/lib/utils";
import { useAuth } from "@/providers/AuthProvider";
import { MacLiquidGlassOptics } from "@/appliance/liquid-glass-optics";
import { MacLiquidGlassWebGL } from "@/appliance/liquid-glass-webgl";
import { DesktopWallpaperToneContext, DesktopWallpaperVariantContext, desktopWallpaperSources } from "@/appliance/desktop-wallpaper";
import { useSystemControls } from "@/appliance/use-system-controls";
import { MacNativeLiquidGlass } from "@/appliance/native-liquid-glass";
import { ApplianceLogin, ApplianceSessionGate } from "@/appliance/login";
import { MacDesktopWallpaperArtwork, MacMenuBar, MacSystemActionDialog, MacWorkspaceDropdown } from "@/appliance/macos-shell";
import { DESKTOP_APPS, DESKTOP_WORKBENCH_APP, CORE_DOCK_APP_ROUTES, OPERATOR_ONLY_APP_ROUTES, filterVisibleDesktopApps, shouldShowDecisionInboxApp, shouldShowActivityMonitorApp, IS_NATIVE_DESKTOP, buildOrderedDesktopShellApps, shouldOpenDesktopAppDirectly } from "./desktop-catalog";

import { useDesktopCore, type AuthenticatedDesktopShellProps } from "./use-desktop-core";
import { useDesktopWindows } from "./use-desktop-windows";
import { useDesktopAppsAndApprovals } from "./use-desktop-apps-and-approvals";
import { useDesktopItemsAndDock } from "./use-desktop-items-and-dock";
import { DesktopStageWorkspace } from "./desktop-stage-workspace";
import { DesktopDockBar } from "./desktop-dock-bar";
import { DesktopWindowsAndOverlays } from "./desktop-windows-and-overlays";

export {
  CORE_DOCK_APP_ROUTES,
  DESKTOP_APPS,
  OPERATOR_ONLY_APP_ROUTES,
  buildOrderedDesktopShellApps,
  filterVisibleDesktopApps,
  shouldOpenDesktopAppDirectly,
  shouldShowActivityMonitorApp,
  shouldShowDecisionInboxApp,
} from "./desktop-catalog";

function DesktopLoginGate({ onSuccess }: { onSuccess: () => void }) {
  const {
    availableSystemActions,
    pendingSystemAction,
    systemActionBusy,
    systemActionError,
    requestSystemAction,
    cancelSystemAction,
    confirmSystemAction,
    webSession,
  } = useSystemControls();

  return (
    <>
      <ApplianceLogin
        onSuccess={onSuccess}
        systemCapabilities={availableSystemActions}
        onSystemAction={requestSystemAction}
      />
      <MacSystemActionDialog
        action={pendingSystemAction}
        busy={systemActionBusy}
        error={systemActionError}
        onCancel={cancelSystemAction}
        onConfirm={() => void confirmSystemAction()}
        webSession={webSession}
      />
    </>
  );
}

function AuthenticatedDesktopShell(props: AuthenticatedDesktopShellProps) {
  const core = useDesktopCore(props);
  const wins = useDesktopWindows(core);
  const apps = useDesktopAppsAndApprovals(wins);
  const state = useDesktopItemsAndDock(apps);
  const { navigate, isTvPreview, launchpadOpen, controlCenterOpen, notificationsOpen, liquidGlassOpen, setOverlay, nativeNotifications, setDesktopMenu, isElectronShell, desktopAgents, setOperatorPipOpen, setAutomationSetupOpen, desktopMode, setDesktopMode, focusMode, toggleFocusMode, applyOfficeLayoutPreset, openBrowser, trustedMcpCount, desktopTheme, handleToggleDesktopTheme, liquidGlassStyle, liquidGlassIntensity, liquidGlassTuning, wallpaper, liquidGlassVariables, liquidGlassUsesNativeDefaults, liquidGlassPointer, openSpotlight, toggleControlCenter, toggleNotifications, openSystemSettings, openSystemAgentSettings, setMissionControlOpen, handleDesktopWheel, systemControls, availableSystemActions, lockScreen, requestSystemAction, openPhoneMirror, openApp, openAppStore, openFinder, activeTaskCount, menuBarActiveApp, handleToggleDesktopMode, boundAutomationTargetLabel, wallpaperTone } = state;

  const desktop = (
    <main
      aria-label="ECHO OS 桌面"
      data-tv-preview={isTvPreview ? "true" : undefined}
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
      data-launchpad-open={launchpadOpen ? "true" : undefined}
      data-dock-autohide="true"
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
      onWheel={handleDesktopWheel}
      onContextMenu={(event) => {
        const target = event.target;
        if (
          target instanceof Element &&
          target.closest("[data-desktop-interactive]")
        ) {
          return;
        }
        event.preventDefault();
        setDesktopMenu({ x: event.clientX, y: event.clientY });
      }}
    >
      <MacLiquidGlassOptics />
      {/* 桌面壁纸。原生 OS 桌面始终铺壁纸；母体寄生模式仅浏览器铺，
          Electron 叠加时不渲染以让真实系统桌面透过来。 */}
      {(IS_NATIVE_DESKTOP || !isElectronShell) && (
        <div aria-hidden className="desktop-wallpaper absolute inset-0 z-0">
          <MacDesktopWallpaperArtwork />
        </div>
      )}
      <MacNativeLiquidGlass
        enabled={
          liquidGlassStyle === "crystal" &&
          liquidGlassUsesNativeDefaults &&
          wallpaperTone === "graphite"
        }
        wallpaper={wallpaper}
      />
      <MacLiquidGlassWebGL
        wallpaperUrl={desktopWallpaperSources(wallpaperTone, wallpaper).url}
      />
      {/* 不在这里建立层叠上下文：菜单栏（z-100）、Dock（z-90）和系统浮层
          必须与窗口层（z-40）同场比较，才能始终位于应用窗口之上。 */}
      <section className="relative flex h-full min-h-0 flex-col">
        <MacMenuBar
          modelStatus={
            <AiNetworkPulse
              liveMode
              activeTaskCount={activeTaskCount}
              agents={desktopAgents.map((agent) => ({
                id: agent.id,
                name: agent.name,
                description: agent.description,
              }))}
              trustedMcpCount={trustedMcpCount}
              boundTargetLabel={boundAutomationTargetLabel}
              onOpenWorkbench={() =>
                openApp(DESKTOP_WORKBENCH_APP, taskWorkspaceRoute({}))
              }
              onOpenSettings={() => openSystemAgentSettings("models")}
              onOpenOperatorPip={() => setOperatorPipOpen(true)}
              onOpenAutomationSetup={() => setAutomationSetupOpen(true)}
              onOpenBrowser={() => {
                setDesktopMode("workspace");
                openBrowser();
              }}
              onOpenPhoneMirror={openPhoneMirror}
            />
          }
          activeApp={menuBarActiveApp}
          controlCenterOpen={controlCenterOpen}
          notificationsOpen={notificationsOpen}
          liquidGlassOpen={liquidGlassOpen}
          onOpenSpotlight={openSpotlight}
          onToggleControlCenter={toggleControlCenter}
          onToggleNotifications={toggleNotifications}
          desktopTheme={desktopTheme}
          onToggleTheme={handleToggleDesktopTheme}
          onOpenAbout={() => setOverlay("about", true)}
          onOpenTV={() => navigate(chooseShellMode("tv"))}
          onOpenFiles={openFinder}
          onOpenSettings={openSystemSettings}
          appStoreAvailable
          onOpenAppStore={openAppStore}
          onOpenLaunchpad={() => setOverlay("launchpad", true)}
          onToggleMissionControl={() => setMissionControlOpen((prev) => !prev)}
          systemCapabilities={availableSystemActions}
          systemControls={systemControls}
          onLockScreen={lockScreen}
          onSystemAction={requestSystemAction}
          notificationCount={nativeNotifications.length}
          desktopMode={desktopMode}
          focusMode={focusMode}
          onToggleDesktopMode={handleToggleDesktopMode}
          onToggleFocusMode={toggleFocusMode}
          onOpenWorkbench={() =>
            openApp(DESKTOP_WORKBENCH_APP, taskWorkspaceRoute({}))
          }
          onOpenBrowser={() => {
            setDesktopMode("workspace");
            openBrowser();
          }}
          centerContent={
            <MacWorkspaceDropdown
              desktopMode={desktopMode}
              onToggleMode={handleToggleDesktopMode}
              focusMode={focusMode}
              onToggleFocusMode={toggleFocusMode}
              onApplyLayoutPreset={applyOfficeLayoutPreset}
            />
          }
        />
        <DesktopStageWorkspace state={state} />
        <DesktopDockBar state={state} />
      </section>
      <DesktopWindowsAndOverlays state={state} />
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
  const {
    applianceAuthed,
    applianceAuthRequired,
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

  if (applianceAuthed === false) {
    return <DesktopLoginGate onSuccess={handleLoginSuccess} />;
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
