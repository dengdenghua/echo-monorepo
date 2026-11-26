import {
  AppOpenChoice,
} from "@/appliance/app-open-choice";
import {
  findWorkbenchApp,
} from "@/core/workbench/apps";
import {
  workbenchRoute,
} from "@/core/router/desktop-workspace-route";
import {
  toast,
} from "sonner";
import {
  TaskApprovalDialog,
} from "@/appliance/task-approval-dialog";
import {
  AmbientMemorySentinelSheet,
} from "@/appliance/ambient-memory-sentinel-sheet";
import {
  cn,
} from "@/lib/utils";
import {
  HighRiskApprovalDialog,
} from "@/appliance/high-risk-approval-dialog";
import {
  SystemAppWindowProvider,
  systemAppForWindow,
} from "@/appliance/system-app-window";
import {
  AppWindow,
} from "@/appliance/app-window";
import {
  MacAboutDialog,
  MacControlCenter,
  MacLaunchpad,
  MacLiquidGlassPanel,
  MacNotificationCenter,
  MacSpotlight,
  MacSystemActionDialog,
} from "@/appliance/macos-shell";
import {
  MissionControl,
} from "@/appliance/mission-control";
import {
  playSystemSound,
} from "@/appliance/desktop-audio-feedback";
import type { DesktopCoreState } from "@/app/desktop/use-desktop-core";
import type { DesktopWindowsState } from "@/app/desktop/use-desktop-windows";
import type { DesktopAppsAndApprovalsState } from "@/app/desktop/use-desktop-apps-and-approvals";
import type { DesktopItemsAndDockState } from "@/app/desktop/use-desktop-items-and-dock";
import type { SystemAppId } from "@/appliance/system-app-window";
import { renderDesktopSystemApp } from "@/app/desktop/desktop-system-app-view";

