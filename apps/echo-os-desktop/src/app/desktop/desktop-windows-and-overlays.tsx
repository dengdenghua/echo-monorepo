import { AppOpenChoice } from "@/appliance/app-open-choice";
import { findWorkbenchApp } from "@/core/workbench/apps";
import { workbenchRoute } from "@/core/router/desktop-workspace-route";
import { lazy, Suspense } from "react";
import { PictureInPicture2Icon } from "lucide-react";
import { toast } from "sonner";
const TaskApprovalDialog = lazy(() =>
  import("@/appliance/task-approval-dialog").then((m) => ({
    default: m.TaskApprovalDialog,
  })),
);
const DesktopOperatorPip = lazy(() =>
  import("@/appliance/desktop-operator-pip").then((m) => ({
    default: m.DesktopOperatorPip,
  })),
);
const AmbientMemorySentinelSheet = lazy(() =>
  import("@/appliance/ambient-memory-sentinel-sheet").then((m) => ({
    default: m.AmbientMemorySentinelSheet,
  })),
);
const EphemeralResultSurface = lazy(() =>
  import("@/appliance/ephemeral-result-surface").then((m) => ({
    default: m.EphemeralResultSurface,
  })),
);
const AutomationSetupDrawer = lazy(() =>
  import("@/appliance/automation-setup-drawer").then((m) => ({
    default: m.AutomationSetupDrawer,
  })),
);
import { cn } from "@/lib/utils";
import { HighRiskApprovalDialog } from "@/appliance/high-risk-approval-dialog";
import { SystemAppWindowProvider, systemAppForWindow } from "@/appliance/system-app-window";
import { AppWindow, computeWindowPresetGeometry } from "@/appliance/app-window";
import { WindowSwitcherHud } from "@/appliance/window-switcher-hud";
import { MacAboutDialog, MacControlCenter, MacLaunchpad, MacLiquidGlassPanel, MacNotificationCenter, MacSpotlight, MacSystemActionDialog } from "@/appliance/macos-shell";
import { MissionControl } from "@/appliance/mission-control";
import { playSystemSound } from "@/appliance/desktop-audio-feedback";

import type { DesktopShellState } from "./use-desktop-items-and-dock";

