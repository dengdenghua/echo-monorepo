import {
  workbenchRoutePath,
} from "@/core/workbench/apps";
import {
  availableDesktopWorkbenchApps,
} from "@/core/workbench/desktop-apps";
import {
  useModuleAvailabilitySnapshot,
} from "@/core/modules/enabled-modules";
import {
  useWorkbenchAvailabilitySync,
} from "@/core/workbench/availability";
import {
  readPersistedDesktopMode,
  type DesktopMode,
  type OpenRoomType,
} from "@/appliance/intent-desktop-surface";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  useNavigate,
  useSearchParams,
} from "react-router-dom";
import {
  AppWindowIcon,
  DatabaseIcon,
} from "lucide-react";
import {
  toast,
} from "sonner";
import {
  pendingApprovalCount,
  type ApprovalConsent,
} from "@/appliance/task-approval-consent";
import {
  fetchServiceHealth,
  type ServiceHealthStatus,
} from "@/appliance/diagnostics";
import {
  useDeviceDirectory,
} from "@/appliance/device-directory";
import {
  dismissCrossScreenHandoff,
  pushCrossScreenHandoff,
  useCrossScreenHandoffs,
} from "@/core/ambient";
import {
  currentActorId,
} from "@/core/auth/api";
import {
  loadMCPConfig,
} from "@/core/mcp/api";
import {
  useAuth,
} from "@/providers/AuthProvider";
import type {
  NativeNotification,
} from "@/types/electron";
import {
  useDesktopAppearance,
} from "@/appliance/use-desktop-appearance";
import {
  useLiquidGlassPointer,
} from "@/appliance/use-liquid-glass-pointer";
import {
  useSystemControls,
} from "@/appliance/use-system-controls";
import {
  useDesktopOverlays,
} from "@/appliance/use-desktop-overlays";
import {
  hasDeviceOperatorAccess,
  type ApplianceAuthStatus,
} from "@/appliance/auth";
import {
  useAgentDesktopHealth,
} from "@/appliance/agent-health";
import type {
  AccountSecuritySection,
} from "@/appliance/account-security-panel";
import type {
  OsAgentSettingsSection,
} from "@/components/workspace/settings/system-agent-settings-content";
import {
  listTrash,
  type TrashEntry,
} from "@/appliance/files";
import {
  useAgents,
} from "@/core/agents/hooks";
import {
  useEchoTaskProjection,
  type EchoTaskProjection,
} from "@/appliance/task-space";
import {
  type DesktopApp,
  DESKTOP_APPS,
  OPERATOR_ONLY_APP_ROUTES,
  countActiveMcpServers,
} from "@/app/desktop/desktop-catalog";

