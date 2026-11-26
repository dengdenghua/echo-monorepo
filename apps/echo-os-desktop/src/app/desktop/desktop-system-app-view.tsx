import {
  OPEN_DESKTOP_START_GUIDE_EVENT,
} from "@/appliance/desktop-start-guide";
import {
  desktopAgentDraft,
} from "@/appliance/desktop-agent-context";
import {
  taskWorkspaceRoute,
} from "@/core/router/task-workspace-route";
import {
  findWorkbenchApp,
} from "@/core/workbench/apps";
import {
  lazy,
  Suspense,
  type ReactNode,
} from "react";
import {
  toast,
} from "sonner";
import {
  DecisionInbox,
} from "@/appliance/decision-inbox";
import {
  agentAssetManagementRoute,
} from "@/appliance/agent-assets";
import {
  AccountSecurityPanel,
} from "@/appliance/account-security-panel";
import {
  FileManager,
} from "@/appliance/file-manager";
import {
  HubPanel,
} from "@/appliance/hub-panel";
import {
  PhotosPanel,
} from "@/appliance/photos-panel";
import {
  StorageCenterPanel,
} from "@/appliance/storage-center-panel";
import {
  DeviceLinkPanel,
} from "@/appliance/device-link-panel";
import {
  TaskSpacePanel,
} from "@/appliance/task-space-panel";
import {
  ActivityMonitorPanel,
} from "@/appliance/activity-monitor-panel";
import type {
  SystemAppId,
} from "@/appliance/system-app-window";
import {
  DESKTOP_WORKBENCH_APP,
} from "@/app/desktop/desktop-catalog";
const BrowserPage = lazy(() => import("@/app/browser/page"));
import type { DesktopCoreState } from "@/app/desktop/use-desktop-core";
import type { DesktopWindowsState } from "@/app/desktop/use-desktop-windows";
import type { DesktopAppsAndApprovalsState } from "@/app/desktop/use-desktop-apps-and-approvals";

