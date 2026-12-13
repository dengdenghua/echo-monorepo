import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { chooseShellMode } from "@/core/router/shell-mode";
import {
  findWorkbenchApp,
  isLocalDatabaseRoute,
  workbenchRoutePath,
} from "@/core/workbench/apps";
import { workbenchRoute } from "@/core/router/desktop-workspace-route";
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
  findNativeSystemSettingsApp,
  isNativeSystemSettingsApp,
  useNativeApps,
} from "@/appliance/apps-native";
import { requestHighRiskApproval } from "@/appliance/approval";
import type { AccountSecuritySection } from "@/appliance/account-security-panel";
import type { OsAgentSettingsSection } from "@/components/workspace/settings/system-agent-settings-content";
import { normalizeSettingsSection } from "@/components/workspace/settings/settings-sections";
import type { HubApp } from "@/appliance/hub";
import { OPEN_ECHO_HUB_EVENT } from "@/core/apps/app-presentation";
import { resolveSystemSettingsSurface } from "@/appliance/system-settings-surface";
import type { RelayContextToWorkbenchPayload } from "@/appliance/agent-workspace";
import type { LinkedDevice } from "@/appliance/device-link";
import type { DesktopWindow } from "@/appliance/app-window";
import type { WindowGeometry } from "@/appliance/use-desktop-windows";
import type { DesktopOverlayKey } from "@/appliance/use-desktop-overlays";
import type { SystemControlState } from "@/types/electron";
import {
  ECHO_APP_STORE_ID,
  IS_NATIVE_DESKTOP,
  OPERATOR_ONLY_APP_ROUTES,
  shouldOpenDesktopAppDirectly,
  type DesktopApp,
} from "./desktop-apps-registry";
import { buildLocalDatabaseWindow, buildPhoneMirrorWindow } from "./desktop-lazy-apps";