export function DesktopWindowsAndOverlays({ state }: { state: DesktopShellState }) {
  const { navigate, spotlightOpen, launchpadOpen, controlCenterOpen, notificationsOpen, liquidGlassOpen, aboutOpen, setOverlay, query, setQuery, appOpenChoice, setAppOpenChoice, nativeNotifications, notificationServiceAvailable, visibleDesktopApps, agentDesktopHealth, taskProjection, desktopAutomationBinding, operatorPipOpen, setOperatorPipOpen, automationSetupOpen, setAutomationSetupOpen, activeAutomationThreadId, handleAutomationBindingChange, desktopMode, setDesktopMode, windows, minimized, focusedWin, geometries, windowStack, closeWindow, minimizeWindow, restoreWindow, focusWindow, updateWindowGeometry, switcherState, setSwitcherState, openBrowser, trustedMcpCount, memorySentinelOpen, setMemorySentinelOpen, intentInsertTextRef, handleHandoffTaskToTV, ephemeralResultTask, setEphemeralResultTask, handleDismissEphemeralTask, desktopApprovalConsent, setDesktopApprovalConsent, desktopApprovalBusy, desktopTheme, handleSelectDesktopTheme, liquidGlassStyle, liquidGlassIntensity, liquidGlassTuning, setLiquidGlassStyle, setLiquidGlassIntensity, patchLiquidGlassTuning, resetLiquidGlass, pendingAppControl, setPendingAppControl, openLiquidGlass, openSystemSettings, missionControlOpen, setMissionControlOpen, systemControls, availableSystemActions, pendingSystemAction, systemActionBusy, systemActionError, applySystemControl, requestSystemAction, cancelSystemAction, confirmSystemAction, webSession, systemUpdateCapabilities, systemUpdateStatus, systemUpdateBusy, refreshSystemUpdate, applySystemUpdate, dismissNativeNotification, clearNativeNotifications, openApp, executeInstantDesktopAction, confirmAppControl, macShellApps, submit, confirmDesktopApproval, openTaskThread, spotlightWindows, spotlightCommands, spotlightAgents, spotlightTasks, closeSystemApp, pairedSplitWindows, handleSplitDividerPointerDown, renderSystemApp, boundAutomationTargetLabel, activeAutomationTask, openComputerConsole, dispatchDesktopIntent } = state;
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
              left: pairedSplitWindows.left.geom.x + pairedSplitWindows.left.geom.w - 3,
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

      {/* System-owned surfaces are siblings of application windows so their
          z-index is not trapped inside the desktop-content stacking context. */}
      <MacSpotlight
        open={spotlightOpen}
        query={query}
        apps={macShellApps}
        windows={spotlightWindows}
        quickCommands={spotlightCommands}
        agents={spotlightAgents}
        recentTasks={spotlightTasks}
        onQueryChange={setQuery}
        onClose={() => setOverlay("spotlight", false)}
        onSubmit={submit}
        onExecuteInstantAction={executeInstantDesktopAction}
        onDispatchIntent={(prompt) => {
          void dispatchDesktopIntent(prompt);
        }}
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
      <WindowSwitcherHud
        open={switcherState.open}
        items={switcherState.items}
        selectedIndex={switcherState.selectedIndex}
        onSelect={(id) => {
          playSystemSound("snap");
          restoreWindow(id);
          setSwitcherState({ open: false, items: [], selectedIndex: 0 });
        }}
        onCloseWindow={(id) => {
          playSystemSound("toggle");
          const sys = systemAppForWindow(id);
          if (sys) closeSystemApp(sys);
          else closeWindow(id);
          setSwitcherState((prev) => {
            const nextItems = prev.items.filter((item) => item.id !== id);
            if (nextItems.length === 0) {
              return { open: false, items: [], selectedIndex: 0 };
            }
            return {
              open: true,
              items: nextItems,
              selectedIndex: Math.min(prev.selectedIndex, nextItems.length - 1),
            };
          });
        }}
        onClose={() =>
          setSwitcherState({ open: false, items: [], selectedIndex: 0 })
        }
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

      {memorySentinelOpen && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}

      {ephemeralResultTask && (
        <Suspense fallback={null}>
          <EphemeralResultSurface
            task={ephemeralResultTask}
            onClose={() => setEphemeralResultTask(null)}
            onDismiss={(task) => handleDismissEphemeralTask(task.id)}
            onOpenWorkbench={(task, artifact) => {
              setEphemeralResultTask(null);
              openTaskThread(task, artifact);
            }}
            onFollowUp={(task, prompt) => {
              setEphemeralResultTask(null);
              void dispatchDesktopIntent(prompt, task.agentId ?? undefined);
            }}
            onHandoffToTV={(task) => handleHandoffTaskToTV(task)}
          />
        </Suspense>
      )}

      {automationSetupOpen && (
        <Suspense fallback={null}>
          <AutomationSetupDrawer
            open={automationSetupOpen}
            onClose={() => setAutomationSetupOpen(false)}
            onOpenBrowser={() => {
              setAutomationSetupOpen(false);
              setDesktopMode("workspace");
              openBrowser();
            }}
            onOpenComputerConsole={() => {
              setAutomationSetupOpen(false);
              openComputerConsole();
            }}
            onOpenOperatorPip={() => {
              setAutomationSetupOpen(false);
              setOperatorPipOpen(true);
            }}
          />
        </Suspense>
      )}

      {operatorPipOpen && (
        <Suspense fallback={null}>
          <DesktopOperatorPip
            open={operatorPipOpen}
            onClose={() => setOperatorPipOpen(false)}
            binding={desktopAutomationBinding}
            activeThreadId={
              activeAutomationThreadId ?? activeAutomationTask?.threadId ?? null
            }
            activeTaskTitle={activeAutomationTask?.title ?? null}
            onOpenComputerConsole={openComputerConsole}
            onOpenBrowser={() => {
              setDesktopMode("workspace");
              openBrowser();
            }}
            onReleaseBinding={() => handleAutomationBindingChange(null)}
          />
        </Suspense>
      )}

      {!operatorPipOpen &&
        (desktopAutomationBinding !== null ||
          Boolean(activeAutomationTask)) && (
          <button
            type="button"
            data-testid="desktop-operator-floating-pill"
            data-desktop-interactive
            onClick={() => setOperatorPipOpen(true)}
            className="fixed right-5 top-11 z-[95] inline-flex items-center gap-1.5 rounded-full border border-cyan-400/40 bg-card/85 px-3 py-1.5 text-xs font-medium text-foreground shadow-lg backdrop-blur-xl transition-transform hover:scale-[1.03] active:scale-[0.98]"
          >
            <span className="size-2 animate-pulse rounded-full bg-emerald-400" />
            <PictureInPicture2Icon className="size-3.5 text-core" />
            <span>
              {boundAutomationTargetLabel
                ? `实况接管 · ${boundAutomationTargetLabel}`
                : "实况接管中"}
            </span>
          </button>
        )}

      {desktopApprovalConsent && (
        <div data-desktop-interactive className="fixed inset-0 z-[120]">
          <Suspense fallback={null}>
            <TaskApprovalDialog
              consent={desktopApprovalConsent}
              busy={desktopApprovalBusy}
              onCancel={() => {
                if (!desktopApprovalBusy) setDesktopApprovalConsent(null);
              }}
              onConfirm={() => void confirmDesktopApproval()}
            />
          </Suspense>
        </div>
      )}
    </>
  );
}
