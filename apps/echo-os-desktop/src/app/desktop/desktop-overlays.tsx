import { lazy, Suspense } from "react";
import { PictureInPicture2Icon } from "lucide-react";
import { toast } from "sonner";
import { findWorkbenchApp } from "@/core/workbench/apps";
import { formatDriveReferenceMention } from "@/core/organizations/drive-mention";
import { workbenchRoute } from "@/core/router/desktop-workspace-route";
import type { DesktopMode } from "@/appliance/intent-desktop-surface";
import type { useDesktopAppearance } from "@/appliance/use-desktop-appearance";
import type { useDesktopOverlays } from "@/appliance/use-desktop-overlays";
import { systemAppForWindow } from "@/appliance/system-app-window";
import type { MacShellApp } from "@/appliance/shell/mac-shell-types";
import type { EchoTaskProjectionResponse } from "@/appliance/task-space";
import type { AgentDesktopHealth } from "@/appliance/agent-health";
import type { useSystemControls } from "@/appliance/use-system-controls";
import type { useSystemUpdates } from "@/appliance/use-system-updates";
import { playSystemSound } from "@/appliance/desktop-audio-feedback";
import type { DesktopApp } from "./desktop-apps-registry";
import type { useDesktopWindowActions } from "./use-desktop-window-actions";
import type { useDesktopAppLauncher } from "./use-desktop-app-launcher";
import type { useDesktopSuggestions } from "./use-desktop-suggestions";
import type { useDesktopApprovals } from "./use-desktop-approvals";
import type { useDesktopNotifications } from "./use-desktop-notifications";
import type { useDesktopShortcuts } from "./use-desktop-shortcuts";
import type { useDesktopSpotlight } from "./use-desktop-spotlight";
import type { useDesktopIntentRunner } from "./use-desktop-intent-runner";

