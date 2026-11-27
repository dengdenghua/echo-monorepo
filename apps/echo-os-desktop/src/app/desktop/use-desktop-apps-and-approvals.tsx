import { chooseShellMode } from "@/core/router/shell-mode";
import { findWorkbenchApp, isLocalDatabaseRoute, workbenchRoutePath } from "@/core/workbench/apps";
import { persistDesktopMode } from "@/appliance/intent-desktop-surface";
import type { InstantDesktopAction } from "@/appliance/intent-actions";
import { LocalDatabaseApp } from "@/appliance/local-database-app";
import { useCallback, useEffect, useMemo } from "react";
import { AppWindowIcon, CpuIcon, FolderIcon, ListChecksIcon, ShieldCheckIcon } from "lucide-react";
import { toast } from "sonner";
import { useDesktopOrganizer } from "./organizer-result";
import { APPROVAL_TASK_INTERRUPTED, APPROVAL_UNVERIFIABLE, captureApprovalConsent, isDecidableApproval, isInterruptedApproval, pendingApprovalCount } from "@/appliance/task-approval-consent";
import { parseEphemeralResult } from "@/appliance/ephemeral-result-parser";
import type { NativeDesktopItem } from "@/types/electron";
import { applianceAppsForDock, applianceAppsForLibrary, appOpenUrl, fetchApplianceApps, startApplianceApp, stopApplianceApp, useApplianceApps, type ApplianceApp } from "@/appliance/apps";
import { findNativeFileManagerApp, isNativeSystemSettingsApp, nativeWindowMatchesApp, useNativeApps } from "@/appliance/apps-native";
import { requestHighRiskApproval } from "@/appliance/approval";
import type { HubApp } from "@/appliance/hub";
import { OPEN_ECHO_HUB_EVENT } from "@/core/apps/app-presentation";
import { type EchoTaskProjection } from "@/appliance/task-space";
import { resolveAgentAppUrl } from "@/appliance/agent-workspace";
import { MAC_SYSTEM_APPS, type MacShellApp } from "@/appliance/macos-shell";
import { type DesktopApp, ECHO_APP_STORE_ID, OPERATOR_ONLY_APP_ROUTES, shouldShowDecisionInboxApp, shouldShowActivityMonitorApp, ARCHIVE_FOLDER_MAP, IS_NATIVE_DESKTOP, getDesktopItemCategory, groupDesktopItems, buildOrderedDesktopShellApps, shouldOpenDesktopAppDirectly } from "./desktop-catalog";

import type { DesktopWindowsState } from "./use-desktop-windows";

