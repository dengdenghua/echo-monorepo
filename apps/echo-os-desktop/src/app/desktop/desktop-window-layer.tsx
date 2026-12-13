import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useAuth } from "@/providers/AuthProvider";
import { DesktopSystemAppContent } from "@/appliance/desktop-system-app-content";
import type { DesktopMode } from "@/appliance/intent-desktop-surface";
import {
  SystemAppWindowProvider,
  systemAppForWindow,
  type SystemAppId,
} from "@/appliance/system-app-window";
import {
  AppWindow,
  computeWindowPresetGeometry,
} from "@/appliance/app-window";
import type { useDesktopAppearance } from "@/appliance/use-desktop-appearance";
import type { useDesktopOverlays } from "@/appliance/use-desktop-overlays";
import type { useSystemControls } from "@/appliance/use-system-controls";
import type { useSystemUpdates } from "@/appliance/use-system-updates";
import type { useEchoTaskProjection } from "@/appliance/task-space";
import { desktopAgentDraft } from "@/appliance/desktop-agent-context";
import { findWorkbenchApp } from "@/core/workbench/apps";
import { playSystemSound } from "@/appliance/desktop-audio-feedback";
import { DESKTOP_WORKBENCH_APP, type DesktopApp } from "./desktop-apps-registry";
import type { useDesktopWindowActions } from "./use-desktop-window-actions";
import type { useDesktopAppLauncher } from "./use-desktop-app-launcher";
import type { useDesktopNotifications } from "./use-desktop-notifications";

const OPEN_DESKTOP_START_GUIDE_EVENT = "echo:open-desktop-start-guide";

type AuthSnapshot = ReturnType<typeof useAuth>;

interface DesktopWindowLayerProps {
  desktopMode: DesktopMode;
  user: AuthSnapshot["user"];
  isDeviceOperator: boolean;
  onSignedOut: () => void;
  workbenchAvailability: ReadonlyMap<string, boolean> | null;
  visibleDesktopApps: readonly DesktopApp[];
  appearance: ReturnType<typeof useDesktopAppearance>;
  overlays: ReturnType<typeof useDesktopOverlays>;
  systemControlsState: ReturnType<typeof useSystemControls>;
  systemUpdatesState: ReturnType<typeof useSystemUpdates>;
  taskProjectionState: ReturnType<typeof useEchoTaskProjection>;
  windowActions: ReturnType<typeof useDesktopWindowActions>;
  appLauncher: ReturnType<typeof useDesktopAppLauncher>;
  notificationsState: ReturnType<typeof useDesktopNotifications>;
}

