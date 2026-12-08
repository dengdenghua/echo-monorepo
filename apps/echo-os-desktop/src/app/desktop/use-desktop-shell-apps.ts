import { useMemo } from "react";
import {
  AppWindowIcon,
  CpuIcon,
  FolderIcon,
  ListChecksIcon,
  ShieldCheckIcon,
} from "lucide-react";
import { isLocalDatabaseRoute } from "@/core/workbench/apps";
import { useAgents } from "@/core/agents/hooks";
import { canonicalAgentId } from "@/core/agents/aliases";
import { WHITE_GHOST_AGENT_ORDER } from "@/core/agents/persona-policy";
import { nativeWindowMatchesApp } from "@/appliance/apps-native";
import { MAC_SYSTEM_APPS } from "@/appliance/shell/mac-shell-core";
import type { MacShellApp } from "@/appliance/shell/mac-shell-types";
import type { ApplianceApp } from "@/appliance/apps";
import type { NativeApp, NativeWindow } from "@/types/electron";
import {
  buildOrderedDesktopShellApps,
  shouldShowActivityMonitorApp,
  shouldShowDecisionInboxApp,
  type DesktopApp,
} from "./desktop-apps-registry";
import type { DesktopAgentSummary } from "./use-desktop-approvals";

export function useDesktopAgents(): DesktopAgentSummary[] {
  // 桌面意图面只用后端的 Agent 名册，不在前端预置 Agent。
  const { agents: agentRoster } = useAgents({
    enabled: true,
  });
  return useMemo<DesktopAgentSummary[]>(() => {
    const order = WHITE_GHOST_AGENT_ORDER as readonly string[];
    return [...agentRoster]
      .sort((a, b) => {
        const ai = order.indexOf(canonicalAgentId(a.name));
        const bi = order.indexOf(canonicalAgentId(b.name));
        return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
      })
      .map((agent) => ({
        id: agent.name,
        name: agent.display_name || agent.name,
        icon: agent.icon ?? undefined,
        avatarUrl: agent.avatar_url ?? undefined,
        description: agent.description,
      }));
  }, [agentRoster]);
}

