import {
  useDesktopWorkspaces,
} from "@/appliance/use-desktop-workspaces";
import {
  useDesktopWorkspaceRequest,
} from "@/appliance/use-desktop-workspace-request";
import {
  useDesktopBrowserRequest,
} from "@/appliance/use-desktop-browser-request";
import {
  BROWSER_OPEN_URL_REQUEST_EVENT,
} from "@/components/browser/browser-store";
import type {
  BrowserSearchRequest,
} from "@/app/browser/page";
import {
  useDesktopAction,
} from "@/appliance/use-desktop-action";
import {
  revealFileRequest,
} from "@/appliance/desktop-actions";
import {
  findWorkbenchApp,
  isLocalDatabaseRoute,
  workbenchRoutePath,
} from "@/core/workbench/apps";
import {
  LocalDatabaseApp,
} from "@/appliance/local-database-app";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  toast,
} from "sonner";
import type {
  ApplianceApp,
} from "@/appliance/apps";
import {
  useSystemUpdates,
} from "@/appliance/use-system-updates";
import {
  findNativeSystemSettingsApp,
} from "@/appliance/apps-native";
import {
  ApplianceAuthStatusError,
  fetchApplianceAuthStatus,
} from "@/appliance/auth";
import type {
  AccountSecuritySection,
} from "@/appliance/account-security-panel";
import type {
  OsAgentSettingsSection,
} from "@/components/workspace/settings/system-agent-settings-content";
import {
  normalizeSettingsSection,
} from "@/components/workspace/settings/settings-sections";
import {
  resolveSystemSettingsSurface,
} from "@/appliance/system-settings-surface";
import {
  useSystemAppWindow,
  type SystemAppId,
} from "@/appliance/system-app-window";
import {
  loadAgentWorkspaceConfig,
  resolveAgentAppUrl,
} from "@/appliance/agent-workspace";
import type {
  LinkedDevice,
} from "@/appliance/device-link";
import {
  PhoneMirrorApp,
} from "@/appliance/phone-mirror-app";
import {
  type DesktopApp,
  OPERATOR_ONLY_APP_ROUTES,
  IS_NATIVE_DESKTOP,
} from "@/app/desktop/desktop-catalog";
import type { DesktopCoreState } from "@/app/desktop/use-desktop-core";

