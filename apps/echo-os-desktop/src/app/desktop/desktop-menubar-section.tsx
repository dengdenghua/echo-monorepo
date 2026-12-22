import { lazy, Suspense } from "react";
import { MonitorSmartphoneIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { chooseShellMode } from "@/core/router/shell-mode";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import { AiNetworkPulse } from "@/appliance/ai-network-pulse";
import type { DesktopMode, DesktopTheme } from "@/appliance/intent-desktop-surface";
import { computeWindowPresetGeometry } from "@/appliance/app-window";
import type { EchoTaskProjection } from "@/appliance/task-space";
import { MacMenuBar } from "@/appliance/shell/mac-shell-core";
import { MacDynamicPill } from "@/appliance/shell/mac-dynamic-pill";
import { MacWorkspaceDropdown } from "@/appliance/shell/mac-workspace-dropdown";
import type { useDesktopOverlays } from "@/appliance/use-desktop-overlays";
import type { useSystemControls } from "@/appliance/use-system-controls";
import { DESKTOP_WORKBENCH_APP } from "./desktop-apps-registry";
import { buildPhoneMirrorWindow } from "./desktop-lazy-apps";
import type { DesktopAgentSummary, useDesktopApprovals } from "./use-desktop-approvals";
import type { useDesktopWindowActions } from "./use-desktop-window-actions";
import type { useDesktopAppLauncher } from "./use-desktop-app-launcher";
import type { useDesktopSuggestions } from "./use-desktop-suggestions";
import type { useDesktopIntentRunner } from "./use-desktop-intent-runner";
import type { useDesktopNotifications } from "./use-desktop-notifications";

const SuperDevicePopover = lazy(() =>
  import("@/appliance/super-device-popover").then((m) => ({
    default: m.SuperDevicePopover,
  })),
);

interface DesktopMenuBarSectionProps {
  navigate: (to: string) => void;
  isDeviceOperator: boolean;
  desktopMode: DesktopMode;
  setDesktopMode: (mode: DesktopMode) => void;
  focusMode: boolean;
  handleToggleDesktopMode: () => void;
  toggleFocusMode: () => void;
  desktopTheme: DesktopTheme;
  handleToggleDesktopTheme: () => void;
  onCycleWallpaper?: () => void;
  wallpaperLabel?: string;
  desktopAgents: readonly DesktopAgentSummary[];
  tasks: readonly EchoTaskProjection[] | undefined;
  overlays: ReturnType<typeof useDesktopOverlays>;
  systemControlsState: ReturnType<typeof useSystemControls>;
  windowActions: ReturnType<typeof useDesktopWindowActions>;
  appLauncher: ReturnType<typeof useDesktopAppLauncher>;
  suggestionsState: ReturnType<typeof useDesktopSuggestions>;
  approvals: ReturnType<typeof useDesktopApprovals>;
  intentRunner: ReturnType<typeof useDesktopIntentRunner>;
  notificationsState: ReturnType<typeof useDesktopNotifications>;
  onToggleMissionControl: () => void;
}

export function DesktopMenuBarSection({
  navigate,
  isDeviceOperator,
  desktopMode,
  setDesktopMode,
  focusMode,
  handleToggleDesktopMode,
  toggleFocusMode,
  desktopTheme,
  handleToggleDesktopTheme,
  onCycleWallpaper,
  wallpaperLabel,
  desktopAgents,
  tasks,
  overlays,
  systemControlsState,
  windowActions,
  appLauncher,
  suggestionsState,
  approvals,
  intentRunner,
  notificationsState,
  onToggleMissionControl,
}: DesktopMenuBarSectionProps) {
  const superDeviceTriggerStub = (
    <div className="relative">
      <button
        type="button"
        data-testid="super-device-trigger"
        className={cn(
          "mac-status-icon relative",
          appLauncher.superDeviceOpen && "is-active",
        )}
        aria-label="超级终端"
        aria-expanded={appLauncher.superDeviceOpen}
        title="超级终端 · 3D 空间流转与多屏协同"
        onMouseEnter={() => void import("@/appliance/super-device-popover")}
        onClick={() => {
          appLauncher.setSuperDeviceMounted(true);
          appLauncher.setSuperDeviceOpen(true);
        }}
      >
        <MonitorSmartphoneIcon className="size-[15px]" aria-hidden />
        {suggestionsState.onlineAndroidDeviceCount > 0 && (
          <span
            aria-hidden
            className="absolute right-1 top-1 size-1.5 rounded-full bg-emerald-500 ring-1 ring-background"
          />
        )}
      </button>
    </div>
  );

  return (
    <MacMenuBar
      superDevice={
        appLauncher.superDeviceMounted ? (
          <Suspense fallback={superDeviceTriggerStub}>
            <SuperDevicePopover
              open={appLauncher.superDeviceOpen}
              onOpenChange={appLauncher.setSuperDeviceOpen}
              onOpenTV={() => navigate(chooseShellMode("tv"))}
              onOpenPhoneMirror={appLauncher.openPhoneMirror}
              onOpenPhoneCollab={(device) => {
                if (device) {
                  setDesktopMode("workspace");
                  windowActions.ensureWorkbenchWindow(
                    computeWindowPresetGeometry("left"),
                  );
                  const id = `phone-mirror:${device.id}`;
                  windowActions.openWindow(
                    buildPhoneMirrorWindow({
                      id,
                      deviceId: device.id,
                      title: `${[device.brand, device.model].filter(Boolean).join(" ") || device.id} · 手机协同`,
                      onClose: () => windowActions.closeWindow(id),
                      onRelayToWorkbench: windowActions.relayContextToWorkbench,
                      onOpenDeviceLink: () => {
                        windowActions.setDeviceLinkIntent("phone-mirror");
                        windowActions.setDeviceLinkOpen(true);
                      },
                    }),
                    computeWindowPresetGeometry("right"),
                  );
                } else {
                  windowActions.applyOfficeLayoutPreset("phone-collab");
                }
              }}
              onOpenDeviceLink={(intent) => {
                windowActions.setDeviceLinkIntent(intent ?? "devices");
                windowActions.setDeviceLinkOpen(true);
              }}
              onRelayToWorkbench={windowActions.relayContextToWorkbench}
              activeBrowserUrl={
                windowActions.windows.find(
                  (entry) => entry.id === "system:browser",
                )?.url
              }
            />
          </Suspense>
        ) : (
          superDeviceTriggerStub
        )
      }
      modelStatus={
        <AiNetworkPulse
          className="mac-menu-ai"
          liveMode
          activeTaskCount={approvals.activeTaskCount}
          agents={desktopAgents.map((agent) => ({
            id: agent.id,
            name: agent.name,
            description: agent.description,
          }))}
          trustedMcpCount={suggestionsState.trustedMcpCount}
          boundTargetLabel={intentRunner.boundAutomationTargetLabel}
          onOpenWorkbench={() =>
            appLauncher.openApp(DESKTOP_WORKBENCH_APP, taskWorkspaceRoute({}))
          }
          onOpenSettings={() => appLauncher.openSystemAgentSettings("models")}
          onOpenOperatorPip={() => intentRunner.setOperatorPipOpen(true)}
          onOpenAutomationSetup={() =>
            intentRunner.setAutomationSetupOpen(true)
          }
          onOpenBrowser={() => {
            setDesktopMode("workspace");
            windowActions.openBrowser();
          }}
          onOpenPhoneMirror={appLauncher.openPhoneMirror}
        />
      }
      activeApp={windowActions.menuBarActiveApp}
      controlCenterOpen={overlays.controlCenterOpen}
      notificationsOpen={overlays.notificationsOpen}
      liquidGlassOpen={overlays.liquidGlassOpen}
      onOpenSpotlight={appLauncher.openSpotlight}
      onToggleControlCenter={appLauncher.toggleControlCenter}
      onToggleNotifications={appLauncher.toggleNotifications}
      desktopTheme={desktopTheme}
      onToggleTheme={handleToggleDesktopTheme}
      onCycleWallpaper={onCycleWallpaper}
      wallpaperLabel={wallpaperLabel}
      onOpenAbout={() => overlays.setOverlay("about", true)}
      onOpenTV={() => navigate(chooseShellMode("tv"))}
      onOpenFiles={appLauncher.openFinder}
      onOpenSettings={appLauncher.openSystemSettings}
      appStoreAvailable
      onOpenAppStore={appLauncher.openAppStore}
      onOpenLaunchpad={() => overlays.setOverlay("launchpad", true)}
      onToggleMissionControl={onToggleMissionControl}
      systemCapabilities={systemControlsState.availableSystemActions}
      systemControls={systemControlsState.systemControls}
      onLockScreen={systemControlsState.lockScreen}
      onSystemAction={systemControlsState.requestSystemAction}
      notificationCount={
        notificationsState.nativeNotifications.length +
        notificationsState.desktopEventNotifications.length
      }
      desktopMode={desktopMode}
      focusMode={focusMode}
      onToggleDesktopMode={handleToggleDesktopMode}
      onToggleFocusMode={toggleFocusMode}
      onOpenWorkbench={() =>
        appLauncher.openApp(DESKTOP_WORKBENCH_APP, taskWorkspaceRoute({}))
      }
      onOpenBrowser={() => {
        setDesktopMode("workspace");
        windowActions.openBrowser();
      }}
      pendingApprovalCount={approvals.waitingApprovalCount}
      onOpenTaskSpace={() => windowActions.setTaskSpaceOpen(true)}
      onOpenDecisionInbox={
        isDeviceOperator
          ? () => windowActions.setDecisionInboxOpen(true)
          : undefined
      }
      onOpenMemorySentinel={() => suggestionsState.setMemorySentinelOpen(true)}
      centerContent={
        <div className="flex h-full items-center gap-1.5">
          <MacWorkspaceDropdown
            desktopMode={desktopMode}
            onToggleMode={handleToggleDesktopMode}
            focusMode={focusMode}
            onToggleFocusMode={toggleFocusMode}
            onApplyLayoutPreset={windowActions.applyOfficeLayoutPreset}
            onAutoTile={windowActions.autoTileActiveSpace}
            spaces={windowActions.desktopSpaces.spaces}
            activeSpaceId={windowActions.desktopSpaces.activeSpaceId}
            onSelectSpace={windowActions.desktopSpaces.switchSpace}
            onDeleteSpace={windowActions.desktopSpaces.deleteSpace}
            onCreateSpace={() => {
              windowActions.desktopSpaces.createSpace();
            }}
          />
          <MacDynamicPill
            activeTaskCount={approvals.activeTaskCount}
            pendingApprovalCount={approvals.waitingApprovalCount}
            focusMode={focusMode}
            liveTasks={[...approvals.dynamicPillLiveTasks]}
            onOpenTaskSpace={() => windowActions.setTaskSpaceOpen(true)}
            onOpenTask={(taskId) => windowActions.openTaskSpace(taskId)}
            onApproveTask={(taskId, decision) => {
              const targetTask = (tasks ?? []).find(
                (entry) => entry.id === taskId,
              );
              if (targetTask) {
                approvals.handleRequestDesktopApprovalDecision(
                  targetTask,
                  decision === "approve",
                );
              } else {
                windowActions.openTaskSpace(taskId);
              }
            }}
            onOpenDeviceLink={() => {
              windowActions.setDeviceLinkIntent("devices");
              windowActions.setDeviceLinkOpen(true);
            }}
            onOpenWorkbench={() =>
              appLauncher.openApp(DESKTOP_WORKBENCH_APP, taskWorkspaceRoute({}))
            }
          />
        </div>
      }
    />
  );
}