export function useDesktopAppLauncher({
  isDeviceOperator,
  isElectronShell,
  workbenchAvailability,
  systemControls,
  windows,
  openWindow,
  closeWindow,
  openWorkspace,
  openBrowser,
  setOverlay,
  toggleOverlay,
  setPhotosOpen,
  setFileManagerOpen,
  setDesktopDrawerOpen,
  setStorageCenterOpen,
  setDeviceLinkOpen,
  setDeviceLinkIntent,
  setHubOpen,
  setAccountSecurityOpen,
  browserOpen,
  photosOpen,
  storageCenterOpen,
  deviceLinkOpen,
  hubOpen,
  accountSecurityOpen,
  relayContextToWorkbench,
  recordDesktopContext,
}: {
  isDeviceOperator: boolean;
  isElectronShell: boolean;
  workbenchAvailability: ReadonlyMap<string, boolean> | null;
  systemControls: SystemControlState | null | undefined;
  windows: readonly DesktopWindow[];
  openWindow: (win: DesktopWindow, geometry?: WindowGeometry) => void;
  closeWindow: (id: string) => void;
  openWorkspace: (
    route: string,
    options?: { state?: unknown; title?: string; geometry?: WindowGeometry },
  ) => void;
  openBrowser: (query?: string) => void;
  setOverlay: (name: DesktopOverlayKey, value: boolean) => void;
  toggleOverlay: (name: DesktopOverlayKey) => void;
  setPhotosOpen: (open: boolean) => void;
  setFileManagerOpen: (open: boolean) => void;
  setDesktopDrawerOpen: (open: boolean) => void;
  setStorageCenterOpen: (open: boolean) => void;
  setDeviceLinkOpen: (open: boolean) => void;
  setDeviceLinkIntent: (intent: "devices" | "phone-mirror") => void;
  setHubOpen: (open: boolean) => void;
  setAccountSecurityOpen: (open: boolean) => void;
  browserOpen: boolean;
  photosOpen: boolean;
  storageCenterOpen: boolean;
  deviceLinkOpen: boolean;
  hubOpen: boolean;
  accountSecurityOpen: boolean;
  relayContextToWorkbench: (payload: RelayContextToWorkbenchPayload) => void;
  recordDesktopContext: (input: {
    kind: "window";
    label: string;
    source: string;
    appHint: string;
    uri?: string;
  }) => Promise<unknown>;
}) {
  const navigate = useNavigate();
  const [appOpenChoice, setAppOpenChoice] = useState<DesktopApp | null>(null);
  const [accountSecuritySection, setAccountSecuritySection] =
    useState<AccountSecuritySection>("account");
  const [agentSettingsSection, setAgentSettingsSection] =
    useState<OsAgentSettingsSection>("models");
  const [superDeviceOpen, setSuperDeviceOpenRaw] = useState(false);
  const [superDeviceMounted, setSuperDeviceMounted] =
    useState(superDeviceOpen);
  const setSuperDeviceOpen = useCallback(
    (next: boolean | ((prev: boolean) => boolean)) => {
      setSuperDeviceOpenRaw((prev) => {
        const resolved = typeof next === "function" ? next(prev) : next;
        if (resolved) {
          setOverlay("controlCenter", false);
          setOverlay("notifications", false);
          setOverlay("spotlight", false);
          setOverlay("liquidGlass", false);
          setOverlay("launchpad", false);
        }
        return resolved;
      });
    },
    [setOverlay],
  );
  const [pendingAppControl, setPendingAppControl] = useState<{
    operation: "start" | "stop";
    app: ApplianceApp;
  } | null>(null);

  useEffect(() => {
    if (superDeviceOpen) setSuperDeviceMounted(true);
  }, [superDeviceOpen]);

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

  const openFiles = useCallback(() => {
    if (IS_NATIVE_DESKTOP) setFileManagerOpen(true);
    else if (isElectronShell) setDesktopDrawerOpen(true);
    else setFileManagerOpen(true);
  }, [isElectronShell, setDesktopDrawerOpen, setFileManagerOpen]);

  // useCallback：本函数被窗口快捷键 effect 依赖，且作为 onOpenSpotlight 下传。
  // 记忆化后引用稳定，effect 不会每次渲染都重挂监听，子组件也不会被无谓刷新。
  const openSpotlight = useCallback(() => {
    setSuperDeviceOpenRaw(false);
    setOverlay("controlCenter", false);
    setOverlay("notifications", false);
    setOverlay("liquidGlass", false);
    setOverlay("launchpad", false);
    setOverlay("spotlight", true);
  }, [setOverlay]);

  const toggleControlCenter = useCallback(() => {
    setSuperDeviceOpenRaw(false);
    setOverlay("notifications", false);
    setOverlay("spotlight", false);
    setOverlay("liquidGlass", false);
    toggleOverlay("controlCenter");
  }, [setOverlay, toggleOverlay]);

  const toggleNotifications = useCallback(() => {
    setSuperDeviceOpenRaw(false);
    setOverlay("controlCenter", false);
    setOverlay("spotlight", false);
    setOverlay("liquidGlass", false);
    toggleOverlay("notifications");
  }, [setOverlay, toggleOverlay]);

  // 打开流光玻璃面板前先收起其他浮层，避免出现多层浮层叠加。
  const openLiquidGlass = useCallback(() => {
    setSuperDeviceOpenRaw(false);
    setOverlay("controlCenter", false);
    setOverlay("notifications", false);
    setOverlay("spotlight", false);
    setOverlay("liquidGlass", true);
  }, [setOverlay]);

  const openSystemSettingsSection = useCallback(
    (section: AccountSecuritySection) => {
      const personalSections = new Set<AccountSecuritySection>([
        "appearance",
        "wallpaper",
        "models",
        "agent",
        "guardrails",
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
    },
    [
      isDeviceOperator,
      setAccountSecurityOpen,
      setOverlay,
      systemControls?.nativeShell,
    ],
  );

  const openSystemSettings = useCallback(
    () => openSystemSettingsSection(isDeviceOperator ? "account" : "appearance"),
    [isDeviceOperator, openSystemSettingsSection],
  );
  const openStorageSettings = useCallback(
    () => openSystemSettingsSection("storage"),
    [openSystemSettingsSection],
  );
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

  const openPhoneMirror = useCallback(
    (device: LinkedDevice) => {
      if (!isDeviceOperator || !device.online || device.platform !== "android")
        return;
      setDeviceLinkOpen(false);
      const id = `phone-mirror:${device.id}`;
      openWindow(
        buildPhoneMirrorWindow({
          id,
          deviceId: device.id,
          title: `${[device.brand, device.model].filter(Boolean).join(" ") || device.id} · 手机协同`,
          onClose: () => closeWindow(id),
          onRelayToWorkbench: relayContextToWorkbench,
          onOpenDeviceLink: () => {
            setDeviceLinkIntent("phone-mirror");
            setDeviceLinkOpen(true);
          },
        }),
      );
    },
    [
      closeWindow,
      isDeviceOperator,
      openWindow,
      relayContextToWorkbench,
      setDeviceLinkIntent,
      setDeviceLinkOpen,
    ],
  );

  const openApp = useCallback(
    (app: DesktopApp, routeOverride?: string) => {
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
        void recordDesktopContext({
          kind: "window",
          label: app.name || "AI 浏览器",
          source: "desktop-window",
          appHint: "browser",
        });
        openBrowser();
        setOverlay("launchpad", false);
        setOverlay("spotlight", false);
        return;
      }
      if (app.route === "/photos") {
        void recordDesktopContext({
          kind: "window",
          label: app.name || "相册",
          source: "desktop-window",
          appHint: "photos",
        });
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
        void recordDesktopContext({
          kind: "window",
          label: app.name || "应用中心",
          source: "desktop-window",
          appHint: "hub",
        });
        setHubOpen(true);
        setOverlay("launchpad", false);
        setOverlay("spotlight", false);
        return;
      }
      void recordDesktopContext({
        kind: "window",
        label: app.name || app.route,
        source: "desktop-window",
        appHint: workbenchRoutePath(app.route).slice(1) || "workspace",
        uri: app.route,
      });
      if (workbenchRoutePath(app.route) === "/workspace") {
        openSystemSettings();
        return;
      }
      if (isLocalDatabaseRoute(app.route)) {
        const route = routeOverride || app.route;
        openWindow(
          buildLocalDatabaseWindow({
            route,
            title: app.name,
            onOpenWorkbench: openWorkspace,
          }),
        );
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
    },
    [
      isDeviceOperator,
      navigate,
      openBrowser,
      openSystemSettings,
      openWindow,
      openWorkspace,
      recordDesktopContext,
      setDeviceLinkIntent,
      setDeviceLinkOpen,
      setHubOpen,
      setOverlay,
      setPhotosOpen,
      setStorageCenterOpen,
      workbenchAvailability,
    ],
  );

  const chooseAppPresentation = useCallback(
    (app: DesktopApp, options?: { ask?: boolean }) => {
      if (shouldOpenDesktopAppDirectly(app.route, options)) {
        openApp(app);
        return;
      }
      setOverlay("launchpad", false);
      setOverlay("spotlight", false);
      setAppOpenChoice(app);
    },
    [openApp, setOverlay],
  );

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
  const openFinder = useCallback(() => {
    if (nativeFileManagerApp) {
      openNativeApp(nativeFileManagerApp);
      return;
    }
    openFiles();
  }, [nativeFileManagerApp, openFiles, openNativeApp]);
  const libraryApplianceApps = useMemo(
    () => applianceAppsForLibrary(applianceApps),
    [applianceApps],
  );
  const dockApplianceApps = useMemo(
    () => applianceAppsForDock(applianceApps),
    [applianceApps],
  );
  const openApplianceApp = useCallback(
    (app: ApplianceApp) => {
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
    },
    [isDeviceOperator, isElectronShell, openWindow],
  );

  const confirmAppControl = useCallback(
    async (password: string) => {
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
    },
    [closeWindow, pendingAppControl, refreshApplianceApps],
  );

  const resolveHubApplianceApp = useCallback(
    async (hubApp: HubApp): Promise<ApplianceApp | null> => {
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
    },
    [applianceApps],
  );

  const openHubApplianceApp = useCallback(
    async (hubApp: HubApp) => {
      const app = await resolveHubApplianceApp(hubApp);
      if (!app) {
        refreshApplianceApps();
        toast.error("应用入口仍在同步，请刷新 Hub 后重试");
        return;
      }
      setHubOpen(false);
      openApplianceApp(app);
    },
    [openApplianceApp, refreshApplianceApps, resolveHubApplianceApp, setHubOpen],
  );

  const isAppWindowOpen = useCallback(
    (route: string) =>
      windows.some((win) => {
        if (win.id === `agent-app:${route}`) return true;
        const path = (win.workspaceRoute ?? win.url).split(/[?#]/)[0];
        return route === "/workspace/realtime/new"
          ? path?.startsWith("/workspace/realtime/")
          : path === route.split(/[?#]/)[0];
      }),
    [windows],
  );

  const isDesktopAppRunning = useCallback(
    (app: DesktopApp) =>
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
                  : Boolean(app.windowed && isAppWindowOpen(app.route)),
    [
      accountSecurityOpen,
      browserOpen,
      deviceLinkOpen,
      hubOpen,
      isAppWindowOpen,
      photosOpen,
      storageCenterOpen,
      windows,
    ],
  );

  return {
    appOpenChoice,
    setAppOpenChoice,
    accountSecuritySection,
    agentSettingsSection,
    superDeviceOpen,
    setSuperDeviceOpen,
    superDeviceMounted,
    setSuperDeviceMounted,
    pendingAppControl,
    setPendingAppControl,
    openFiles,
    openSpotlight,
    toggleControlCenter,
    toggleNotifications,
    openLiquidGlass,
    openSystemSettingsSection,
    openSystemSettings,
    openStorageSettings,
    openSystemAgentSettings,
    openPhoneMirror,
    openApp,
    chooseAppPresentation,
    refreshApplianceApps,
    nativeApps,
    nativeWindows,
    openNativeApp,
    focusNativeWindow,
    minimizeNativeWindow,
    closeNativeWindow,
    appStoreApp,
    nativeFileManagerApp,
    dockNativeApps,
    openAppStore,
    openFinder,
    libraryApplianceApps,
    dockApplianceApps,
    openApplianceApp,
    confirmAppControl,
    openHubApplianceApp,
    isDesktopAppRunning,
    workbenchRoute,
  };
}
