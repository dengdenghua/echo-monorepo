import {
  taskWorkspaceRoute,
} from "@/core/router/task-workspace-route";
import {
  isLocalDatabaseRoute,
} from "@/core/workbench/apps";
import {
  DEFAULT_INTENT_SUGGESTIONS,
  type IntentSuggestion,
} from "@/appliance/intent-desktop-surface";
import {
  useCallback,
  useEffect,
  useMemo,
} from "react";
import {
  AppWindowIcon,
  CpuIcon,
  FolderIcon,
  ListChecksIcon,
  ShieldCheckIcon,
} from "lucide-react";
import {
  toast,
} from "sonner";
import {
  APPROVAL_SESSION_CHANGED,
  APPROVAL_SESSION_CHANGED_AFTER_SUBMIT,
  APPROVAL_TASK_INTERRUPTED,
  APPROVAL_UNVERIFIABLE,
  approvalConsentSessionCurrent,
  approvalDecisionErrorMessage,
  assertApprovalConsent,
  captureApprovalConsent,
  isDecidableApproval,
  isInterruptedApproval,
  pendingApprovalCount,
} from "@/appliance/task-approval-consent";
import {
  applianceAppsForDock,
  applianceAppsForLibrary,
  appOpenUrl,
  fetchApplianceApps,
  startApplianceApp,
  stopApplianceApp,
  useApplianceApps,
  type ApplianceApp,
} from "@/appliance/apps";
import {
  findNativeFileManagerApp,
  isNativeSystemSettingsApp,
  nativeWindowMatchesApp,
  useNativeApps,
} from "@/appliance/apps-native";
import {
  requestHighRiskApproval,
} from "@/appliance/approval";
import type {
  HubApp,
} from "@/appliance/hub";
import {
  OPEN_ECHO_HUB_EVENT,
} from "@/core/apps/app-presentation";
import {
  decideEchoTaskApproval,
  type EchoTaskProjection,
} from "@/appliance/task-space";
import {
  MAC_SYSTEM_APPS,
  type MacShellApp,
} from "@/appliance/macos-shell";
import {
  type DesktopApp,
  ECHO_APP_STORE_ID,
  IS_NATIVE_DESKTOP,
} from "@/app/desktop/desktop-catalog";
import type { DesktopCoreState } from "@/app/desktop/use-desktop-core";
import type { DesktopWindowsState } from "@/app/desktop/use-desktop-windows";