export function renderDesktopSystemApp({
  app,
  core,
  wins,
  apps,
}: {
  app: SystemAppId;
  core: DesktopCoreState;
  wins: DesktopWindowsState;
  apps: DesktopAppsAndApprovalsState;
}): ReactNode {
  const {
    accountSecuritySection,
    agentSettingsSection,
    applySystemControl,
    availableSystemActions,
    decideTaskApproval,
    isDeviceOperator,
    lockScreen,
    nativeNotifications,
    notificationServiceAvailable,
    refreshTaskProjection,
    rerunTaskProjection,
    resumeTaskProjection,
    setApplianceAuthed,
    setApplianceRole,
    setOverlay,
    setWallpaper,
    systemControls,
    takeoverTaskProjection,
    taskProjection,
    taskProjectionError,
    taskProjectionLoading,
    taskSpaceFocus,
    user,
    visibleDesktopApps,
    wallpaper,
    workbenchAvailability,
  } = core;
  const {
    accountSecurityOpen,
    applySystemUpdate,
    browserSearchRequest,
    closeFilesApp,
    closePhotosApp,
    deviceLinkIntent,
    fileOpenRequest,
    fileOpenTrash,
    focusedWin,
    minimized,
    openApp,
    openFiles,
    openLiquidGlass,
    openPhoneMirror,
    openStorageSettings,
    openWorkspace,
    photoSearchRequest,
    refreshSystemUpdate,
    setAccountSecurityOpen,
    setDecisionInboxOpen,
    setDeviceLinkOpen,
    setFileManagerOpen,
    setFileOpenTrash,
    setHubOpen,
    setSettingsBusy,
    setShowWidget,
    setStorageCenterOpen,
    setTaskSpaceOpen,
    systemUpdateBusy,
    systemUpdateCapabilities,
    systemUpdateStatus,
  } = wins;
  const {
    nativeFileManagerApp,
    openHubApplianceApp,
    openNativeApp,
    openTaskSpace,
    refreshApplianceApps,
  } = apps;
  const renderSystemApp = (app: SystemAppId): ReactNode => {
    switch (app) {
      case "browser":
        return (
          <Suspense
            fallback={
              <p role="status" className="p-6 text-sm text-muted-foreground">
                正在打开 AI 浏览器…
              </p>
            }
          >
            <BrowserPage
              active={
                focusedWin === "system:browser" &&
                !minimized.has("system:browser")
              }
              searchRequest={browserSearchRequest}
            />
          </Suspense>
        );
      case "settings": {
        const rawUser = user?.username?.trim();
        const userDisplayName =
          user?.mobile ||
          user?.email ||
          (rawUser && !/^_*anonymous_*$/i.test(rawUser) ? rawUser : "") ||
          user?.actor_id ||
          undefined;
        return (
          <AccountSecurityPanel
            open={accountSecurityOpen}
            onBusyChange={setSettingsBusy}
            initialSection={accountSecuritySection}
            initialAgentSection={agentSettingsSection}
            isDeviceOperator={isDeviceOperator}
            userDisplayName={userDisplayName}
            userRoleLabel={isDeviceOperator ? "设备管理员" : "家庭成员"}
            onNavigateWorkspace={(path) => {
              setAccountSecurityOpen(false);
              openWorkspace(path);
            }}
            systemDeviceSettings={{
              controls: systemControls,
              wallpaper: wallpaper,
              notificationCount: nativeNotifications.length,
              notificationServiceAvailable,
              updateCapabilities: systemUpdateCapabilities,
              updateStatus: systemUpdateStatus,
              updateBusy: systemUpdateBusy,
              lockAvailable: availableSystemActions.lock,
              onSetWifiEnabled: (enabled) =>
                applySystemControl("Wi-Fi", () =>
                  window.echo!.systemControls!.setWifiEnabled(enabled),
                ),
              onSetBluetoothEnabled: (enabled) =>
                applySystemControl("蓝牙", () =>
                  window.echo!.systemControls!.setBluetoothEnabled(enabled),
                ),
              onSetAudioVolume: (percentage) =>
                applySystemControl("音量", () =>
                  window.echo!.systemControls!.setAudioVolume(percentage),
                ),
              onSetDisplayBrightness: (percentage) =>
                applySystemControl("显示器亮度", () =>
                  window.echo!.systemControls!.setDisplayBrightness(percentage),
                ),
              onWallpaperChange: setWallpaper,
              onOpenLiquidGlass: () => {
                setAccountSecurityOpen(false);
                openLiquidGlass();
              },
              onOpenNotifications: () => {
                setAccountSecurityOpen(false);
                setOverlay("notifications", true);
              },
              onLock: () => void lockScreen(),
              onRefreshUpdate: () => void refreshSystemUpdate(),
              onApplyUpdate: () => void applySystemUpdate(),
              onOpenGettingStarted: () => {
                setAccountSecurityOpen(false);
                window.dispatchEvent(new Event(OPEN_DESKTOP_START_GUIDE_EVENT));
              },
            }}
            onClose={() => setAccountSecurityOpen(false)}
            onSessionEnded={(message) => {
              setAccountSecurityOpen(false);
              setApplianceRole(null);
              setApplianceAuthed(false);
              toast.success(message);
            }}
          />
        );
      }
      case "activity-monitor":
        return (
          <ActivityMonitorPanel
            onClose={() => setShowWidget(false)}
            visible={!minimized.has("system:activity-monitor")}
          />
        );
      case "files":
        return (
          <FileManager
            initialShowTrash={fileOpenTrash}
            onAskAgent={(context) => {
              setFileManagerOpen(false);
              setFileOpenTrash(false);
              openWorkspace(
                taskWorkspaceRoute({ prompt: desktopAgentDraft(context) }),
              );
            }}
            openRequest={fileOpenRequest}
            onClose={closeFilesApp}
            onOpenSystemFiles={
              nativeFileManagerApp
                ? () => {
                    setFileManagerOpen(false);
                    setFileOpenTrash(false);
                    openNativeApp(nativeFileManagerApp);
                  }
                : undefined
            }
            onOpenSettings={() => {
              setFileManagerOpen(false);
              setFileOpenTrash(false);
              openStorageSettings();
            }}
          />
        );
      case "photos":
        return (
          <PhotosPanel
            open
            searchRequest={photoSearchRequest}
            onAskAgent={(context) =>
              openWorkspace(
                taskWorkspaceRoute({ prompt: desktopAgentDraft(context) }),
              )
            }
            onClose={closePhotosApp}
          />
        );
      case "hub":
        return (
          <HubPanel
            open
            canManageDevice={isDeviceOperator}
            onClose={() => setHubOpen(false)}
            onAppsChanged={refreshApplianceApps}
            onOpenDeviceApp={(app) => void openHubApplianceApp(app)}
            onOpenWorkbench={(route) => {
              setHubOpen(false);
              openWorkspace(route);
            }}
            onOpenSystemApp={(route) => {
              const registeredApp = findWorkbenchApp(route);
              if (
                registeredApp?.delivery === "remote" &&
                workbenchAvailability?.get(registeredApp.moduleId) !== true
              ) {
                toast.info("应用状态尚未就绪，请刷新应用中心后重试。");
                return;
              }
              setHubOpen(false);
              const app = visibleDesktopApps.find(
                (entry) => entry.route.split("?")[0] === route.split("?")[0],
              );
              if (app) openApp(app, route);
              else
                openWorkspace(
                  `${route}${route.includes("?") ? "&" : "?"}embedded=app`,
                  {
                    title: findWorkbenchApp(route)?.name ?? "应用",
                  },
                );
            }}
            onOpenAgentAssets={(asset) => {
              setHubOpen(false);
              openWorkspace(agentAssetManagementRoute(asset), {
                title: asset.kind === "skill" ? "Agent 技能" : "Agent 插件",
              });
            }}
          />
        );
      case "storage-center":
        return isDeviceOperator ? (
          <StorageCenterPanel
            open
            onClose={() => setStorageCenterOpen(false)}
            onOpenFiles={() => {
              setStorageCenterOpen(false);
              openFiles();
            }}
          />
        ) : null;
      case "device-link":
        return isDeviceOperator ? (
          <DeviceLinkPanel
            open
            intent={deviceLinkIntent}
            onClose={() => setDeviceLinkOpen(false)}
            onOpenPhoneMirror={openPhoneMirror}
          />
        ) : null;
      case "task-space":
        return (
          <TaskSpacePanel
            open
            focusTaskRequest={taskSpaceFocus}
            projection={taskProjection}
            loading={taskProjectionLoading}
            error={taskProjectionError}
            onClose={() => setTaskSpaceOpen(false)}
            onRefresh={refreshTaskProjection}
            onTakeover={takeoverTaskProjection}
            onResumeExecution={resumeTaskProjection}
            onApprovalDecision={decideTaskApproval}
            onRerun={(task) => rerunTaskProjection(task.id)}
            onOpenWorkspace={(task, artifact) => {
              setTaskSpaceOpen(false);
              if (task?.threadId) {
                const route = taskWorkspaceRoute({
                  threadId: task.threadId,
                  agentId: task.agentId,
                  artifact,
                });
                openWorkspace(route, {
                  title: `任务 · ${task.title}`,
                });
                return;
              }
              openApp(DESKTOP_WORKBENCH_APP);
            }}
          />
        );
      case "decision-inbox":
        return (
          <DecisionInbox
            projection={taskProjection}
            loading={taskProjectionLoading}
            error={taskProjectionError}
            onClose={() => setDecisionInboxOpen(false)}
            onRefresh={refreshTaskProjection}
            onDecision={decideTaskApproval}
            onRerun={(task) => rerunTaskProjection(task.id)}
            onOpenTask={(task) => openTaskSpace(task.id)}
          />
        );
    }
  };
  return renderSystemApp(app);
}
