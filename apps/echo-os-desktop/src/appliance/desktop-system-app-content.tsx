import { lazy, Suspense, type ComponentProps } from "react";
import type { AccountSecuritySection } from "@/appliance/account-security-panel";
import type { AccountSecurityPanel as AccountSecurityPanelType } from "@/appliance/account-security-panel";
import { agentAssetManagementRoute } from "@/appliance/agent-assets";
import { desktopAgentDraft } from "@/appliance/desktop-agent-context";
import type { LinkedDevice } from "@/appliance/device-link";
import type { FileManager as FileManagerType } from "@/appliance/file-manager";
import type { HubApp } from "@/appliance/hub";
import type { HubPanel as HubPanelType } from "@/appliance/hub-panel";
import type { PhotosPanel as PhotosPanelType } from "@/appliance/photos-panel";
import type { SystemAppId } from "@/appliance/system-app-window";
import type { TaskSpacePanel as TaskSpacePanelType } from "@/appliance/task-space-panel";
import type { BrowserSearchRequest } from "@/app/browser/page";
import type { OsAgentSettingsSection } from "@/components/workspace/settings/system-agent-settings-content";
import type { User } from "@/core/auth/types";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";

const BrowserPage = lazy(() => import("@/app/browser/page"));
const AccountSecurityPanel = lazy(() =>
  import("@/appliance/account-security-panel").then((m) => ({
    default: m.AccountSecurityPanel,
  })),
);
const FileManager = lazy(() =>
  import("@/appliance/file-manager").then((m) => ({
    default: m.FileManager,
  })),
);
const PhotosPanel = lazy(() =>
  import("@/appliance/photos-panel").then((m) => ({
    default: m.PhotosPanel,
  })),
);
const HubPanel = lazy(() =>
  import("@/appliance/hub-panel").then((m) => ({
    default: m.HubPanel,
  })),
);
const TaskSpacePanel = lazy(() =>
  import("@/appliance/task-space-panel").then((m) => ({
    default: m.TaskSpacePanel,
  })),
);
const ActivityMonitorPanel = lazy(() =>
  import("@/appliance/activity-monitor-panel").then((m) => ({
    default: m.ActivityMonitorPanel,
  })),
);
const StorageCenterPanel = lazy(() =>
  import("@/appliance/storage-center-panel").then((m) => ({
    default: m.StorageCenterPanel,
  })),
);
const DeviceLinkPanel = lazy(() =>
  import("@/appliance/device-link-panel").then((m) => ({
    default: m.DeviceLinkPanel,
  })),
);
const DecisionInbox = lazy(() =>
  import("@/appliance/decision-inbox").then((m) => ({
    default: m.DecisionInbox,
  })),
);

type TaskSpaceProps = ComponentProps<typeof TaskSpacePanelType>;
type FileManagerProps = ComponentProps<typeof FileManagerType>;
type PhotosPanelProps = ComponentProps<typeof PhotosPanelType>;
type HubPanelProps = ComponentProps<typeof HubPanelType>;
type DecisionInboxProps = ComponentProps<typeof DecisionInbox>;
type AccountPanelProps = ComponentProps<typeof AccountSecurityPanelType>;