export function useDesktopShellApps({
  visibleDesktopApps,
  activeTaskCount,
  decidableApprovalCount,
  fileManagerOpen,
  taskSpaceOpen,
  setTaskSpaceOpen,
  decisionInboxOpen,
  setDecisionInboxOpen,
  showWidget,
  setShowWidget,
  isDesktopAppRunning,
  chooseAppPresentation,
  openFinder,
  appStoreApp,
  libraryApplianceApps,
  openApplianceApp,
  nativeApps,
  nativeWindows,
  openNativeApp,
  nativeFileManagerApp,
}: {
  visibleDesktopApps: readonly DesktopApp[];
  activeTaskCount: number;
  decidableApprovalCount: number;
  fileManagerOpen: boolean;
  taskSpaceOpen: boolean;
  setTaskSpaceOpen: (open: boolean) => void;
  decisionInboxOpen: boolean;
  setDecisionInboxOpen: (open: boolean) => void;
  showWidget: boolean;
  setShowWidget: (open: boolean) => void;
  isDesktopAppRunning: (app: DesktopApp) => boolean;
  chooseAppPresentation: (app: DesktopApp, options?: { ask?: boolean }) => void;
  openFinder: () => void;
  appStoreApp: NativeApp | undefined;
  libraryApplianceApps: readonly ApplianceApp[];
  openApplianceApp: (app: ApplianceApp) => void;
  nativeApps: readonly NativeApp[];
  nativeWindows: readonly NativeWindow[];
  openNativeApp: (app: NativeApp) => void;
  nativeFileManagerApp: NativeApp | undefined;
}) {

  const hasNativeSystemInfo =
    typeof window !== "undefined" &&
    Boolean(window.echo?.desktop?.getSystemInfo);

  const macShellApps: MacShellApp[] = buildOrderedDesktopShellApps({
    desktopShellApps: visibleDesktopApps.map((app) => ({
      id: `echo:${app.route}`,
      name: app.name,
      subtitle: app.subtitle,
      icon: app.icon,
      iconUrl:
        app.route === "/hub" ? appStoreApp?.iconDataUrl || undefined : undefined,
      gradient: app.color,
      iconState:
        app.route === "/workspace/realtime/new" && activeTaskCount > 0
          ? ("thinking" as const)
          : undefined,
      running: isDesktopAppRunning(app),
      onOpen: () => chooseAppPresentation(app),
    })),
    filesApp: {
      id: "system:files",
      name: "文件",
      subtitle: "NAS 与本机文件",
      icon: FolderIcon,
      gradient:
        "linear-gradient(150deg, #60a5fa 0%, #2563eb 60%, #1d4ed8 100%)",
      running: fileManagerOpen,
      onOpen: openFinder,
    },
    tasksApp: {
      id: "system:tasks",
      name: "任务空间",
      subtitle: "Agent 任务、进度与审批",
      icon: ListChecksIcon,
      gradient:
        "linear-gradient(150deg, #a5b4fc 0%, #6366f1 60%, #4338ca 100%)",
      running: taskSpaceOpen,
      onOpen: () => setTaskSpaceOpen(true),
    },
    decisionInboxApp: {
      id: "system:decision-inbox",
      name: "审批收件箱",
      subtitle: "等待你确认的操作",
      icon: ShieldCheckIcon,
      gradient: "linear-gradient(150deg, #fcd34d, #d97706)",
      running: decisionInboxOpen,
      onOpen: () => setDecisionInboxOpen(true),
    },
    activityMonitorApp: {
      id: "system:activity-monitor",
      name: "活动监视器",
      subtitle: "CPU、内存与运行时间",
      icon: CpuIcon,
      gradient:
        "linear-gradient(150deg, #1e293b 0%, #0f172a 60%, #020617 100%)",
      running: showWidget,
      onOpen: () => setShowWidget(true),
    },
    showDecisionInbox: shouldShowDecisionInboxApp(
      decidableApprovalCount,
      decisionInboxOpen,
    ),
    showActivityMonitor: shouldShowActivityMonitorApp(
      hasNativeSystemInfo,
      showWidget,
    ),
    containerApps: libraryApplianceApps.map((app) => ({
      id: `appliance:${app.id}`,
      name: app.name,
      subtitle: app.description || app.status,
      icon: AppWindowIcon,
      iconUrl: app.icon || undefined,
      gradient: "linear-gradient(145deg, #f8fafc, #b8c2d0)",
      running: app.state === "running",
      muted: app.state !== "running",
      onOpen: () => openApplianceApp(app),
    })),
    nativeApps: nativeApps.slice(0, 12).map((app) => ({
      id: `native:${app.id}`,
      name: app.name,
      subtitle: app.source === "flatpak" ? "沙箱应用" : "本地应用",
      icon: AppWindowIcon,
      iconUrl: app.iconDataUrl || undefined,
      gradient: "linear-gradient(145deg, #f8fafc, #b8c2d0)",
      running: nativeWindows.some((item) => nativeWindowMatchesApp(item, app)),
      onOpen: () => openNativeApp(app),
    })),
  });

  const documentLibraryApp = macShellApps.find((app) =>
    isLocalDatabaseRoute(app.id.slice("echo:".length)),
  );
  const desktopShortcuts: MacShellApp[] = [
    {
      id: "system:files",
      name: "文件",
      subtitle: "文件",
      icon: FolderIcon,
      gradient: "linear-gradient(145deg, #6bc9ff, #1d78d4)",
      onOpen: openFinder,
    },
    ...(documentLibraryApp ? [documentLibraryApp] : []),
    ...(nativeFileManagerApp
      ? [
          {
            id: "system:disk",
            name: "Echo HD",
            subtitle: "系统磁盘",
            icon: MAC_SYSTEM_APPS.disk.icon,
            gradient: MAC_SYSTEM_APPS.disk.gradient,
            onOpen: openFinder,
          },
        ]
      : []),
  ].filter(Boolean);

  return {
    macShellApps,
    desktopShortcuts,
  };
}