export function DesktopWindowLayer({
  desktopMode,
  user,
  isDeviceOperator,
  onSignedOut,
  workbenchAvailability,
  visibleDesktopApps,
  appearance,
  overlays,
  systemControlsState,
  systemUpdatesState,
  taskProjectionState,
  windowActions,
  appLauncher,
  notificationsState,
}: DesktopWindowLayerProps) {
  const {
    windows,
    minimized,
    focusedWin,
    windowStack,
    geometries,
    desktopSpaces,
    handoffWindowToTV,
    updateWindowGeometry,
    focusWindow,
    closeWindow,
    minimizeWindow,
    closeSystemApp,
    pairedSplitWindows,
    handleSplitDividerPointerDown,
    openWorkspace,
    browserSearchRequest,
    accountSecurityOpen,
    setAccountSecurityOpen,
    setSettingsBusy,
    setShowWidget,
    fileOpenTrash,
    fileOpenRequest,
    closeFilesApp,
    relayContextToWorkbench,
    photoSearchRequest,
    closePhotosApp,
    setHubOpen,
    setStorageCenterOpen,
    deviceLinkIntent,
    setDeviceLinkOpen,
    taskSpaceFocus,
    setTaskSpaceOpen,
    setDecisionInboxOpen,
    openTaskSpace,
  } = windowActions;

  // 系统应用窗口的内容每次渲染时按当前状态生成，打开请求（定位到某个文件、
  // 搜索某张照片）才能送达已经打开的窗口。
  const renderSystemApp = (app: SystemAppId) => (
    <DesktopSystemAppContent
      app={app}
      user={user}
      isDeviceOperator={isDeviceOperator}
      openWorkspace={openWorkspace}
      browser={{
        active:
          focusedWin === "system:browser" && !minimized.has("system:browser"),
        searchRequest: browserSearchRequest,
      }}
      settings={{
        open: accountSecurityOpen,
        section: appLauncher.accountSecuritySection,
        agentSection: appLauncher.agentSettingsSection,
        onBusyChange: setSettingsBusy,
        onClose: () => setAccountSecurityOpen(false),
        onSessionEnded: (message) => {
          onSignedOut();
          toast.success(message);
        },
        onOpenProxiedWindow: (url, title) => {
          setAccountSecurityOpen(false);
          windowActions.openWindow({
            id: `proxied-app:${Date.now().toString(36)}`,
            title: title || "代理应用",
            url,
            proxyEmbed: true,
          });
        },
        systemDeviceSettings: {
          controls: systemControlsState.systemControls,
          wallpaper: appearance.wallpaper,
          notificationCount: notificationsState.nativeNotifications.length,
          notificationServiceAvailable:
            notificationsState.notificationServiceAvailable,
          updateCapabilities: systemUpdatesState.capabilities,
          updateStatus: systemUpdatesState.status,
          updateBusy: systemUpdatesState.busy,
          lockAvailable: systemControlsState.availableSystemActions.lock,
          onSetWifiEnabled: (enabled) =>
            systemControlsState.applySystemControl("Wi-Fi", () =>
              window.echo!.systemControls!.setWifiEnabled(enabled),
            ),
          onSetBluetoothEnabled: (enabled) =>
            systemControlsState.applySystemControl("蓝牙", () =>
              window.echo!.systemControls!.setBluetoothEnabled(enabled),
            ),
          onSetAudioVolume: (percentage) =>
            systemControlsState.applySystemControl("音量", () =>
              window.echo!.systemControls!.setAudioVolume(percentage),
            ),
          onSetDisplayBrightness: (percentage) =>
            systemControlsState.applySystemControl("显示器亮度", () =>
              window.echo!.systemControls!.setDisplayBrightness(percentage),
            ),
          onWallpaperChange: appearance.setWallpaper,
          customWallpaper: appearance.customWallpaper,
          onCustomWallpaperSelect: appearance.setCustomWallpaper,
          onCustomWallpaperClear: appearance.clearCustomWallpaper,
          desktopTheme: appearance.theme,
          onDesktopThemeChange: (nextTheme) => appearance.setTheme(nextTheme),
          themeMode: appearance.themeMode,
          onThemeModeChange: appearance.setThemeMode,
          onOpenLiquidGlass: () => {
            setAccountSecurityOpen(false);
            appLauncher.openLiquidGlass();
          },
          onOpenNotifications: () => {
            setAccountSecurityOpen(false);
            overlays.setOverlay("notifications", true);
          },
          onLock: () => void systemControlsState.lockScreen(),
          onRefreshUpdate: () => void systemUpdatesState.refresh(),
          onApplyUpdate: () => void systemUpdatesState.apply(),
          onOpenGettingStarted: () => {
            setAccountSecurityOpen(false);
            window.dispatchEvent(new Event(OPEN_DESKTOP_START_GUIDE_EVENT));
          },
        },
      }}
      activityMonitor={{
        visible: !minimized.has("system:activity-monitor"),
        onClose: () => setShowWidget(false),
      }}
      files={{
        initialShowTrash: fileOpenTrash,
        openRequest: fileOpenRequest,
        onClose: closeFilesApp,
        onAskAgent: (context) => {
          relayContextToWorkbench({
            prompt: desktopAgentDraft(context),
            source: "files",
          });
        },
        onOpenSystemFiles: appLauncher.nativeFileManagerApp
          ? () => {
              closeFilesApp();
              appLauncher.openNativeApp(appLauncher.nativeFileManagerApp!);
            }
          : undefined,
        onOpenSettings: () => {
          closeFilesApp();
          appLauncher.openStorageSettings();
        },
      }}
      photos={{
        searchRequest: photoSearchRequest,
        onClose: closePhotosApp,
      }}
      hub={{
        onClose: () => setHubOpen(false),
        onAppsChanged: appLauncher.refreshApplianceApps,
        onOpenDeviceApp: (hubApp) =>
          void appLauncher.openHubApplianceApp(hubApp),
        onOpenSystemApp: (route) => {
          const registeredApp = findWorkbenchApp(route);
          if (
            registeredApp?.delivery === "remote" &&
            workbenchAvailability?.get(registeredApp.moduleId) !== true
          ) {
            toast.info("应用状态尚未就绪，请刷新应用中心后重试。");
            return;
          }
          setHubOpen(false);
          const matchedApp = visibleDesktopApps.find(
            (entry) => entry.route.split("?")[0] === route.split("?")[0],
          );
          if (matchedApp) appLauncher.openApp(matchedApp, route);
          else
            openWorkspace(
              `${route}${route.includes("?") ? "&" : "?"}embedded=app`,
              {
                title: findWorkbenchApp(route)?.name ?? "应用",
              },
            );
        },
      }}
      storageCenter={{
        onClose: () => setStorageCenterOpen(false),
        onOpenFiles: () => {
          setStorageCenterOpen(false);
          appLauncher.openFiles();
        },
      }}
      deviceLink={{
        intent: deviceLinkIntent,
        onClose: () => setDeviceLinkOpen(false),
        onOpenPhoneMirror: appLauncher.openPhoneMirror,
      }}
      taskSpace={{
        focusTaskRequest: taskSpaceFocus,
        projection: taskProjectionState.projection,
        loading: taskProjectionState.loading,
        error: taskProjectionState.error,
        onClose: () => setTaskSpaceOpen(false),
        onRefresh: taskProjectionState.refresh,
        onTakeover: taskProjectionState.takeover,
        onResumeExecution: taskProjectionState.resumeExecution,
        onApprovalDecision: taskProjectionState.decideApproval,
        onRerun: (task) => taskProjectionState.rerun(task.id),
        onOpenDefaultWorkbench: () => appLauncher.openApp(DESKTOP_WORKBENCH_APP),
      }}
      decisionInbox={{
        onClose: () => setDecisionInboxOpen(false),
        onDecision: taskProjectionState.decideApproval,
        onRerun: (task) => taskProjectionState.rerun(task.id),
        onOpenTask: (task) => openTaskSpace(task.id),
      }}
    />
  );

  return (
    <div
      inert={desktopMode === "pure"}
      aria-hidden={desktopMode === "pure" || undefined}
      className={cn(
        "pointer-events-none absolute inset-0 z-40 transition-all duration-500",
        desktopMode === "pure"
          ? "pointer-events-none scale-95 opacity-0"
          : "pointer-events-none scale-100 opacity-100 [&>*]:pointer-events-auto",
      )}
    >
      {/* 最小化或非当前虚拟桌面空间的窗口只隐藏不卸载：iframe 不重载，Agent 窗口保留当前会话和路由。 */}
      {windows.map((win, i) => {
        const systemApp = systemAppForWindow(win.id);
        const inActiveSpace =
          desktopSpaces.spaceForWindow(win.id) === desktopSpaces.activeSpaceId;
        return (
          <AppWindow
            key={win.id}
            win={
              systemApp
                ? {
                    ...win,
                    content: (
                      <SystemAppWindowProvider>
                        {renderSystemApp(systemApp)}
                      </SystemAppWindowProvider>
                    ),
                  }
                : win
            }
            index={i}
            focused={focusedWin === win.id && inActiveSpace}
            hidden={!inActiveSpace || minimized.has(win.id)}
            stackOrder={windowStack.indexOf(win.id)}
            initialGeometry={geometries?.[win.id]}
            onGeometryChange={(geom) => updateWindowGeometry(win.id, geom)}
            onFocus={() => focusWindow(win.id)}
            onClose={() =>
              systemApp ? closeSystemApp(systemApp) : closeWindow(win.id)
            }
            onMinimize={() => minimizeWindow(win.id)}
            spaces={desktopSpaces.spaces}
            currentSpaceId={desktopSpaces.spaceForWindow(win.id)}
            onMoveToSpace={(spaceId) => {
              desktopSpaces.moveWindowToSpace(win.id, spaceId);
              playSystemSound("snap");
            }}
            onHandoffToTV={() => handoffWindowToTV(win)}
          />
        );
      })}
      {pairedSplitWindows && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="调整分屏宽度"
          data-testid="split-window-divider"
          data-desktop-interactive
          title="拖动调整左右分屏比例 · 双击恢复均分"
          onPointerDown={handleSplitDividerPointerDown}
          onDoubleClick={() => {
            updateWindowGeometry(
              pairedSplitWindows.left.win.id,
              computeWindowPresetGeometry("left"),
            );
            updateWindowGeometry(
              pairedSplitWindows.right.win.id,
              computeWindowPresetGeometry("right"),
            );
            playSystemSound("snap");
          }}
          className="group/split absolute flex cursor-col-resize items-center justify-center"
          style={{
            left:
              pairedSplitWindows.left.geom.x +
              pairedSplitWindows.left.geom.w -
              3,
            top: pairedSplitWindows.left.geom.y,
            height: pairedSplitWindows.left.geom.h,
            width: 10,
            zIndex: 65,
          }}
        >
          <span className="h-12 w-1 rounded-full bg-foreground/20 opacity-40 transition-all group-hover/split:h-24 group-hover/split:bg-core group-hover/split:opacity-95" />
        </div>
      )}
    </div>
  );
}