export function useDesktopCore() {
  const navigate = useNavigate();

  const [desktopSearchParams] = useSearchParams();

  const isTvPreview = desktopSearchParams.get("tv_preview") === "1";

  const {
    authStatus,
    authError,
    user,
    isAuthenticated,
    isLoading: authLoading,
    isBackendStarting,
    retryAuth,
    logout: logoutSession,
  } = useAuth();

  const {
    spotlightOpen,
    launchpadOpen,
    controlCenterOpen,
    notificationsOpen,
    liquidGlassOpen,
    aboutOpen,
    setOverlay,
    toggleOverlay,
    closeTransient,
  } = useDesktopOverlays();

  const [nativeNotifications, setNativeNotifications] = useState<
    NativeNotification[]
  >([]);

  const [notificationServiceAvailable, setNotificationServiceAvailable] =
    useState(false);

  const [accountSecuritySection, setAccountSecuritySection] =
    useState<AccountSecuritySection>("account");

  const [agentSettingsSection, setAgentSettingsSection] =
    useState<OsAgentSettingsSection>("models");

  const [desktopDrawerOpen, setDesktopDrawerOpen] = useState(false);

  const isElectronShell =
    typeof window !== "undefined" && !!window.echo?.isElectron;

  const [applianceAuthed, setApplianceAuthed] = useState<boolean | null>(null);

  const [applianceAuthRequired, setApplianceAuthRequired] = useState<
    boolean | null
  >(null);

  const [applianceRole, setApplianceRole] =
    useState<ApplianceAuthStatus["role"]>(null);

  const [applianceAuthError, setApplianceAuthError] = useState<Error | null>(
    null,
  );

  const [applianceAuthProbe, setApplianceAuthProbe] = useState(0);

  const isDeviceOperator = hasDeviceOperatorAccess(
    applianceAuthRequired,
    applianceAuthed,
    applianceRole,
  );

  useWorkbenchAvailabilitySync(applianceAuthed === true);

  const workbenchAvailability = useModuleAvailabilitySnapshot();

  const visibleDesktopApps = useMemo(
    () =>
      [
        ...DESKTOP_APPS,
        ...availableDesktopWorkbenchApps(workbenchAvailability).map(
          (app): DesktopApp => ({
            name: app.name,
            subtitle: app.description,
            route: app.workspaceRoute,
            icon: app.icon === "database" ? DatabaseIcon : AppWindowIcon,
            color: "linear-gradient(145deg, #555d68, #1e232b)",
            windowed: true,
            dock: app.dock,
          }),
        ),
      ].filter(
        (app) =>
          isDeviceOperator ||
          !OPERATOR_ONLY_APP_ROUTES.has(workbenchRoutePath(app.route)),
      ),
    [isDeviceOperator, workbenchAvailability],
  );

  const agentDesktopHealth = useAgentDesktopHealth(applianceAuthed === true);

  const {
    projection: taskProjection,
    loading: taskProjectionLoading,
    error: taskProjectionError,
    refresh: refreshTaskProjection,
    takeover: takeoverTaskProjection,
    resumeExecution: resumeTaskProjection,
    decideApproval: decideTaskApproval,
    rerun: rerunTaskProjection,
  } = useEchoTaskProjection(applianceAuthed === true);

  const { agents: agentRoster } = useAgents({
    enabled: applianceAuthed === true,
  });

  const desktopAgents = useMemo(
    () =>
      agentRoster.map((agent) => ({
        id: agent.name,
        name: agent.display_name || agent.name,
        icon: agent.icon,
        description: agent.description,
      })),
    [agentRoster],
  );

  const [taskSpaceFocus, setTaskSpaceFocus] = useState<{
    taskId: string;
  } | null>(null);

  const actor = currentActorId();

  const [desktopMode, setDesktopMode] = useState<DesktopMode>(
    () => readPersistedDesktopMode() ?? "pure",
  );

  const desktopModeActorRef = useRef(actor);

  useEffect(() => {
    if (desktopModeActorRef.current === actor) return;
    desktopModeActorRef.current = actor;
    setDesktopMode(readPersistedDesktopMode() ?? "pure");
  }, [actor]);

  useEffect(() => {
    if (!taskProjection || readPersistedDesktopMode() !== null) return;
    if (
      (taskProjection.counts.active ?? 0) > 0 ||
      pendingApprovalCount(taskProjection) > 0
    ) {
      setDesktopMode("workspace");
    }
  }, [taskProjection]);

  const [trashEntries, setTrashEntries] = useState<TrashEntry[]>([]);

  const { status: deviceDirectoryStatus } = useDeviceDirectory(
    applianceAuthed === true && isDeviceOperator,
  );

  const linkedDevices = useMemo(
    () => deviceDirectoryStatus?.devices ?? [],
    [deviceDirectoryStatus],
  );

  const onlineAndroidDeviceCount = useMemo(
    () =>
      linkedDevices.filter(
        (device) => device.online && device.platform === "android",
      ).length,
    [linkedDevices],
  );

  const [serviceHealth, setServiceHealth] =
    useState<ServiceHealthStatus | null>(null);

  useEffect(() => {
    if (applianceAuthed !== true || !isDeviceOperator) {
      setServiceHealth(null);
      return;
    }
    let alive = true;
    const probeServices = () => {
      fetchServiceHealth()
        .then((status) => {
          if (alive) setServiceHealth(status);
        })
        .catch(() => {
          if (alive) setServiceHealth(null);
        });
    };
    probeServices();
    const timer = window.setInterval(probeServices, 45_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [applianceAuthed, isDeviceOperator]);

  const [trustedMcpCount, setTrustedMcpCount] = useState(0);

  useEffect(() => {
    if (applianceAuthed !== true) {
      setTrustedMcpCount(0);
      return;
    }
    let alive = true;
    loadMCPConfig()
      .then((config) => {
        if (alive) setTrustedMcpCount(countActiveMcpServers(config));
      })
      .catch(() => {
        if (alive) setTrustedMcpCount(0);
      });
    return () => {
      alive = false;
    };
  }, [applianceAuthed]);

  const incomingTvHandoffs = useCrossScreenHandoffs("tv-to-desktop", actor);

  const [memorySentinelOpen, setMemorySentinelOpen] = useState(false);

  const intentInsertTextRef = useRef<((snippet: string) => void) | null>(null);

  const handleHandoffTaskToTV = useCallback(
    (task: EchoTaskProjection) => {
      if (!task.threadId) return;
      pushCrossScreenHandoff(
        {
          direction: "desktop-to-tv",
          threadId: task.threadId,
          title: task.title,
          summary: task.summary,
        },
        actor,
      );
      toast.success("已投送到客厅大屏，切到娱乐模式即可继续");
    },
    [actor],
  );

  const handleDismissTvHandoff = useCallback(
    (handoffId: string) => {
      dismissCrossScreenHandoff(handoffId, actor);
    },
    [actor],
  );

  const [desktopApprovalConsent, setDesktopApprovalConsent] =
    useState<ApprovalConsent | null>(null);

  const [desktopApprovalBusy, setDesktopApprovalBusy] = useState(false);

  const desktopApprovalBusyRef = useRef(false);

  const desktopMountedRef = useRef(true);

  useEffect(() => {
    desktopMountedRef.current = true;
    return () => {
      desktopMountedRef.current = false;
    };
  }, []);

  const refreshTrashEntries = useCallback(() => {
    listTrash()
      .then((res) => setTrashEntries(res?.entries || []))
      .catch(() => setTrashEntries([]));
  }, []);

  useEffect(() => {
    // The lock screen has no session yet; polling would only collect 401s.
    if (applianceAuthed !== true) return;
    refreshTrashEntries();
    const timer = window.setInterval(refreshTrashEntries, 20_000);
    return () => window.clearInterval(timer);
  }, [applianceAuthed, refreshTrashEntries]);

  const [desktopActiveRoom, setDesktopActiveRoom] =
    useState<OpenRoomType>("all");

  const {
    theme: desktopTheme,
    setTheme: handleSelectDesktopTheme,
    toggleTheme: handleToggleDesktopTheme,
    liquidGlassStyle,
    liquidGlassIntensity,
    liquidGlassTuning,
    setLiquidGlassStyle,
    setLiquidGlassIntensity,
    patchLiquidGlassTuning,
    wallpaper,
    setWallpaper,
    cycleWallpaper: cycleWallpaperAppearance,
    resetLiquidGlass,
    liquidGlassVariables,
    liquidGlassUsesNativeDefaults,
  } = useDesktopAppearance();

  const liquidGlassPointer = useLiquidGlassPointer();

  const [missionControlOpen, setMissionControlOpen] = useState(false);

  const {
    systemControls,
    availableSystemActions,
    pendingSystemAction,
    systemActionBusy,
    systemActionError,
    applySystemControl,
    lockScreen,
    requestSystemAction,
    cancelSystemAction,
    confirmSystemAction,
    webSession,
  } = useSystemControls({
    webLogout: async () => {
      await logoutSession();
      setApplianceRole(null);
      setApplianceAuthed(false);
      toast.success("已退出登录");
    },
    closeTransientPanels: () => {
      closeTransient();
    },
  });

  const refreshNativeNotifications = useCallback(async () => {
    const notifications = window.echo?.notifications;
    if (!notifications) {
      setNotificationServiceAvailable(false);
      setNativeNotifications([]);
      return;
    }
    try {
      const result = await notifications.list();
      setNotificationServiceAvailable(result.ok);
      if (result.ok) setNativeNotifications(result.notifications);
    } catch (error) {
      setNotificationServiceAvailable(false);
      console.warn("[echo] native notification refresh failed", error);
    }
  }, []);

  useEffect(() => {
    if (!window.echo?.notifications) return;
    void refreshNativeNotifications();
    const tick = () => {
      // 页面不可见时暂停轮询，回到前台立即补一次，避免后台空转
      if (document.hidden) return;
      void refreshNativeNotifications();
    };
    const timer = window.setInterval(tick, notificationsOpen ? 1_500 : 5_000);
    return () => window.clearInterval(timer);
  }, [notificationsOpen, refreshNativeNotifications]);

  const dismissNativeNotification = async (notificationId: number) => {
    const notifications = window.echo?.notifications;
    if (!notifications) return;
    const result = await notifications.close(notificationId).catch(() => ({
      ok: false,
      error: "系统通知服务不可用",
    }));
    if (!result.ok) {
      toast.error(result.error || "通知清除失败");
      return;
    }
    setNativeNotifications((current) =>
      current.filter((notification) => notification.id !== notificationId),
    );
  };

  const clearNativeNotifications = async () => {
    const notifications = window.echo?.notifications;
    if (!notifications) return;
    const result = await notifications.clear().catch(() => ({
      ok: false,
      error: "系统通知服务不可用",
    }));
    if (!result.ok) {
      toast.error(result.error || "通知清除失败");
      return;
    }
    setNativeNotifications([]);
  };

  const retryDesktopAuth = () => {
    setApplianceAuthError(null);
    setApplianceAuthed(null);
    void retryAuth().finally(() => {
      setApplianceAuthProbe((current) => current + 1);
    });
  };

  return {
    aboutOpen,
    accountSecuritySection,
    actor,
    agentDesktopHealth,
    agentSettingsSection,
    applianceAuthError,
    applianceAuthProbe,
    applianceAuthRequired,
    applianceAuthed,
    applySystemControl,
    authError,
    authLoading,
    authStatus,
    availableSystemActions,
    cancelSystemAction,
    clearNativeNotifications,
    closeTransient,
    confirmSystemAction,
    controlCenterOpen,
    cycleWallpaperAppearance,
    decideTaskApproval,
    desktopActiveRoom,
    desktopAgents,
    desktopApprovalBusy,
    desktopApprovalBusyRef,
    desktopApprovalConsent,
    desktopDrawerOpen,
    desktopMode,
    desktopMountedRef,
    desktopTheme,
    dismissNativeNotification,
    handleDismissTvHandoff,
    handleHandoffTaskToTV,
    handleSelectDesktopTheme,
    handleToggleDesktopTheme,
    incomingTvHandoffs,
    intentInsertTextRef,
    isAuthenticated,
    isBackendStarting,
    isDeviceOperator,
    isElectronShell,
    isTvPreview,
    launchpadOpen,
    linkedDevices,
    liquidGlassIntensity,
    liquidGlassOpen,
    liquidGlassPointer,
    liquidGlassStyle,
    liquidGlassTuning,
    liquidGlassUsesNativeDefaults,
    liquidGlassVariables,
    lockScreen,
    memorySentinelOpen,
    missionControlOpen,
    nativeNotifications,
    navigate,
    notificationServiceAvailable,
    notificationsOpen,
    onlineAndroidDeviceCount,
    patchLiquidGlassTuning,
    pendingSystemAction,
    refreshTaskProjection,
    requestSystemAction,
    rerunTaskProjection,
    resetLiquidGlass,
    resumeTaskProjection,
    retryAuth,
    retryDesktopAuth,
    serviceHealth,
    setAccountSecuritySection,
    setAgentSettingsSection,
    setApplianceAuthError,
    setApplianceAuthRequired,
    setApplianceAuthed,
    setApplianceRole,
    setDesktopActiveRoom,
    setDesktopApprovalBusy,
    setDesktopApprovalConsent,
    setDesktopDrawerOpen,
    setDesktopMode,
    setLiquidGlassIntensity,
    setLiquidGlassStyle,
    setMemorySentinelOpen,
    setMissionControlOpen,
    setOverlay,
    setTaskSpaceFocus,
    setWallpaper,
    spotlightOpen,
    systemActionBusy,
    systemActionError,
    systemControls,
    takeoverTaskProjection,
    taskProjection,
    taskProjectionError,
    taskProjectionLoading,
    taskSpaceFocus,
    toggleOverlay,
    trashEntries,
    trustedMcpCount,
    user,
    visibleDesktopApps,
    wallpaper,
    webSession,
    workbenchAvailability,
  };
}

export type DesktopCoreState = ReturnType<typeof useDesktopCore>;