const MacSpotlight = lazy(() =>
  import("@/appliance/shell/mac-spotlight").then((m) => ({
    default: m.MacSpotlight,
  })),
);
const AppOpenChoice = lazy(() =>
  import("@/appliance/app-open-choice").then((m) => ({
    default: m.AppOpenChoice,
  })),
);
const MacLaunchpad = lazy(() =>
  import("@/appliance/shell/mac-launchpad").then((m) => ({
    default: m.MacLaunchpad,
  })),
);
const MissionControl = lazy(() =>
  import("@/appliance/mission-control").then((m) => ({
    default: m.MissionControl,
  })),
);
const WindowSwitcherHud = lazy(() =>
  import("@/appliance/window-switcher-hud").then((m) => ({
    default: m.WindowSwitcherHud,
  })),
);
const MacControlCenter = lazy(() =>
  import("@/appliance/shell/mac-control-center").then((m) => ({
    default: m.MacControlCenter,
  })),
);
const MacLiquidGlassPanel = lazy(() =>
  import("@/appliance/shell/mac-system-dialogs").then((m) => ({
    default: m.MacLiquidGlassPanel,
  })),
);
const MacNotificationCenter = lazy(() =>
  import("@/appliance/shell/mac-control-center").then((m) => ({
    default: m.MacNotificationCenter,
  })),
);
const MacAboutDialog = lazy(() =>
  import("@/appliance/shell/mac-system-dialogs").then((m) => ({
    default: m.MacAboutDialog,
  })),
);
const MacSystemActionDialog = lazy(() =>
  import("@/appliance/shell/mac-system-action-dialog").then((m) => ({
    default: m.MacSystemActionDialog,
  })),
);
const HighRiskApprovalDialog = lazy(() =>
  import("@/appliance/high-risk-approval-dialog").then((m) => ({
    default: m.HighRiskApprovalDialog,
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
const DesktopOperatorPip = lazy(() =>
  import("@/appliance/desktop-operator-pip").then((m) => ({
    default: m.DesktopOperatorPip,
  })),
);
const TaskApprovalDialog = lazy(() =>
  import("@/appliance/task-approval-dialog").then((m) => ({
    default: m.TaskApprovalDialog,
  })),
);

interface DesktopOverlaysProps {
  navigate: (to: string) => void;
  setDesktopMode: (mode: DesktopMode) => void;
  focusMode: boolean;
  toggleFocusMode: () => void;
  launchpadMounted: boolean;
  macShellApps: MacShellApp[];
  visibleDesktopApps: readonly DesktopApp[];
  agentDesktopHealth: AgentDesktopHealth;
  taskProjection: EchoTaskProjectionResponse | null;
  overlays: ReturnType<typeof useDesktopOverlays>;
  appearance: ReturnType<typeof useDesktopAppearance>;
  systemControlsState: ReturnType<typeof useSystemControls>;
  systemUpdatesState: ReturnType<typeof useSystemUpdates>;
  windowActions: ReturnType<typeof useDesktopWindowActions>;
  appLauncher: ReturnType<typeof useDesktopAppLauncher>;
  suggestionsState: ReturnType<typeof useDesktopSuggestions>;
  approvals: ReturnType<typeof useDesktopApprovals>;
  notificationsState: ReturnType<typeof useDesktopNotifications>;
  shortcuts: ReturnType<typeof useDesktopShortcuts>;
  spotlight: ReturnType<typeof useDesktopSpotlight>;
  intentRunner: ReturnType<typeof useDesktopIntentRunner>;
}

export function DesktopOverlays({
  navigate,
  setDesktopMode,
  focusMode,
  toggleFocusMode,
  launchpadMounted,
  macShellApps,
  visibleDesktopApps,
  agentDesktopHealth,
  taskProjection,
  overlays,
  appearance,
  systemControlsState,
  systemUpdatesState,
  windowActions,
  appLauncher,
  suggestionsState,
  approvals,
  notificationsState,
  shortcuts,
  spotlight,
  intentRunner,
}: DesktopOverlaysProps) {
  return (
    <>
      {overlays.spotlightOpen && (
        <Suspense fallback={null}>
          <MacSpotlight
            open={overlays.spotlightOpen}
            query={spotlight.query}
            apps={macShellApps}
            windows={spotlight.spotlightWindows}
            quickCommands={spotlight.spotlightCommands}
            agents={spotlight.spotlightAgents}
            recentTasks={spotlight.spotlightTasks}
            onQueryChange={spotlight.setQuery}
            onClose={() => overlays.setOverlay("spotlight", false)}
            onSubmit={spotlight.submit}
            onExecuteInstantAction={intentRunner.executeInstantDesktopAction}
            onRelayClipboardItem={(clip) => {
              windowActions.relayContextToWorkbench({
                title: "剪贴板上下文",
                prompt: clip.text,
              });
            }}
            onSelectDriveFile={(item) => {
              const refTag = formatDriveReferenceMention(
                {
                  org_id: item.org_id,
                  drive_id: item.drive_id,
                  space: item.space,
                  scope_id: item.scope_id,
                  path: item.rel_path,
                },
                item.file_name,
              );
              windowActions.relayContextToWorkbench({
                title: item.file_name,
                prompt: `请读取并分析企业云盘文件 ${refTag} 「${item.rel_path}」，提炼核心要点与可执行建议。${item.snippet ? `\n相关摘要：${item.snippet}` : ""}`,
              });
            }}
            onSelectAllDriveFiles={(items) => {
              const tags = items
                .map((item) =>
                  formatDriveReferenceMention(
                    {
                      org_id: item.org_id,
                      drive_id: item.drive_id,
                      space: item.space,
                      scope_id: item.scope_id,
                      path: item.rel_path,
                    },
                    item.file_name,
                  ),
                )
                .join("、");
              windowActions.relayContextToWorkbench({
                title: `多文档联合分析（${items.length} 份）`,
                prompt: `请跨文档综合分析以下企业云盘资料：${tags}，梳理核心要点、数据对照与下一步行动方案。`,
              });
            }}
            onDispatchIntent={(prompt) => {
              void intentRunner.dispatchDesktopIntent(prompt);
            }}
          />
        </Suspense>
      )}
      {appLauncher.appOpenChoice && (
        <Suspense fallback={null}>
          <AppOpenChoice
            name={appLauncher.appOpenChoice.name}
            presentation={
              findWorkbenchApp(appLauncher.appOpenChoice.route ?? "")
                ?.presentation
            }
            supportedPresentations={
              findWorkbenchApp(appLauncher.appOpenChoice.route ?? "")
                ?.supportedPresentations
            }
            onClose={() => appLauncher.setAppOpenChoice(null)}
            onStandalone={() => {
              const selected = appLauncher.appOpenChoice;
              appLauncher.setAppOpenChoice(null);
              if (selected) appLauncher.openApp(selected);
            }}
            onWorkbench={() => {
              const selected = appLauncher.appOpenChoice;
              appLauncher.setAppOpenChoice(null);
              const current = visibleDesktopApps.find(
                (app) => app.route === selected?.route,
              );
              if (current) navigate(workbenchRoute(current.route));
              else toast.info("应用当前不可用，请在应用中心查看。");
            }}
          />
        </Suspense>
      )}
      {launchpadMounted && (
        <Suspense fallback={null}>
          <MacLaunchpad
            open={overlays.launchpadOpen}
            apps={macShellApps}
            onClose={() => overlays.setOverlay("launchpad", false)}
          />
        </Suspense>
      )}
      {shortcuts.missionControlOpen && (
        <Suspense fallback={null}>
          <MissionControl
            open={shortcuts.missionControlOpen}
            windows={[...windowActions.windows]}
            activeWindowId={windowActions.focusedWin}
            spaces={windowActions.desktopSpaces.spaces}
            activeSpaceId={windowActions.desktopSpaces.activeSpaceId}
            windowSpaceMap={windowActions.desktopSpaces.windowSpaceMap}
            onSelectSpace={windowActions.desktopSpaces.switchSpace}
            onCreateSpace={() => {
              const created = windowActions.desktopSpaces.createSpace();
              if (created) toast.info(`已创建 ${created.name}`);
            }}
            onDeleteSpace={windowActions.desktopSpaces.deleteSpace}
            onMoveWindowToSpace={(winId, spaceId) => {
              windowActions.desktopSpaces.moveWindowToSpace(winId, spaceId);
              playSystemSound("snap");
            }}
            onApplyLayoutPreset={windowActions.applyOfficeLayoutPreset}
            onAutoTile={windowActions.autoTileActiveSpace}
            onHandoffToTV={(winId) => {
              const target = windowActions.windows.find((w) => w.id === winId);
              if (target) {
                windowActions.handoffWindowToTV(target);
                shortcuts.setMissionControlOpen(false);
              }
            }}
            onSelectWindow={(id) => {
              playSystemSound("snap");
              windowActions.focusWindow(id);
              shortcuts.setMissionControlOpen(false);
            }}
            onCloseWindow={(id) => {
              playSystemSound("toggle");
              const app = systemAppForWindow(id);
              if (app) windowActions.closeSystemApp(app);
              else windowActions.closeWindow(id);
            }}
            onClose={() => {
              playSystemSound("whoosh");
              shortcuts.setMissionControlOpen(false);
            }}
          />
        </Suspense>
      )}
      {shortcuts.switcherState.open && (
        <Suspense fallback={null}>
          <WindowSwitcherHud
            open={shortcuts.switcherState.open}
            items={shortcuts.switcherState.items}
            selectedIndex={shortcuts.switcherState.selectedIndex}
            onSelect={(id) => {
              playSystemSound("snap");
              windowActions.restoreWindow(id);
              shortcuts.setSwitcherState({
                open: false,
                items: [],
                selectedIndex: 0,
              });
            }}
            onCloseWindow={(id) => {
              playSystemSound("toggle");
              const sys = systemAppForWindow(id);
              if (sys) windowActions.closeSystemApp(sys);
              else windowActions.closeWindow(id);
              shortcuts.setSwitcherState((prev) => {
                const nextItems = prev.items.filter((item) => item.id !== id);
                if (nextItems.length === 0) {
                  return { open: false, items: [], selectedIndex: 0 };
                }
                return {
                  open: true,
                  items: nextItems,
                  selectedIndex: Math.min(
                    prev.selectedIndex,
                    nextItems.length - 1,
                  ),
                };
              });
            }}
            onClose={() =>
              shortcuts.setSwitcherState({
                open: false,
                items: [],
                selectedIndex: 0,
              })
            }
          />
        </Suspense>
      )}
      {overlays.controlCenterOpen && (
        <Suspense fallback={null}>
          <MacControlCenter
            open={overlays.controlCenterOpen}
            onClose={() => overlays.setOverlay("controlCenter", false)}
            onOpenSettings={appLauncher.openSystemSettings}
            onOpenLiquidGlass={appLauncher.openLiquidGlass}
            onOpenSuperDevice={() => appLauncher.setSuperDeviceOpen(true)}
            desktopTheme={appearance.theme}
            onSelectDesktopTheme={appearance.setTheme}
            focusMode={focusMode}
            onToggleFocusMode={toggleFocusMode}
            systemControls={systemControlsState.systemControls}
            onSetWifiEnabled={(enabled) =>
              systemControlsState.applySystemControl("Wi-Fi", () =>
                window.echo!.systemControls!.setWifiEnabled(enabled),
              )
            }
            onSetBluetoothEnabled={(enabled) =>
              systemControlsState.applySystemControl("蓝牙", () =>
                window.echo!.systemControls!.setBluetoothEnabled(enabled),
              )
            }
            onSetAudioVolume={(percentage) =>
              systemControlsState.applySystemControl("音量", () =>
                window.echo!.systemControls!.setAudioVolume(percentage),
              )
            }
            onToggleAudioMute={(muted) =>
              systemControlsState.applySystemControl("静音", () =>
                window.echo?.systemControls?.setAudioMuted?.(muted) ??
                Promise.resolve({ ok: false, error: "mute_unavailable" }),
              )
            }
            onSetDisplayBrightness={(percentage) =>
              systemControlsState.applySystemControl("显示器亮度", () =>
                window.echo!.systemControls!.setDisplayBrightness(percentage),
              )
            }
          />
        </Suspense>
      )}
      {overlays.liquidGlassOpen && (
        <Suspense fallback={null}>
          <MacLiquidGlassPanel
            open={overlays.liquidGlassOpen}
            style={appearance.liquidGlassStyle}
            intensity={appearance.liquidGlassIntensity}
            tuning={appearance.liquidGlassTuning}
            desktopTheme={appearance.theme}
            onDesktopThemeChange={appearance.setTheme}
            onStyleChange={appearance.setLiquidGlassStyle}
            onIntensityChange={appearance.setLiquidGlassIntensity}
            onTuningChange={appearance.patchLiquidGlassTuning}
            onResetTuning={appearance.resetLiquidGlass}
            onClose={() => overlays.setOverlay("liquidGlass", false)}
          />
        </Suspense>
      )}
      {overlays.notificationsOpen && (
        <Suspense fallback={null}>
          <MacNotificationCenter
            open={overlays.notificationsOpen}
            onClose={() => overlays.setOverlay("notifications", false)}
            notifications={notificationsState.nativeNotifications}
            actionableItems={notificationsState.desktopEventNotifications}
            nativeServiceAvailable={
              notificationsState.notificationServiceAvailable
            }
            onDismiss={(notificationId) => {
              void notificationsState.dismissNativeNotification(notificationId);
            }}
            onClear={() => {
              void notificationsState.clearNativeNotifications();
            }}
          />
        </Suspense>
      )}
      {overlays.aboutOpen && (
        <Suspense fallback={null}>
          <MacAboutDialog
            open={overlays.aboutOpen}
            onClose={() => overlays.setOverlay("about", false)}
            onOpenSettings={appLauncher.openSystemSettings}
            agentHealth={agentDesktopHealth}
            updateStatus={systemUpdatesState.status}
            updateCapabilities={systemUpdatesState.capabilities}
            updateBusy={systemUpdatesState.busy}
            onRefreshUpdate={() => void systemUpdatesState.refresh()}
            onApplyUpdate={() => void systemUpdatesState.apply()}
            onRestart={
              systemControlsState.availableSystemActions.restart
                ? () => systemControlsState.requestSystemAction("restart")
                : undefined
            }
          />
        </Suspense>
      )}

      {systemControlsState.pendingSystemAction && (
        <Suspense fallback={null}>
          <MacSystemActionDialog
            action={systemControlsState.pendingSystemAction}
            busy={systemControlsState.systemActionBusy}
            error={systemControlsState.systemActionError}
            onCancel={systemControlsState.cancelSystemAction}
            onConfirm={() => void systemControlsState.confirmSystemAction()}
            webSession={systemControlsState.webSession}
          />
        </Suspense>
      )}

      {appLauncher.pendingAppControl !== null && (
        <Suspense fallback={null}>
          <HighRiskApprovalDialog
            open={appLauncher.pendingAppControl !== null}
            title={`${appLauncher.pendingAppControl?.operation === "stop" ? "停止" : "启动"}“${appLauncher.pendingAppControl?.app.name ?? "应用"}”？`}
            description={
              appLauncher.pendingAppControl?.operation === "stop"
                ? "停止后应用页面将不可访问，但配置和 NAS 数据不会删除；之后可以随时重新启动。"
                : "启动容器会改变设备运行状态并占用存储、内存和网络端口，需要管理员本人复核。"
            }
            targetLabel={
              appLauncher.pendingAppControl?.app.description ||
              appLauncher.pendingAppControl?.app.image
            }
            confirmLabel={
              appLauncher.pendingAppControl?.operation === "stop"
                ? "确认停止"
                : "确认启动"
            }
            onCancel={() => appLauncher.setPendingAppControl(null)}
            onConfirm={appLauncher.confirmAppControl}
          />
        </Suspense>
      )}

      {suggestionsState.memorySentinelOpen && (
        <Suspense fallback={null}>
          <AmbientMemorySentinelSheet
            open={suggestionsState.memorySentinelOpen}
            onClose={() => suggestionsState.setMemorySentinelOpen(false)}
            auditIntegrity={taskProjection?.auditIntegrity ?? null}
            trustedMcpCount={suggestionsState.trustedMcpCount}
            onInsertCredentialHandle={(handle) => {
              const token = handle.startsWith("@") ? handle : `@${handle}`;
              suggestionsState.setMemorySentinelOpen(false);
              suggestionsState.intentInsertTextRef.current?.(token);
            }}
          />
        </Suspense>
      )}

      {suggestionsState.ephemeralResultTask && (
        <Suspense fallback={null}>
          <EphemeralResultSurface
            task={suggestionsState.ephemeralResultTask}
            onClose={() => suggestionsState.setEphemeralResultTask(null)}
            onDismiss={(task) =>
              suggestionsState.handleDismissEphemeralTask(task.id)
            }
            onOpenWorkbench={(task, artifact) => {
              suggestionsState.setEphemeralResultTask(null);
              windowActions.openTaskThread(task, artifact);
            }}
            onFollowUp={(task, prompt) => {
              suggestionsState.setEphemeralResultTask(null);
              void intentRunner.dispatchDesktopIntent(
                prompt,
                task.agentId ?? undefined,
              );
            }}
            onHandoffToTV={(task) =>
              suggestionsState.handleHandoffTaskToTV(task)
            }
          />
        </Suspense>
      )}

      {intentRunner.automationSetupOpen && (
        <Suspense fallback={null}>
          <AutomationSetupDrawer
            open={intentRunner.automationSetupOpen}
            onClose={() => intentRunner.setAutomationSetupOpen(false)}
            onOpenBrowser={() => {
              intentRunner.setAutomationSetupOpen(false);
              setDesktopMode("workspace");
              windowActions.openBrowser();
            }}
            onOpenComputerConsole={() => {
              intentRunner.setAutomationSetupOpen(false);
              windowActions.openComputerConsole();
            }}
            onOpenOperatorPip={() => {
              intentRunner.setAutomationSetupOpen(false);
              intentRunner.setOperatorPipOpen(true);
            }}
          />
        </Suspense>
      )}

      {intentRunner.operatorPipOpen && (
        <Suspense fallback={null}>
          <DesktopOperatorPip
            open={intentRunner.operatorPipOpen}
            onClose={() => intentRunner.setOperatorPipOpen(false)}
            binding={intentRunner.desktopAutomationBinding}
            activeThreadId={
              intentRunner.activeAutomationThreadId ??
              intentRunner.activeAutomationTask?.threadId ??
              null
            }
            activeTaskTitle={intentRunner.activeAutomationTask?.title ?? null}
            onOpenComputerConsole={windowActions.openComputerConsole}
            onOpenBrowser={() => {
              setDesktopMode("workspace");
              windowActions.openBrowser();
            }}
            onReleaseBinding={() =>
              intentRunner.handleAutomationBindingChange(null)
            }
          />
        </Suspense>
      )}

      {!intentRunner.operatorPipOpen &&
        (intentRunner.desktopAutomationBinding !== null ||
          Boolean(intentRunner.activeAutomationTask)) && (
          <button
            type="button"
            data-testid="desktop-operator-floating-pill"
            data-desktop-interactive
            onClick={() => intentRunner.setOperatorPipOpen(true)}
            className="fixed bottom-14 right-5 z-[45] inline-flex items-center gap-1.5 rounded-full border border-cyan-400/40 bg-card/85 px-3 py-1.5 text-xs font-medium text-foreground shadow-lg backdrop-blur-xl transition-transform hover:scale-[1.03] active:scale-[0.98]"
          >
            <span className="size-2 animate-pulse rounded-full bg-emerald-400" />
            <PictureInPicture2Icon className="size-3.5 text-core" />
            <span>
              {intentRunner.boundAutomationTargetLabel
                ? `实况接管 · ${intentRunner.boundAutomationTargetLabel}`
                : "实况接管中"}
            </span>
          </button>
        )}

      {approvals.desktopApprovalConsent && (
        <div data-desktop-interactive className="fixed inset-0 z-[120]">
          <Suspense fallback={null}>
            <TaskApprovalDialog
              consent={approvals.desktopApprovalConsent}
              busy={approvals.desktopApprovalBusy}
              onCancel={() => {
                if (!approvals.desktopApprovalBusy)
                  approvals.setDesktopApprovalConsent(null);
              }}
              onConfirm={() => void approvals.confirmDesktopApproval()}
            />
          </Suspense>
        </div>
      )}
    </>
  );
}