export function useDesktopAppsAndApprovals(
  core: DesktopCoreState,
  wins: DesktopWindowsState,
) {
  const {
    applianceAuthed,
    desktopApprovalBusyRef,
    desktopApprovalConsent,
    desktopMountedRef,
    incomingTvHandoffs,
    isDeviceOperator,
    isElectronShell,
    linkedDevices,
    refreshTaskProjection,
    serviceHealth,
    setDesktopApprovalBusy,
    setDesktopApprovalConsent,
    setOverlay,
    setTaskSpaceFocus,
    taskProjection,
    trashEntries,
    visibleDesktopApps,
  } = core;
  const {
    browserOpen,
    chooseAppPresentation,
    closeWindow,
    decisionInboxOpen,
    deviceLinkIntent,
    deviceLinkOpen,
    fileManagerOpen,
    focusedWin,
    hubOpen,
    openBrowser,
    openFiles,
    openWindow,
    openWorkspace,
    pendingAppControl,
    photosOpen,
    query,
    setDecisionInboxOpen,
    setHubOpen,
    setPendingAppControl,
    setShowWidget,
    setTaskSpaceOpen,
    showWidget,
    storageCenterOpen,
    taskSpaceOpen,
    windows,
  } = wins;
  const desktopSuggestions = useMemo(() => {
    const contextual: IntentSuggestion[] = [];
    if (incomingTvHandoffs.length > 0) {
      const handoff = incomingTvHandoffs[0]!;
      contextual.push({
        label: `接力客厅任务 · ${handoff.title}`,
        prompt:
          handoff.prompt ||
          `继续处理从客厅大屏接力过来的任务：${handoff.title}${handoff.summary ? `（${handoff.summary}）` : ""}`,
        icon: { icon: "monitor", tone: "lagoon" },
      });
    }
    if (
      serviceHealth &&
      (serviceHealth.state === "warning" ||
        serviceHealth.state === "critical" ||
        serviceHealth.alerts.total > 0)
    ) {
      contextual.push({
        label: `排查系统服务告警 (${serviceHealth.alerts.total})`,
        prompt: `帮我检查系统服务健康告警（共 ${serviceHealth.alerts.total} 项${serviceHealth.alerts.codes.length > 0 ? `：${serviceHealth.alerts.codes.join(", ")}` : ""}），解释原因并给出恢复建议`,
        icon: { icon: "shield", tone: "amber" },
      });
    }
    if (trashEntries.length > 0) {
      contextual.push({
        label: `清理废纸篓 (${trashEntries.length})`,
        prompt: `帮我检查废纸篓里的 ${trashEntries.length} 个项目，确认哪些可以安全清理`,
        icon: { icon: "trash-full", tone: "graphite" },
      });
    }
    const onlineDevice =
      linkedDevices.find((device) => device.online) ?? linkedDevices[0];
    if (onlineDevice) {
      const deviceName =
        [onlineDevice.brand, onlineDevice.model].filter(Boolean).join(" ") ||
        onlineDevice.id;
      contextual.push({
        label: `协同 ${deviceName}`,
        prompt: `查看已连接设备 ${deviceName} 的状态，并检查最近可同步的照片或文件`,
        icon: { icon: "phone", tone: "ocean" },
      });
    }
    const failedCount = taskProjection?.counts.failed ?? 0;
    if (failedCount > 0) {
      contextual.push({
        label: `排查 ${failedCount} 个失败任务`,
        prompt: `帮我检查最近失败的 ${failedCount} 个任务，总结原因并给出恢复建议`,
        icon: { icon: "pulse", tone: "coral" },
      });
    }
    return [...contextual, ...DEFAULT_INTENT_SUGGESTIONS];
  }, [
    incomingTvHandoffs,
    linkedDevices,
    serviceHealth,
    taskProjection?.counts.failed,
    trashEntries.length,
  ]);

  const { apps: applianceApps, refresh: refreshApplianceApps } =
    useApplianceApps(applianceAuthed === true);

  const reportNativeAppLaunchError = useCallback(
    (message: string) => toast.error(message),
    [],
  );

  const {
    apps: nativeApps,
    windows: nativeWindows,
    open: openNativeApp,
    focus: focusNativeWindow,
    minimize: minimizeNativeWindow,
    close: closeNativeWindow,
  } = useNativeApps({
    onLaunchError: reportNativeAppLaunchError,
  });

  const appStoreApp = nativeApps.find((app) => app.id === ECHO_APP_STORE_ID);

  const nativeFileManagerApp = findNativeFileManagerApp(nativeApps);

  const dockNativeApps = nativeApps.filter(
    (app) =>
      app.id !== ECHO_APP_STORE_ID &&
      app.id !== nativeFileManagerApp?.id &&
      !isNativeSystemSettingsApp(app),
  );

  const openAppStore = useCallback(() => {
    setHubOpen(true);
  }, [setHubOpen]);

  useEffect(() => {
    const openHubFromCatalog = () => openAppStore();
    window.addEventListener(OPEN_ECHO_HUB_EVENT, openHubFromCatalog);
    return () =>
      window.removeEventListener(OPEN_ECHO_HUB_EVENT, openHubFromCatalog);
  }, [openAppStore]);

  const openFinder = () => {
    if (nativeFileManagerApp) {
      openNativeApp(nativeFileManagerApp);
      return;
    }
    openFiles();
  };

  const libraryApplianceApps = useMemo(
    () => applianceAppsForLibrary(applianceApps),
    [applianceApps],
  );

  const dockApplianceApps = useMemo(
    () => applianceAppsForDock(applianceApps),
    [applianceApps],
  );

  const openApplianceApp = (app: ApplianceApp) => {
    if (app.state !== "running") {
      if (!isDeviceOperator) {
        toast.info("请让设备管理员先启动这个应用");
        return;
      }
      setPendingAppControl({ operation: "start", app });
      return;
    }
    const url = appOpenUrl(app);
    // 原生路线:开成桌面内窗口;Electron 寄生模式仍走新标签(无窗口系统)。
    if (!url) return;
    if (IS_NATIVE_DESKTOP || !isElectronShell) {
      openWindow({ id: app.id, title: app.name, url });
    } else {
      window.open(url, "_blank", "noopener");
    }
  };

  const confirmAppControl = async (password: string) => {
    if (!pendingAppControl) return;
    const { app, operation } = pendingAppControl;
    const approval = await requestHighRiskApproval(
      operation === "start" ? "app.start" : "app.stop",
      app.id,
      password,
    );
    if (operation === "start") {
      await startApplianceApp(app.id, approval.approvalToken);
    } else {
      await stopApplianceApp(app.id, approval.approvalToken);
      closeWindow(app.id);
    }
    refreshApplianceApps();
    setPendingAppControl(null);
    toast.success(`${app.name} 已${operation === "start" ? "启动" : "停止"}`);
  };

  const resolveHubApplianceApp = async (
    hubApp: HubApp,
  ): Promise<ApplianceApp | null> => {
    const containerId = hubApp.installation.containerId;
    if (!containerId) return null;
    const cached = applianceApps.find((app) => app.id === containerId);
    if (cached) return cached;
    try {
      const latest = await fetchApplianceApps();
      if (!latest.available) return null;
      return latest.apps.find((app) => app.id === containerId) ?? null;
    } catch {
      return null;
    }
  };

  const openHubApplianceApp = async (hubApp: HubApp) => {
    const app = await resolveHubApplianceApp(hubApp);
    if (!app) {
      refreshApplianceApps();
      toast.error("应用入口仍在同步，请刷新 Hub 后重试");
      return;
    }
    setHubOpen(false);
    openApplianceApp(app);
  };

  const isAppWindowOpen = (route: string) =>
    windows.some((win) => {
      if (win.id === `agent-app:${route}`) return true;
      const path = (win.workspaceRoute ?? win.url).split(/[?#]/)[0];
      return route === "/workspace/realtime/new"
        ? path?.startsWith("/workspace/realtime/")
        : path === route.split(/[?#]/)[0];
    });

  const isDesktopAppRunning = (app: DesktopApp) =>
    app.route === "/browser"
      ? browserOpen
      : app.route === "/photos"
        ? photosOpen
        : app.route === "/storage-center"
          ? storageCenterOpen
          : app.route === "/device-link"
            ? deviceLinkOpen
            : app.route === "/phone-mirror"
              ? (deviceLinkOpen && deviceLinkIntent === "phone-mirror") ||
                windows.some((win) => win.id.startsWith("phone-mirror:"))
              : app.route === "/hub"
                ? hubOpen
                : Boolean(app.windowed && isAppWindowOpen(app.route));

  const macShellApps: MacShellApp[] = [
    ...visibleDesktopApps.map((app) => ({
      id: `echo:${app.route}`,
      name: app.name,
      subtitle: app.subtitle,
      icon: app.icon,
      iconUrl:
        app.route === "/hub"
          ? appStoreApp?.iconDataUrl || undefined
          : undefined,
      gradient: app.color,
      iconState:
        app.route === "/workspace/realtime/new" &&
        (taskProjection?.counts.active ?? 0) > 0
          ? ("thinking" as const)
          : undefined,
      running: isDesktopAppRunning(app),
      onOpen: () => chooseAppPresentation(app),
    })),
    // Dock 上的系统应用在启动台和 Spotlight 里同名同图标出现。
    {
      id: "system:files",
      name: "文件",
      subtitle: "NAS 与本机文件",
      icon: FolderIcon,
      gradient:
        "linear-gradient(150deg, #60a5fa 0%, #2563eb 60%, #1d4ed8 100%)",
      running: fileManagerOpen,
      onOpen: openFinder,
    },
    {
      id: "system:tasks",
      name: "任务空间",
      subtitle: "Agent 任务、进度与审批",
      icon: ListChecksIcon,
      gradient:
        "linear-gradient(150deg, #a5b4fc 0%, #6366f1 60%, #4338ca 100%)",
      running: taskSpaceOpen,
      onOpen: () => setTaskSpaceOpen(true),
    },
    {
      id: "system:decision-inbox",
      name: "审批收件箱",
      subtitle: "等待你确认的操作",
      icon: ShieldCheckIcon,
      gradient: "linear-gradient(150deg, #fcd34d, #d97706)",
      running: decisionInboxOpen,
      onOpen: () => setDecisionInboxOpen(true),
    },
    {
      id: "system:activity-monitor",
      name: "活动监视器",
      subtitle: "CPU、内存与运行时间",
      icon: CpuIcon,
      gradient:
        "linear-gradient(150deg, #1e293b 0%, #0f172a 60%, #020617 100%)",
      running: showWidget,
      onOpen: () => setShowWidget(true),
    },
    ...libraryApplianceApps.map((app) => ({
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
    ...nativeApps.slice(0, 12).map((app) => ({
      id: `native:${app.id}`,
      name: app.name,
      subtitle: app.source === "flatpak" ? "沙箱应用" : "本地应用",
      icon: AppWindowIcon,
      iconUrl: app.iconDataUrl || undefined,
      gradient: "linear-gradient(145deg, #f8fafc, #b8c2d0)",
      running: nativeWindows.some((item) => nativeWindowMatchesApp(item, app)),
      onOpen: () => openNativeApp(app),
    })),
  ];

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
    ...(documentLibraryApp
      ? [
          {
            ...documentLibraryApp,
            name: "文档库",
          },
        ]
      : []),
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

  const submit = () => {
    const value = query.trim().toLowerCase();
    if (!value) return;
    const app = visibleDesktopApps.find((item) => {
      const haystack = `${item.name} ${item.subtitle}`.toLowerCase();
      return (
        haystack.includes(value) || value.includes(item.name.toLowerCase())
      );
    });
    if (app) {
      setOverlay("spotlight", false);
      chooseAppPresentation(app);
      return;
    }
    setOverlay("spotlight", false);
    openBrowser(query.trim());
  };

  const focusedWindowTitle = focusedWin
    ? windows.find((win) => win.id === focusedWin)?.title
    : null;

  const menuBarActiveApp =
    !focusedWindowTitle || focusedWindowTitle === "文件"
      ? "文件管理器"
      : focusedWindowTitle;

  const openTaskSpace = (taskId?: string) => {
    setTaskSpaceFocus(taskId ? { taskId } : null);
    setTaskSpaceOpen(true);
  };

  const handleRequestDesktopApprovalDecision = (
    task: EchoTaskProjection,
    approved: boolean,
  ) => {
    if (!isDeviceOperator) {
      toast.info("请由设备管理员确认该操作");
      return;
    }
    if (isInterruptedApproval(task)) {
      toast.error(APPROVAL_TASK_INTERRUPTED);
      openTaskSpace(task.id);
      return;
    }
    if (!isDecidableApproval(task)) {
      openTaskSpace(task.id);
      return;
    }
    if (!task.approval?.version) {
      toast.error(APPROVAL_UNVERIFIABLE);
      return;
    }
    setDesktopApprovalConsent(captureApprovalConsent(task, approved));
  };

  const confirmDesktopApproval = async () => {
    if (!desktopApprovalConsent || desktopApprovalBusyRef.current) return;
    const consent = desktopApprovalConsent;
    desktopApprovalBusyRef.current = true;
    setDesktopApprovalBusy(true);
    try {
      const version = assertApprovalConsent(
        consent,
        taskProjection?.tasks ?? [],
      );
      await decideEchoTaskApproval(
        consent.task.id,
        consent.approved,
        `设备管理员从桌面${consent.approved ? "批准" : "拒绝"}任务操作`,
        version,
      );
      refreshTaskProjection();
      if (!desktopMountedRef.current) return;
      if (approvalConsentSessionCurrent(consent)) {
        toast.success(consent.approved ? "操作已批准" : "操作已拒绝");
      } else {
        toast.error(APPROVAL_SESSION_CHANGED_AFTER_SUBMIT);
      }
    } catch (reason) {
      if (desktopMountedRef.current) {
        toast.error(
          !approvalConsentSessionCurrent(consent)
            ? APPROVAL_SESSION_CHANGED
            : reason instanceof Error
              ? approvalDecisionErrorMessage(reason.message)
              : "无法提交审批决定",
        );
      }
    } finally {
      desktopApprovalBusyRef.current = false;
      if (desktopMountedRef.current) {
        setDesktopApprovalBusy(false);
        setDesktopApprovalConsent(null);
      }
    }
  };

  const activeTaskCount = taskProjection?.counts.active ?? 0;

  const decidableApprovalCount = pendingApprovalCount(taskProjection);

  const waitingApprovalCount =
    decidableApprovalCount > 0
      ? decidableApprovalCount
      : (taskProjection?.counts.waitingApproval ?? 0);

  const openTaskThread = (task: EchoTaskProjection, artifact?: string) => {
    if (!task.threadId) {
      openTaskSpace(task.id);
      return;
    }
    openWorkspace(
      taskWorkspaceRoute({
        threadId: task.threadId,
        agentId: task.agentId,
        artifact,
      }),
      { title: `任务 · ${task.title}` },
    );
  };

  return {
    activeTaskCount,
    appStoreApp,
    closeNativeWindow,
    confirmAppControl,
    confirmDesktopApproval,
    decidableApprovalCount,
    desktopShortcuts,
    desktopSuggestions,
    dockApplianceApps,
    dockNativeApps,
    focusNativeWindow,
    handleRequestDesktopApprovalDecision,
    isDesktopAppRunning,
    macShellApps,
    menuBarActiveApp,
    minimizeNativeWindow,
    nativeFileManagerApp,
    nativeWindows,
    openAppStore,
    openApplianceApp,
    openFinder,
    openHubApplianceApp,
    openNativeApp,
    openTaskSpace,
    openTaskThread,
    refreshApplianceApps,
    submit,
    waitingApprovalCount,
  };
}

export type DesktopAppsAndApprovalsState = ReturnType<typeof useDesktopAppsAndApprovals>;