export function useDesktopAppsAndApprovals(prev: DesktopWindowsState) {
  const { navigate, setOverlay, query, setAppOpenChoice, setDesktopMenu, setNativeWindowMenu, nativeDesktopItems, setNativeDesktopItems, desktopDrawerOpen, setDesktopDrawerOpen, desktopCategory, setDesktopCategory, setDesktopSearch, organizerEnabled, setLoadingItems, setItemsError, setContextMenu, closeButtonRef, mousePassthroughRef, debouncedSearch, isElectronShell, isDeviceOperator, workbenchAvailability, visibleDesktopApps, taskProjection, setTaskSpaceFocus, setAutomationSetupOpen, desktopMode, setDesktopMode, windows, focusedWin, openWindow, closeWindow, openWorkspace, applyOfficeLayoutPreset, fileManagerOpen, photosOpen, setPhotosOpen, taskSpaceOpen, setTaskSpaceOpen, decisionInboxOpen, setDecisionInboxOpen, showWidget, setShowWidget, accountSecurityOpen, browserOpen, openBrowser, setPhotoSearchRequest, setTrashMenu, setEphemeralResultTask, ephemeralReadyTask, setDesktopApprovalConsent, handleSelectDesktopTheme, cycleWallpaperAppearance, storageCenterOpen, setStorageCenterOpen, deviceLinkOpen, setDeviceLinkOpen, setDeviceLinkIntent, hubOpen, setHubOpen, pendingAppControl, setPendingAppControl, openFiles, openSystemSettingsSection, openSystemSettings } = prev;
const openApp = (app: DesktopApp, routeOverride?: string) => {
    const registeredApp = findWorkbenchApp(app.route);
    if (
      registeredApp?.delivery === "remote" &&
      workbenchAvailability?.get(registeredApp.moduleId) !== true
    ) {
      toast.info("应用尚未安装、已停用或状态未确认，请在应用中心查看。");
      return;
    }
    if (
      !isDeviceOperator &&
      OPERATOR_ONLY_APP_ROUTES.has(workbenchRoutePath(app.route))
    ) {
      toast.info("家庭成员不能打开设备级管理工具");
      return;
    }
    if (app.route === "/browser") {
      openBrowser();
      setOverlay("launchpad", false);
      setOverlay("spotlight", false);
      return;
    }
    if (app.route === "/photos") {
      setPhotosOpen(true);
      setOverlay("launchpad", false);
      setOverlay("spotlight", false);
      return;
    }
    if (app.route === "/tv") {
      setOverlay("launchpad", false);
      setOverlay("spotlight", false);
      navigate(chooseShellMode("tv"));
      return;
    }
    if (app.route === "/storage-center") {
      setStorageCenterOpen(true);
      setOverlay("launchpad", false);
      setOverlay("spotlight", false);
      return;
    }
    if (app.route === "/phone-mirror") {
      setDeviceLinkIntent("phone-mirror");
      setDeviceLinkOpen(true);
      setOverlay("launchpad", false);
      setOverlay("spotlight", false);
      return;
    }
    if (app.route === "/device-link") {
      setDeviceLinkIntent("devices");
      setDeviceLinkOpen(true);
      setOverlay("launchpad", false);
      setOverlay("spotlight", false);
      return;
    }
    if (app.route === "/hub") {
      setHubOpen(true);
      setOverlay("launchpad", false);
      setOverlay("spotlight", false);
      return;
    }
    if (workbenchRoutePath(app.route) === "/workspace") {
      openSystemSettings();
      return;
    }
    if (isLocalDatabaseRoute(app.route)) {
      const route = routeOverride || app.route;
      openWindow({
        id: `agent-app:${route}`,
        title: app.name,
        url: resolveAgentAppUrl(route),
        content: (
          <LocalDatabaseApp
            initialRoute={route}
            onOpenWorkbench={openWorkspace}
          />
        ),
      });
      setOverlay("launchpad", false);
      setOverlay("spotlight", false);
      return;
    }
    // Agent 工作台类应用直接作为 React 内容开进桌面窗口。
    if (app.windowed) {
      openWorkspace(routeOverride || app.route, { title: app.name });
      setOverlay("launchpad", false);
      setOverlay("spotlight", false);
      return;
    }
    navigate(app.route);
  };

  const chooseAppPresentation = (
    app: DesktopApp,
    options?: { ask?: boolean },
  ) => {
    if (shouldOpenDesktopAppDirectly(app.route, options)) {
      openApp(app);
      return;
    }
    setOverlay("launchpad", false);
    setOverlay("spotlight", false);
    setAppOpenChoice(app);
  };

  // Echo OS:Dock 的"本地应用"段只接真实数据(Docker 应用注册器)。
  // API 不可用或没有应用时保持为空，不能用不可启动的占位图标伪报能力。
  const { apps: applianceApps, refresh: refreshApplianceApps } =
    useApplianceApps(true);
  // 原生 shell:本地已装应用(仅 Electron 会话 shell;web 端为空,Dock 不变)。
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

  const executeInstantDesktopAction = (
    action: InstantDesktopAction,
  ): boolean => {
    switch (action.kind) {
      case "open-tv":
        navigate(chooseShellMode("tv"));
        return true;
      case "open-settings":
        setDesktopMode("workspace");
        openSystemSettingsSection(
          action.settingsSection ??
            (isDeviceOperator ? "account" : "appearance"),
        );
        return true;
      case "open-finder":
        setDesktopMode("workspace");
        openFinder();
        return true;
      case "open-photos":
        setDesktopMode("workspace");
        setPhotosOpen(true);
        return true;
      case "search-photos":
        setDesktopMode("workspace");
        if (action.payload) {
          setPhotoSearchRequest({ query: action.payload });
        }
        setPhotosOpen(true);
        return true;
      case "open-hub":
        setDesktopMode("workspace");
        setHubOpen(true);
        return true;
      case "open-browser":
        setDesktopMode("workspace");
        openBrowser();
        return true;
      case "search-browser":
      case "open-url":
        setDesktopMode("workspace");
        openBrowser(action.payload);
        return true;
      case "open-launchpad":
        setOverlay("launchpad", true);
        return true;
      case "theme-dark":
        handleSelectDesktopTheme("theme-glass");
        return true;
      case "theme-light":
        handleSelectDesktopTheme("theme-white");
        return true;
      case "open-workspace-mode":
        persistDesktopMode("workspace");
        setDesktopMode("workspace");
        toast.success("已展开多窗口任务视图");
        return true;
      case "layout-coding":
        applyOfficeLayoutPreset("coding");
        return true;
      case "layout-research":
        applyOfficeLayoutPreset("research");
        return true;
      case "layout-focus":
        applyOfficeLayoutPreset("focus");
        return true;
      case "open-computer-console":
        setDesktopMode("workspace");
        openWorkspace("/workspace/computer", { title: "电脑自动化控制台" });
        return true;
      case "open-automation-setup":
        setAutomationSetupOpen(true);
        return true;
      case "open-latest-result": {
        const ready =
          ephemeralReadyTask ??
          taskProjection?.tasks.find(
            (task) =>
              task.displayStatus === "completed" &&
              Boolean(parseEphemeralResult(task)),
          ) ??
          null;
        if (ready) {
          setEphemeralResultTask(ready);
        } else {
          setTaskSpaceOpen(true);
        }
        return true;
      }
      default:
        return false;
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

  const activeTaskCount = taskProjection?.counts.active ?? 0;
  const decidableApprovalCount = pendingApprovalCount(taskProjection);
  const waitingApprovalCount =
    decidableApprovalCount > 0
      ? decidableApprovalCount
      : (taskProjection?.counts.waitingApproval ?? 0);
  const hasNativeSystemInfo =
    typeof window !== "undefined" &&
    Boolean(window.echo?.desktop?.getSystemInfo);

  const isDesktopAppRunning = (app: DesktopApp) =>
    app.route === "/browser"
      ? browserOpen
      : app.route === "/photos"
        ? photosOpen
        : app.route === "/storage-center"
          ? storageCenterOpen
          : app.route === "/device-link"
            ? deviceLinkOpen ||
              windows.some((win) => win.id.startsWith("phone-mirror:"))
            : app.route === "/hub"
              ? hubOpen
              : workbenchRoutePath(app.route) === "/workspace"
                ? accountSecurityOpen
                : Boolean(app.windowed && isAppWindowOpen(app.route));

  const macShellApps: MacShellApp[] = buildOrderedDesktopShellApps({
    desktopShellApps: visibleDesktopApps.map((app) => ({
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

  useEffect(() => {
    if (!organizerEnabled) return;
    const off = window.echo?.on?.("desktop:organize-now", () => {
      setDesktopCategory("all");
      setDesktopSearch("");
      setDesktopDrawerOpen(true);
    });
    return () => off?.();
  }, [organizerEnabled]);

  useEffect(() => {
    // 寄生模式专属:透明叠加真实桌面。原生 OS 桌面不透明,跳过。
    if (IS_NATIVE_DESKTOP || !organizerEnabled) return;
    document.documentElement.classList.add("desktop-overlay");
    return () => {
      document.documentElement.classList.remove("desktop-overlay");
      void window.echo?.window?.setMousePassthrough?.(false);
    };
  }, [organizerEnabled]);

  useEffect(() => {
    // 寄生模式专属:空白处鼠标穿透到真实桌面。原生 OS 桌面不需要。
    if (IS_NATIVE_DESKTOP || !organizerEnabled) return;
    if (!window.echo?.window?.setMousePassthrough) return;

    const setPassthrough = (enabled: boolean) => {
      if (mousePassthroughRef.current === enabled) return;
      mousePassthroughRef.current = enabled;
      void window.echo?.window?.setMousePassthrough?.(enabled).catch(() => {
        mousePassthroughRef.current = !enabled;
      });
    };

    if (desktopDrawerOpen) {
      setPassthrough(false);
      return;
    }

    const onPointerMove = (event: PointerEvent) => {
      const target = event.target;
      const overInteractive =
        target instanceof Element &&
        !!target.closest("[data-desktop-interactive]");
      setPassthrough(!overInteractive);
    };

    const onPointerLeave = () => setPassthrough(true);

    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerleave", onPointerLeave, true);
    setPassthrough(true);

    return () => {
      document.removeEventListener("pointermove", onPointerMove, true);
      document.removeEventListener("pointerleave", onPointerLeave, true);
      setPassthrough(false);
    };
  }, [desktopDrawerOpen, organizerEnabled]);

  useEffect(() => {
    if (!organizerEnabled) return;
    let alive = true;
    if (!window.echo?.desktop) return;
    setLoadingItems(true);
    setItemsError(null);
    window.echo.desktop
      .listItems()
      .then((result) => {
        if (!alive) return;
        setLoadingItems(false);
        if (!result.ok) {
          setItemsError(result.error || "读取桌面文件失败");
          setNativeDesktopItems([]);
          return;
        }
        setNativeDesktopItems(result.items);
      })
      .catch((e) => {
        if (!alive) return;
        setLoadingItems(false);
        setItemsError(e instanceof Error ? e.message : "读取桌面文件失败");
        setNativeDesktopItems([]);
      });
    return () => {
      alive = false;
    };
  }, [organizerEnabled]);

  useEffect(() => {
    if (!desktopDrawerOpen) return;
    const timer = setTimeout(() => {
      closeButtonRef.current?.focus();
    }, 100);
    return () => clearTimeout(timer);
  }, [desktopDrawerOpen]);

  useEffect(() => {
    if (!desktopDrawerOpen) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setDesktopDrawerOpen(false);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [desktopDrawerOpen]);

  useEffect(() => {
    const closeMenus = () => {
      setContextMenu(null);
      setDesktopMenu(null);
      setNativeWindowMenu(null);
      setTrashMenu(null);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") closeMenus();
    };
    document.addEventListener("click", closeMenus);
    // Capture phase: a new right-click closes the open menu before the
    // target's own onContextMenu opens its menu, so two never stack.
    document.addEventListener("contextmenu", closeMenus, true);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("click", closeMenus);
      document.removeEventListener("contextmenu", closeMenus, true);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const cycleWallpaper = () => {
    cycleWallpaperAppearance();
    setDesktopMenu(null);
  };

  const filteredDesktopItems = useMemo(() => {
    const search = debouncedSearch.trim().toLowerCase();
    return nativeDesktopItems.filter((item) => {
      const matchesCategory =
        desktopCategory === "all" ||
        getDesktopItemCategory(item) === desktopCategory;
      if (!matchesCategory) return false;
      if (!search) return true;
      return `${item.name} ${item.subtitle} ${item.extension}`
        .toLowerCase()
        .includes(search);
    });
  }, [desktopCategory, debouncedSearch, nativeDesktopItems]);

  const groupedDesktopItems = useMemo(
    () => groupDesktopItems(filteredDesktopItems),
    [filteredDesktopItems],
  );

  const openDesktopFile = (item: NativeDesktopItem) => {
    void window.echo?.desktop?.openItem(item.path);
  };

  const refreshDesktopItems = () => {
    if (!window.echo?.desktop) return;
    setLoadingItems(true);
    setItemsError(null);
    window.echo.desktop
      .listItems()
      .then((result) => {
        setLoadingItems(false);
        if (result.ok) {
          setNativeDesktopItems(result.items);
        } else {
          setItemsError(result.error || "刷新失败");
        }
      })
      .catch((e) => {
        setLoadingItems(false);
        setItemsError(e instanceof Error ? e.message : "刷新失败");
      });
  };

  const organizer = useDesktopOrganizer(refreshDesktopItems);
  const archiving = organizer.busy === "move";
  const undoing = organizer.busy === "undo";

  const archiveDesktopFile = (srcPath: string, folderName: string) =>
    organizer.run(
      "move",
      async () => {
        const desktop = window.echo?.desktop;
        if (!desktop?.moveItem)
          return { ok: false, failed: 1, error: "桌面整理服务不可用" };
        const listing = await desktop.listItems();
        if (!listing.ok || !listing.desktopPath) {
          return {
            ok: false,
            failed: 1,
            error: "无法读取桌面位置，未执行移动",
          };
        }
        const separator = listing.desktopPath.includes("\\") ? "\\" : "/";
        const destDir =
          listing.desktopPath.replace(/[\\/]$/, "") + separator + folderName;
        return desktop.moveItem(srcPath, destDir);
      },
      true,
    );

  const handleAutoArchive = async () => {
    if (!window.echo?.desktop?.moveItemsBatch) return;
    const fileItems = nativeDesktopItems.filter(
      (item) => item.kind === "file" && getDesktopItemCategory(item) !== "app",
    );
    if (fileItems.length === 0) {
      toast.info("桌面上没有可整理的文件");
      return;
    }
    const batch = fileItems.map((item) => ({
      srcPath: item.path,
      category: getDesktopItemCategory(item),
    }));
    const desktop = window.echo.desktop;
    await organizer.run("move", () => desktop.moveItemsBatch(batch));
  };

  const handleUndo = async () => {
    if (!window.echo?.desktop?.undoMoves) return;
    const desktop = window.echo.desktop;
    await organizer.run("undo", (operationId) =>
      desktop.undoMoves(operationId),
    );
  };

  const handleContextMenuAction = async (
    action: "open" | "archive",
    item: NativeDesktopItem,
  ) => {
    setContextMenu(null);
    if (action === "open") {
      openDesktopFile(item);
    } else if (action === "archive") {
      if (!window.echo?.desktop?.moveItem) return;
      const category = getDesktopItemCategory(item);
      if (category === "app" || category === "folder") {
        toast.info("仅支持归档文件");
        return;
      }
      const folderName = ARCHIVE_FOLDER_MAP[category];
      if (folderName) await archiveDesktopFile(item.path, folderName);
    }
  };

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
    desktopMode === "pure"
      ? "ECHO OS"
      : !focusedWindowTitle || focusedWindowTitle === "文件"
        ? "文件管理器"
        : focusedWindowTitle;

  const handleToggleDesktopMode = useCallback(() => {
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
  }, [setDesktopMode]);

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
  return { ...prev, openApp, chooseAppPresentation, applianceApps, refreshApplianceApps, reportNativeAppLaunchError, nativeApps, nativeWindows, openNativeApp, focusNativeWindow, minimizeNativeWindow, closeNativeWindow, appStoreApp, nativeFileManagerApp, dockNativeApps, openAppStore, openFinder, libraryApplianceApps, dockApplianceApps, openApplianceApp, executeInstantDesktopAction, confirmAppControl, resolveHubApplianceApp, openHubApplianceApp, isAppWindowOpen, activeTaskCount, decidableApprovalCount, waitingApprovalCount, hasNativeSystemInfo, isDesktopAppRunning, macShellApps, documentLibraryApp, desktopShortcuts, cycleWallpaper, filteredDesktopItems, groupedDesktopItems, openDesktopFile, refreshDesktopItems, organizer, archiving, undoing, archiveDesktopFile, handleAutoArchive, handleUndo, handleContextMenuAction, submit, focusedWindowTitle, menuBarActiveApp, handleToggleDesktopMode, openTaskSpace, handleRequestDesktopApprovalDecision };
}
export type DesktopAppsAndApprovalsState = ReturnType<typeof useDesktopAppsAndApprovals>;