export interface DesktopSystemAppContentProps {
  app: SystemAppId;
  user: User | null | undefined;
  isDeviceOperator: boolean;
  openWorkspace: (path: string, options?: { title?: string }) => void;
  browser: {
    active: boolean;
    searchRequest: BrowserSearchRequest | null;
  };
  settings: {
    open: boolean;
    section: AccountSecuritySection;
    agentSection: OsAgentSettingsSection;
    onBusyChange: (busy: boolean) => void;
    onClose: () => void;
    onSessionEnded: (message: string) => void;
    onOpenProxiedWindow?: (url: string, title?: string) => void;
    systemDeviceSettings: AccountPanelProps["systemDeviceSettings"];
  };
  activityMonitor: {
    visible: boolean;
    onClose: () => void;
  };
  files: {
    initialShowTrash: boolean;
    openRequest: FileManagerProps["openRequest"];
    onClose: () => void;
    onAskAgent?: FileManagerProps["onAskAgent"];
    onOpenSystemFiles?: () => void;
    onOpenSettings: () => void;
  };
  photos: {
    searchRequest: PhotosPanelProps["searchRequest"];
    onClose: () => void;
  };
  hub: {
    onClose: () => void;
    onAppsChanged: HubPanelProps["onAppsChanged"];
    onOpenDeviceApp: (app: HubApp) => void;
    onOpenSystemApp: (route: string) => void;
  };
  storageCenter: {
    onClose: () => void;
    onOpenFiles: () => void;
  };
  deviceLink: {
    intent: "devices" | "phone-mirror";
    onClose: () => void;
    onOpenPhoneMirror: (device: LinkedDevice) => void;
  };
  taskSpace: {
    focusTaskRequest: TaskSpaceProps["focusTaskRequest"];
    projection: TaskSpaceProps["projection"];
    loading: boolean;
    error: string | null;
    onClose: () => void;
    onRefresh: () => void;
    onTakeover: TaskSpaceProps["onTakeover"];
    onResumeExecution: TaskSpaceProps["onResumeExecution"];
    onApprovalDecision: TaskSpaceProps["onApprovalDecision"];
    onRerun: TaskSpaceProps["onRerun"];
    onOpenDefaultWorkbench: () => void;
  };
  decisionInbox: {
    onClose: () => void;
    onDecision: DecisionInboxProps["onDecision"];
    onRerun: DecisionInboxProps["onRerun"];
    onOpenTask: DecisionInboxProps["onOpenTask"];
  };
}

/**
 * Renders the body of an active macOS-style desktop system app window.
 * Keeps `DesktopShell` focused on window management while preserving lazy
 * chunk boundaries for heavy panels.
 */
export function WindowLoadingFallback({ label = "正在加载…" }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="system-app-loading-fallback"
      className="flex size-full min-h-[240px] flex-col gap-4 p-6"
    >
      <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
        <span className="size-4 animate-spin rounded-full border-2 border-foreground/15 border-t-foreground/60" />
        <span>{label}</span>
      </div>
      <div className="space-y-2.5">
        <div className="h-4 w-1/3 animate-pulse rounded-lg bg-foreground/[0.06]" />
        <div className="h-16 w-full animate-pulse rounded-2xl bg-foreground/[0.05]" />
        <div className="h-16 w-full animate-pulse rounded-2xl bg-foreground/[0.04]" />
      </div>
    </div>
  );
}