export function DesktopWindowsAndOverlays({
  core,
  wins,
  apps,
  items,
}: {
  core: DesktopCoreState;
  wins: DesktopWindowsState;
  apps: DesktopAppsAndApprovalsState;
  items: DesktopItemsAndDockState;
}) {
  const {
    aboutOpen,
    agentDesktopHealth,
    applySystemControl,
    availableSystemActions,
    cancelSystemAction,
    clearNativeNotifications,
    confirmSystemAction,
    controlCenterOpen,
    desktopApprovalBusy,
    desktopApprovalConsent,
    desktopMode,
    desktopTheme,
    dismissNativeNotification,
    handleSelectDesktopTheme,
    intentInsertTextRef,
    launchpadOpen,
    liquidGlassIntensity,
    liquidGlassOpen,
    liquidGlassStyle,
    liquidGlassTuning,
    memorySentinelOpen,
    missionControlOpen,
    nativeNotifications,
    navigate,
    notificationServiceAvailable,
    notificationsOpen,
    patchLiquidGlassTuning,
    pendingSystemAction,
    requestSystemAction,
    resetLiquidGlass,
    setDesktopApprovalConsent,
    setLiquidGlassIntensity,
    setLiquidGlassStyle,
    setMemorySentinelOpen,
    setMissionControlOpen,
    setOverlay,
    spotlightOpen,
    systemActionBusy,
    systemActionError,
    systemControls,
    taskProjection,
    trustedMcpCount,
    visibleDesktopApps,
    webSession,
  } = core;
  const {
    appOpenChoice,
    applySystemUpdate,
    closeSystemApp,
    closeWindow,
    focusWindow,
    focusedWin,
    geometries,
    minimizeWindow,
    minimized,
    openApp,
    openLiquidGlass,
    openSystemSettings,
    pendingAppControl,
    query,
    refreshSystemUpdate,
    setAppOpenChoice,
    setPendingAppControl,
    setQuery,
    systemUpdateBusy,
    systemUpdateCapabilities,
    systemUpdateStatus,
    updateWindowGeometry,
    windowStack,
    windows,
  } = wins;
  const {
    confirmAppControl,
    confirmDesktopApproval,
    macShellApps,
    submit,
  } = apps;

  const renderSystemApp = (app: SystemAppId) => renderDesktopSystemApp({ app, core, wins, apps });
  return (
    <>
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
        {/* 最小化只隐藏不卸载：iframe 不重载，Agent 窗口保留当前会话和路由。 */}
        {windows.map((win, i) => {
          const systemApp = systemAppForWindow(win.id);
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
              focused={focusedWin === win.id}
              hidden={minimized.has(win.id)}
              stackOrder={windowStack.indexOf(win.id)}
              initialGeometry={geometries?.[win.id]}
              onGeometryChange={(geom) => updateWindowGeometry(win.id, geom)}
              onFocus={() => focusWindow(win.id)}
              onClose={() =>
                systemApp ? closeSystemApp(systemApp) : closeWindow(win.id)
              }
              onMinimize={() => minimizeWindow(win.id)}
            />
          );
        })}
      </div>
      <MacSpotlight
        open={spotlightOpen}
        query={query}
        apps={macShellApps}
        onQueryChange={setQuery}
        onClose={() => setOverlay("spotlight", false)}
        onSubmit={submit}
      />
      <AppOpenChoice
        name={appOpenChoice?.name}
        presentation={
          findWorkbenchApp(appOpenChoice?.route ?? "")?.presentation
        }
        supportedPresentations={
          findWorkbenchApp(appOpenChoice?.route ?? "")?.supportedPresentations
        }
        onClose={() => setAppOpenChoice(null)}
        onStandalone={() => {
          const selected = appOpenChoice;
          setAppOpenChoice(null);
          if (selected) openApp(selected);
        }}
        onWorkbench={() => {
          const selected = appOpenChoice;
          setAppOpenChoice(null);
          const current = visibleDesktopApps.find(
            (app) => app.route === selected?.route,
          );
          if (current) navigate(workbenchRoute(current.route));
          else toast.info("应用当前不可用，请在应用中心查看。");
        }}
      />
      <MacLaunchpad
        open={launchpadOpen}
        apps={macShellApps}
        onClose={() => setOverlay("launchpad", false)}
      />
      <MissionControl
        open={missionControlOpen}
        windows={windows}
        activeWindowId={focusedWin}
        onSelectWindow={(id) => {
          playSystemSound("snap");
          focusWindow(id);
          setMissionControlOpen(false);
        }}
        onCloseWindow={(id) => {
          playSystemSound("toggle");
          const app = systemAppForWindow(id);
          if (app) closeSystemApp(app);
          else closeWindow(id);
        }}
        onClose={() => {
          playSystemSound("whoosh");
          setMissionControlOpen(false);
        }}
      />
      <MacControlCenter
        open={controlCenterOpen}
        onClose={() => setOverlay("controlCenter", false)}
        onOpenSettings={openSystemSettings}
        onOpenLiquidGlass={openLiquidGlass}
        systemControls={systemControls}
        onSetWifiEnabled={(enabled) =>
          applySystemControl("Wi-Fi", () =>
            window.echo!.systemControls!.setWifiEnabled(enabled),
          )
        }
        onSetBluetoothEnabled={(enabled) =>
          applySystemControl("蓝牙", () =>
            window.echo!.systemControls!.setBluetoothEnabled(enabled),
          )
        }
        onSetAudioVolume={(percentage) =>
          applySystemControl("音量", () =>
            window.echo!.systemControls!.setAudioVolume(percentage),
          )
        }
        onSetDisplayBrightness={(percentage) =>
          applySystemControl("显示器亮度", () =>
            window.echo!.systemControls!.setDisplayBrightness(percentage),
          )
        }
      />
      <MacLiquidGlassPanel
        open={liquidGlassOpen}
        style={liquidGlassStyle}
        intensity={liquidGlassIntensity}
        tuning={liquidGlassTuning}
        desktopTheme={desktopTheme}
        onDesktopThemeChange={handleSelectDesktopTheme}
        onStyleChange={setLiquidGlassStyle}
        onIntensityChange={setLiquidGlassIntensity}
        onTuningChange={patchLiquidGlassTuning}
        onResetTuning={resetLiquidGlass}
        onClose={() => setOverlay("liquidGlass", false)}
      />
      <MacNotificationCenter
        open={notificationsOpen}
        onClose={() => setOverlay("notifications", false)}
        notifications={nativeNotifications}
        nativeServiceAvailable={notificationServiceAvailable}
        onDismiss={(notificationId) => {
          void dismissNativeNotification(notificationId);
        }}
        onClear={() => {
          void clearNativeNotifications();
        }}
      />
      <MacAboutDialog
        open={aboutOpen}
        onClose={() => setOverlay("about", false)}
        onOpenSettings={openSystemSettings}
        agentHealth={agentDesktopHealth}
        updateStatus={systemUpdateStatus}
        updateCapabilities={systemUpdateCapabilities}
        updateBusy={systemUpdateBusy}
        onRefreshUpdate={() => void refreshSystemUpdate()}
        onApplyUpdate={() => void applySystemUpdate()}
        onRestart={
          availableSystemActions.restart
            ? () => requestSystemAction("restart")
            : undefined
        }
      />

      <MacSystemActionDialog
        action={pendingSystemAction}
        busy={systemActionBusy}
        error={systemActionError}
        onCancel={cancelSystemAction}
        onConfirm={() => void confirmSystemAction()}
        webSession={webSession}
      />

      <HighRiskApprovalDialog
        open={pendingAppControl !== null}
        title={`${pendingAppControl?.operation === "stop" ? "停止" : "启动"}“${pendingAppControl?.app.name ?? "应用"}”？`}
        description={
          pendingAppControl?.operation === "stop"
            ? "停止后应用页面将不可访问，但配置和 NAS 数据不会删除；之后可以随时重新启动。"
            : "启动容器会改变设备运行状态并占用存储、内存和网络端口，需要管理员本人复核。"
        }
        targetLabel={
          pendingAppControl?.app.description || pendingAppControl?.app.image
        }
        confirmLabel={
          pendingAppControl?.operation === "stop" ? "确认停止" : "确认启动"
        }
        onCancel={() => setPendingAppControl(null)}
        onConfirm={confirmAppControl}
      />

      <AmbientMemorySentinelSheet
        open={memorySentinelOpen}
        onClose={() => setMemorySentinelOpen(false)}
        auditIntegrity={taskProjection?.auditIntegrity ?? null}
        trustedMcpCount={trustedMcpCount}
        onInsertCredentialHandle={(handle) => {
          const token = handle.startsWith("@") ? handle : `@${handle}`;
          setMemorySentinelOpen(false);
          intentInsertTextRef.current?.(token);
        }}
      />

      {desktopApprovalConsent && (
        <div data-desktop-interactive className="fixed inset-0 z-[120]">
          <TaskApprovalDialog
            consent={desktopApprovalConsent}
            busy={desktopApprovalBusy}
            onCancel={() => {
              if (!desktopApprovalBusy) setDesktopApprovalConsent(null);
            }}
            onConfirm={() => void confirmDesktopApproval()}
          />
        </div>
      )}
    </>
  );
}