export function useDesktopWindows(core: DesktopCoreState) {
  const {
    aboutOpen,
    accountSecuritySection,
    applianceAuthProbe,
    applianceAuthRequired,
    applianceAuthed,
    authError,
    authLoading,
    authStatus,
    isAuthenticated,
    isDeviceOperator,
    isElectronShell,
    navigate,
    setAccountSecuritySection,
    setAgentSettingsSection,
    setApplianceAuthError,
    setApplianceAuthRequired,
    setApplianceAuthed,
    setApplianceRole,
    setDesktopDrawerOpen,
    setDesktopMode,
    setOverlay,
    systemControls,
    toggleOverlay,
    workbenchAvailability,
  } = core;
  const [query, setQuery] = useState("");

  const [appOpenChoice, setAppOpenChoice] = useState<DesktopApp | null>(null);

  const {
    windows,
    minimized,
    focusedWin,
    geometries,
    stack: windowStack,
    openWindow,
    closeWindow,
    minimizeWindow,
    restoreWindow,
    focusWindow,
    openWorkspace,
    updateWindowGeometry,
  } = useDesktopWorkspaces(useCallback(() => setDesktopMode("workspace"), []));

  const [fileManagerOpen, setFileManagerOpen] = useSystemAppWindow(
    "files",
    windows,
    openWindow,
    closeWindow,
  );

  const [photosOpen, setPhotosOpen] = useSystemAppWindow(
    "photos",
    windows,
    openWindow,
    closeWindow,
  );

  const [taskSpaceOpen, setTaskSpaceOpen] = useSystemAppWindow(
    "task-space",
    windows,
    openWindow,
    closeWindow,
  );

  const [decisionInboxOpen, setDecisionInboxOpen] = useSystemAppWindow(
    "decision-inbox",
    windows,
    openWindow,
    closeWindow,
  );

  const [showWidget, setShowWidget] = useSystemAppWindow(
    "activity-monitor",
    windows,
    openWindow,
    closeWindow,
  );

  const [accountSecurityOpen, setAccountSecurityOpen] = useSystemAppWindow(
    "settings",
    windows,
    openWindow,
    closeWindow,
  );

  const [settingsBusy, setSettingsBusy] = useState(false);

  useEffect(() => {
    if (
      !isDeviceOperator &&
      !["appearance", "wallpaper", "models", "agent"].includes(
        accountSecuritySection,
      )
    ) {
      setAccountSecuritySection("appearance");
    }
  }, [accountSecuritySection, isDeviceOperator]);

  const [browserOpen, setBrowserOpen] = useSystemAppWindow(
    "browser",
    windows,
    openWindow,
    closeWindow,
  );

  const [browserSearchRequest, setBrowserSearchRequest] =
    useState<BrowserSearchRequest | null>(null);

  const browserSearchRevision = useRef(0);

  const openBrowser = useCallback(
    (query?: string) => {
      if (query?.trim()) {
        setBrowserSearchRequest({
          query: query.trim(),
          revision: ++browserSearchRevision.current,
        });
      }
      setBrowserOpen(true);
    },
    [setBrowserOpen],
  );

  const [photoSearchRequest, setPhotoSearchRequest] = useState<{
    query: string;
    selectedPath?: string;
  } | null>(null);

  const [fileOpenRequest, setFileOpenRequest] = useState<{
    path: string;
    selectedPath?: string;
  } | null>(null);

  const [fileOpenTrash, setFileOpenTrash] = useState(false);

  useDesktopAction(applianceAuthed === true, (action) => {
    if (action.type === "photos.search" || action.type === "photos.reveal") {
      setPhotoSearchRequest({
        query: action.query,
        ...(action.type === "photos.reveal"
          ? { selectedPath: action.path }
          : {}),
      });
      setPhotosOpen(true);
    } else {
      setFileOpenRequest(
        action.type === "files.reveal"
          ? revealFileRequest(action.path)
          : { path: action.path },
      );
      setFileManagerOpen(true);
    }
  });

  const [storageCenterOpen, setStorageCenterOpen] = useSystemAppWindow(
    "storage-center",
    windows,
    openWindow,
    closeWindow,
  );

  const [deviceLinkOpen, setDeviceLinkOpen] = useSystemAppWindow(
    "device-link",
    windows,
    openWindow,
    closeWindow,
  );

  const [deviceLinkIntent, setDeviceLinkIntent] = useState<
    "devices" | "phone-mirror"
  >("devices");

  const [hubOpen, setHubOpen] = useSystemAppWindow(
    "hub",
    windows,
    openWindow,
    closeWindow,
  );

  const [pendingAppControl, setPendingAppControl] = useState<{
    operation: "start" | "stop";
    app: ApplianceApp;
  } | null>(null);

  const openFiles = () => {
    if (IS_NATIVE_DESKTOP) setFileManagerOpen(true);
    else if (isElectronShell) setDesktopDrawerOpen(true);
    else setFileManagerOpen(true);
  };

  const openSpotlight = useCallback(() => {
    setOverlay("controlCenter", false);
    setOverlay("notifications", false);
    setOverlay("liquidGlass", false);
    setOverlay("launchpad", false);
    setOverlay("spotlight", true);
  }, [setOverlay]);

  const toggleControlCenter = () => {
    setOverlay("notifications", false);
    setOverlay("spotlight", false);
    setOverlay("liquidGlass", false);
    toggleOverlay("controlCenter");
  };

  const toggleNotifications = () => {
    setOverlay("controlCenter", false);
    setOverlay("spotlight", false);
    setOverlay("liquidGlass", false);
    toggleOverlay("notifications");
  };

  const openLiquidGlass = () => {
    setOverlay("controlCenter", false);
    setOverlay("notifications", false);
    setOverlay("spotlight", false);
    setOverlay("liquidGlass", true);
  };

  const openSystemSettingsSection = (section: AccountSecuritySection) => {
    const personalSections = new Set<AccountSecuritySection>([
      "appearance",
      "wallpaper",
      "models",
      "agent",
    ]);
    if (!isDeviceOperator && !personalSections.has(section)) {
      toast.info("家庭成员不能修改设备级设置");
      return;
    }
    setOverlay("controlCenter", false);
    setOverlay("notifications", false);
    setOverlay("about", false);
    const openEchoSettings = () => {
      setAccountSecuritySection(section);
      setAccountSecurityOpen(true);
    };
    const nativeAppsApi = window.echo?.apps;
    if (
      nativeAppsApi &&
      resolveSystemSettingsSurface(!!nativeAppsApi, {
        platform: window.echo?.platform,
        nativeShell: systemControls?.nativeShell === true,
      }) === "native"
    ) {
      void nativeAppsApi
        .list()
        .then(async (apps) => {
          const settingsApp = findNativeSystemSettingsApp(apps);
          if (!settingsApp) {
            throw new Error("原生 KDE 系统设置未安装");
          }
          const result = await nativeAppsApi.launch(settingsApp.id);
          if (!result.ok) {
            throw new Error(result.error || "原生系统设置启动失败");
          }
        })
        .catch((error: unknown) => {
          const message =
            error instanceof Error ? error.message : "原生系统设置启动失败";
          toast.error(`${message}，已打开内置设置`);
          openEchoSettings();
        });
      return;
    }
    openEchoSettings();
  };

  const openSystemSettings = () =>
    openSystemSettingsSection(isDeviceOperator ? "account" : "appearance");

  const openStorageSettings = () => openSystemSettingsSection("storage");

  const openSystemAgentSettings = useCallback(
    (section: OsAgentSettingsSection = "models") => {
      setAgentSettingsSection(section);
      setAccountSecuritySection(
        section === "models"
          ? "models"
          : section === "appearance"
            ? "appearance"
            : "agent",
      );
      setAccountSecurityOpen(true);
    },
    [setAccountSecurityOpen],
  );

  useEffect(() => {
    const open = (event: Event) => {
      const requestedRaw =
        event instanceof CustomEvent &&
        typeof event.detail?.section === "string"
          ? event.detail.section
          : "models";
      const requested = normalizeSettingsSection(requestedRaw);
      // The AI browser's start page asks for the signed-in account.
      if (requested === "account") {
        if (!isDeviceOperator) {
          toast.info("家庭成员不能修改设备级设置");
          return;
        }
        setAccountSecuritySection("account");
        setAccountSecurityOpen(true);
        return;
      }
      openSystemAgentSettings(requested as OsAgentSettingsSection);
    };
    window.addEventListener("echo:open-system-settings", open);
    return () => window.removeEventListener("echo:open-system-settings", open);
  }, [isDeviceOperator, openSystemAgentSettings, setAccountSecurityOpen]);

  useDesktopWorkspaceRequest({
    ready:
      applianceAuthed === true &&
      !authLoading &&
      (authStatus?.enabled === false || isAuthenticated),
    onOpen: openWorkspace,
  });

  const browserSessionReady =
    !authLoading &&
    !authError &&
    (authStatus?.enabled === false || isAuthenticated) &&
    applianceAuthed === true;

  useDesktopBrowserRequest({ ready: browserSessionReady, onOpen: openBrowser });

  useEffect(() => {
    if (!browserSessionReady) return;
    const open = () => openBrowser();
    window.addEventListener(BROWSER_OPEN_URL_REQUEST_EVENT, open);
    return () =>
      window.removeEventListener(BROWSER_OPEN_URL_REQUEST_EVENT, open);
  }, [browserSessionReady, openBrowser]);

  useEffect(() => {
    if (authLoading || authError) {
      setApplianceAuthRequired(null);
      setApplianceAuthed(null);
      setApplianceRole(null);
      setApplianceAuthError(null);
      return;
    }

    let alive = true;
    fetchApplianceAuthStatus()
      .then((s) => {
        if (alive) {
          setApplianceAuthRequired(s.authRequired);
          setApplianceAuthed(!s.authRequired || s.authenticated);
          setApplianceRole(s.role);
          setApplianceAuthError(null);
        }
      })
      .catch((error: unknown) => {
        if (!alive) return;
        // 非 appliance 的开发母体没有此接口；仅明确的 404 可以放行。
        if (error instanceof ApplianceAuthStatusError && error.status === 404) {
          setApplianceAuthRequired(false);
          setApplianceAuthed(true);
          setApplianceRole("operator");
          setApplianceAuthError(null);
          return;
        }
        setApplianceAuthRequired(null);
        setApplianceAuthed(null);
        setApplianceRole(null);
        setApplianceAuthError(
          error instanceof Error ? error : new Error("无法确认 appliance 会话"),
        );
      });
    return () => {
      alive = false;
    };
  }, [applianceAuthProbe, authError, authLoading]);

  useEffect(() => {
    // 只读取同源存储配置；Agent 工作台本身已经内建。
    void loadAgentWorkspaceConfig();
  }, []);

  useEffect(() => {
    if (authLoading || applianceAuthRequired !== true || !authStatus?.enabled)
      return;
    setApplianceAuthed(isAuthenticated);
  }, [applianceAuthRequired, authLoading, authStatus?.enabled, isAuthenticated]);

  const {
    capabilities: systemUpdateCapabilities,
    status: systemUpdateStatus,
    busy: systemUpdateBusy,
    refresh: refreshSystemUpdate,
    apply: applySystemUpdate,
  } = useSystemUpdates({
    surfaceOpen:
      aboutOpen ||
      (accountSecurityOpen && accountSecuritySection === "general"),
  });

  const openPhoneMirror = (device: LinkedDevice) => {
    if (!isDeviceOperator || !device.online || device.platform !== "android")
      return;
    setDeviceLinkOpen(false);
    const id = `phone-mirror:${device.id}`;
    openWindow({
      id,
      title: `${[device.brand, device.model].filter(Boolean).join(" ") || device.id} · 手机协同`,
      url: "/phone-mirror",
      integratedChrome: true,
      content: (
        <PhoneMirrorApp deviceId={device.id} onClose={() => closeWindow(id)} />
      ),
    });
  };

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

  const chooseAppPresentation = (app: DesktopApp) => {
    if (findWorkbenchApp(app.route)) {
      setOverlay("launchpad", false);
      setOverlay("spotlight", false);
      setAppOpenChoice(app);
    } else openApp(app);
  };

  const closeFilesApp = () => {
    setFileManagerOpen(false);
    setFileOpenTrash(false);
  };

  const closePhotosApp = () => {
    setPhotosOpen(false);
    setPhotoSearchRequest(null);
  };

  const closeSystemApp = (app: SystemAppId) => {
    if (app === "files") closeFilesApp();
    else if (app === "photos") closePhotosApp();
    else if (app === "hub") setHubOpen(false);
    else if (app === "storage-center") setStorageCenterOpen(false);
    else if (app === "device-link") setDeviceLinkOpen(false);
    else if (app === "activity-monitor") setShowWidget(false);
    else if (app === "decision-inbox") setDecisionInboxOpen(false);
    else if (app === "settings") {
      if (settingsBusy) return;
      setAccountSecurityOpen(false);
    } else if (app === "browser") {
      setBrowserSearchRequest(null);
      setBrowserOpen(false);
    } else setTaskSpaceOpen(false);
  };

  return {
    accountSecurityOpen,
    appOpenChoice,
    applySystemUpdate,
    browserOpen,
    browserSearchRequest,
    chooseAppPresentation,
    closeFilesApp,
    closePhotosApp,
    closeSystemApp,
    closeWindow,
    decisionInboxOpen,
    deviceLinkIntent,
    deviceLinkOpen,
    fileManagerOpen,
    fileOpenRequest,
    fileOpenTrash,
    focusWindow,
    focusedWin,
    geometries,
    hubOpen,
    minimizeWindow,
    minimized,
    openApp,
    openBrowser,
    openFiles,
    openLiquidGlass,
    openPhoneMirror,
    openSpotlight,
    openStorageSettings,
    openSystemAgentSettings,
    openSystemSettings,
    openSystemSettingsSection,
    openWindow,
    openWorkspace,
    pendingAppControl,
    photoSearchRequest,
    photosOpen,
    query,
    refreshSystemUpdate,
    restoreWindow,
    setAccountSecurityOpen,
    setAppOpenChoice,
    setDecisionInboxOpen,
    setDeviceLinkOpen,
    setFileManagerOpen,
    setFileOpenTrash,
    setHubOpen,
    setPendingAppControl,
    setQuery,
    setSettingsBusy,
    setShowWidget,
    setStorageCenterOpen,
    setTaskSpaceOpen,
    showWidget,
    storageCenterOpen,
    systemUpdateBusy,
    systemUpdateCapabilities,
    systemUpdateStatus,
    taskSpaceOpen,
    toggleControlCenter,
    toggleNotifications,
    updateWindowGeometry,
    windowStack,
    windows,
  };
}

export type DesktopWindowsState = ReturnType<typeof useDesktopWindows>;
