import {
  taskWorkspaceRoute,
} from "@/core/router/task-workspace-route";
import {
  AiNetworkPulse,
} from "@/appliance/ai-network-pulse";
import {
  OPEN_ROOMS,
  persistDesktopMode,
} from "@/appliance/intent-desktop-surface";
import {
  toast,
} from "sonner";
import {
  cn,
} from "@/lib/utils";
import {
  MacLiquidGlassOptics,
} from "@/appliance/liquid-glass-optics";
import {
  MacLiquidGlassWebGL,
} from "@/appliance/liquid-glass-webgl";
import {
  DesktopWallpaperToneContext,
  DesktopWallpaperVariantContext,
  desktopWallpaperSources,
} from "@/appliance/desktop-wallpaper";
import {
  MacNativeLiquidGlass,
} from "@/appliance/native-liquid-glass";
import {
  fetchApplianceAuthStatus,
} from "@/appliance/auth";
import {
  ApplianceLogin,
  ApplianceSessionGate,
} from "@/appliance/login";
import {
  MacDesktopWallpaperArtwork,
  MacMenuBar,
  MacSystemActionDialog,
  MacWorkspaceDropdown,
} from "@/appliance/macos-shell";
import {
  DESKTOP_WORKBENCH_APP,
  IS_NATIVE_DESKTOP,
} from "@/app/desktop/desktop-catalog";
import { DesktopDockBar } from "@/app/desktop/desktop-dock-bar";
import { DesktopStageWorkspace } from "@/app/desktop/desktop-stage-workspace";
import { DesktopWindowsAndOverlays } from "@/app/desktop/desktop-windows-and-overlays";
import { useDesktopAppsAndApprovals } from "@/app/desktop/use-desktop-apps-and-approvals";
import { useDesktopCore } from "@/app/desktop/use-desktop-core";
import { useDesktopItemsAndDock } from "@/app/desktop/use-desktop-items-and-dock";
import { useDesktopWindows } from "@/app/desktop/use-desktop-windows";

export default function DesktopShellPage() {
  const core = useDesktopCore();
  const wins = useDesktopWindows(core);
  const apps = useDesktopAppsAndApprovals(core, wins);
  const items = useDesktopItemsAndDock(core, wins, apps);

  const {
    applianceAuthError,
    applianceAuthed,
    authError,
    authLoading,
    availableSystemActions,
    cancelSystemAction,
    confirmSystemAction,
    controlCenterOpen,
    desktopActiveRoom,
    desktopMode,
    desktopTheme,
    handleToggleDesktopTheme,
    isBackendStarting,
    isElectronShell,
    isTvPreview,
    liquidGlassIntensity,
    liquidGlassOpen,
    liquidGlassPointer,
    liquidGlassStyle,
    liquidGlassTuning,
    liquidGlassUsesNativeDefaults,
    liquidGlassVariables,
    lockScreen,
    nativeNotifications,
    navigate,
    notificationsOpen,
    pendingSystemAction,
    requestSystemAction,
    retryAuth,
    retryDesktopAuth,
    setApplianceAuthRequired,
    setApplianceAuthed,
    setApplianceRole,
    setDesktopActiveRoom,
    setDesktopMode,
    setMissionControlOpen,
    setOverlay,
    systemActionBusy,
    systemActionError,
    systemControls,
    wallpaper,
    webSession,
  } = core;
  const {
    openApp,
    openPhoneMirror,
    openSpotlight,
    openSystemAgentSettings,
    openSystemSettings,
    toggleControlCenter,
    toggleNotifications,
  } = wins;
  const {
    menuBarActiveApp,
    openAppStore,
    openFinder,
  } = apps;
  const {
    handleDesktopWheel,
    setDesktopMenu,
  } = items;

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

  // Appliance 认证门:需登录且未登录时显示原生登录屏。
  if (applianceAuthed === false) {
    return (
      <>
        <ApplianceLogin
          onSuccess={() => {
            void retryAuth()
              .then(() => fetchApplianceAuthStatus())
              .then((status) => {
                setApplianceAuthRequired(status.authRequired);
                setApplianceRole(status.role);
                setApplianceAuthed(
                  !status.authRequired || status.authenticated,
                );
              })
              .catch(() => {
                setApplianceAuthRequired(true);
                setApplianceRole(null);
                setApplianceAuthed(false);
                toast.error("登录成功，但无法确认当前账号权限");
              });
          }}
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

  const wallpaperTone = desktopTheme === "theme-white" ? "snow" : "graphite";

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
              onOpenWorkbench={() =>
                openApp(DESKTOP_WORKBENCH_APP, taskWorkspaceRoute({}))
              }
              onOpenSettings={() => openSystemAgentSettings("models")}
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
          onOpenTV={() => navigate("/tv")}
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
          centerContent={
            <MacWorkspaceDropdown
              desktopMode={desktopMode}
              onToggleMode={() => {
                setDesktopMode((prev) => {
                  const next = prev === "pure" ? "workspace" : "pure";
                  persistDesktopMode(next);
                  toast.info(
                    next === "pure"
                      ? "已进入意图纯净态，工作区窗口已收起"
                      : "已恢复多窗口工作台",
                    {
                      description:
                        next === "pure"
                          ? "点击空白壁纸或按空格键可随时恢复窗口"
                          : "点击空白壁纸或按空格键可返回意图纯净态",
                    },
                  );
                  return next;
                });
              }}
              activeRoom={desktopActiveRoom}
              onSelectRoom={(room) => {
                setDesktopActiveRoom(room);
                if (desktopMode === "pure") {
                  setDesktopMode("workspace");
                }
                const roomInfo = OPEN_ROOMS.find((r) => r.id === room);
                toast.info(`已进入协作空间：${roomInfo?.title || room}`, {
                  description: `${roomInfo?.agentLabel || ""} · ${roomInfo?.desc || ""}`,
                });
              }}
            />
          }
        />
        <DesktopStageWorkspace core={core} wins={wins} apps={apps} items={items} />
        <DesktopDockBar core={core} wins={wins} apps={apps} items={items} />
      </section>
      <DesktopWindowsAndOverlays core={core} wins={wins} apps={apps} items={items} />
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