export function DesktopSystemAppContent({
  app,
  user,
  isDeviceOperator,
  openWorkspace,
  browser,
  settings,
  activityMonitor,
  files,
  photos,
  hub,
  storageCenter,
  deviceLink,
  taskSpace,
  decisionInbox,
}: DesktopSystemAppContentProps) {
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
            active={browser.active}
            searchRequest={browser.searchRequest}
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
        <Suspense fallback={<WindowLoadingFallback label="正在打开设置…" />}>
          <AccountSecurityPanel
            open={settings.open}
            onBusyChange={settings.onBusyChange}
            initialSection={settings.section}
            initialAgentSection={settings.agentSection}
            isDeviceOperator={isDeviceOperator}
            userDisplayName={userDisplayName}
            userRoleLabel={isDeviceOperator ? "设备管理员" : "家庭成员"}
            onNavigateWorkspace={(path) => {
              settings.onClose();
              openWorkspace(path);
            }}
            onOpenProxiedWindow={settings.onOpenProxiedWindow}
            systemDeviceSettings={settings.systemDeviceSettings}
            onClose={settings.onClose}
            onSessionEnded={(message) => {
              settings.onClose();
              settings.onSessionEnded(message);
            }}
          />
        </Suspense>
      );
    }

    case "activity-monitor":
      return (
        <Suspense fallback={<WindowLoadingFallback label="正在打开活动监视器…" />}>
          <ActivityMonitorPanel
            onClose={activityMonitor.onClose}
            visible={activityMonitor.visible}
          />
        </Suspense>
      );

    case "files":
      return (
        <Suspense fallback={<WindowLoadingFallback label="正在打开文件…" />}>
          <FileManager
            initialShowTrash={files.initialShowTrash}
            onAskAgent={(context) => {
              if (files.onAskAgent) {
                files.onAskAgent(context);
                return;
              }
              files.onClose();
              openWorkspace(
                taskWorkspaceRoute({ prompt: desktopAgentDraft(context) }),
              );
            }}
            openRequest={files.openRequest}
            onClose={files.onClose}
            onOpenSystemFiles={files.onOpenSystemFiles}
            onOpenSettings={files.onOpenSettings}
          />
        </Suspense>
      );

    case "photos":
      return (
        <Suspense fallback={<WindowLoadingFallback label="正在打开照片…" />}>
          <PhotosPanel
            open
            searchRequest={photos.searchRequest}
            onAskAgent={(context) =>
              openWorkspace(
                taskWorkspaceRoute({ prompt: desktopAgentDraft(context) }),
              )
            }
            onClose={photos.onClose}
          />
        </Suspense>
      );

    case "hub":
      return (
        <Suspense fallback={<WindowLoadingFallback label="正在打开应用中心…" />}>
          <HubPanel
            open
            canManageDevice={isDeviceOperator}
            onClose={hub.onClose}
            onAppsChanged={hub.onAppsChanged}
            onOpenDeviceApp={hub.onOpenDeviceApp}
            onOpenWorkbench={(route) => {
              hub.onClose();
              openWorkspace(route);
            }}
            onOpenSystemApp={hub.onOpenSystemApp}
            onOpenAgentAssets={(asset) => {
              hub.onClose();
              openWorkspace(agentAssetManagementRoute(asset), {
                title: asset.kind === "skill" ? "Agent 技能" : "Agent 插件",
              });
            }}
          />
        </Suspense>
      );

    case "storage-center":
      return isDeviceOperator ? (
        <Suspense fallback={<WindowLoadingFallback label="正在打开存储中心…" />}>
          <StorageCenterPanel
            open
            onClose={storageCenter.onClose}
            onOpenFiles={storageCenter.onOpenFiles}
          />
        </Suspense>
      ) : null;

    case "device-link":
      return isDeviceOperator ? (
        <Suspense fallback={<WindowLoadingFallback label="正在打开设备互联…" />}>
          <DeviceLinkPanel
            open
            intent={deviceLink.intent}
            onClose={deviceLink.onClose}
            onOpenPhoneMirror={deviceLink.onOpenPhoneMirror}
          />
        </Suspense>
      ) : null;

    case "task-space":
      return (
        <Suspense fallback={<WindowLoadingFallback label="正在打开任务空间…" />}>
          <TaskSpacePanel
            open
            focusTaskRequest={taskSpace.focusTaskRequest}
            projection={taskSpace.projection}
            loading={taskSpace.loading}
            error={taskSpace.error}
            onClose={taskSpace.onClose}
            onRefresh={taskSpace.onRefresh}
            onTakeover={taskSpace.onTakeover}
            onResumeExecution={taskSpace.onResumeExecution}
            onApprovalDecision={taskSpace.onApprovalDecision}
            onRerun={taskSpace.onRerun}
            onOpenWorkspace={(task, artifact) => {
              taskSpace.onClose();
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
              taskSpace.onOpenDefaultWorkbench();
            }}
          />
        </Suspense>
      );

    case "decision-inbox":
      return (
        <Suspense fallback={<WindowLoadingFallback label="正在打开审批收件箱…" />}>
          <DecisionInbox
            projection={taskSpace.projection}
            loading={taskSpace.loading}
            error={taskSpace.error}
            onClose={decisionInbox.onClose}
            onRefresh={taskSpace.onRefresh}
            onDecision={decisionInbox.onDecision}
            onRerun={decisionInbox.onRerun}
            onOpenTask={decisionInbox.onOpenTask}
          />
        </Suspense>
      );
  }
}
