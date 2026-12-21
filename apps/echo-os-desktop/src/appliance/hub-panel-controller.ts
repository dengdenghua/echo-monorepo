import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import {
  applyAgentCapabilityLifecycle,
  authorizeAgentCapability,
  createAgentCapabilityPlan,
  disableAgentCapability,
  fetchAgentHubCatalog,
  type AgentHubAsset,
  type AgentHubCatalog,
} from "@/appliance/agent-assets";
import { requestHighRiskApproval } from "@/appliance/approval";
import {
  claimHubOperationCredentials,
  createHubControlPlan,
  createHubInstallPlan,
  createHubUninstallPlan,
  createHubUpdatePlan,
  fetchHubAppDetail,
  fetchHubCatalog,
  fetchHubOperations,
  queueHubControl,
  queueHubInstall,
  queueHubUninstall,
  queueHubUpdate,
  type HubApp,
  type HubAppDetailResponse,
  type HubCatalogResponse,
  type HubControlOperation,
  type HubOperation,
} from "@/appliance/hub";
import {
  launchDebApp,
  listInstalledDebApps,
  uninstallDebApp,
  type InstalledDebApp,
} from "@/appliance/offline-package";
import { isWorkbenchApplication } from "@/core/apps/app-presentation";
import {
  WORKBENCH_BUILTIN_APPS,
  supportsPresentation,
} from "@/core/workbench/apps";
import { syncWorkbenchAvailability } from "@/core/workbench/availability";
import {
  canOpenWorkbenchAsset,
  workbenchAppForAsset,
} from "./workbench-app-placement";
import {
  CATEGORY_LABELS,
  OPERATION_FAILURE_LABELS,
  OPERATION_LABELS,
  type AgentAssetFilter,
  type AppCatalogFilter,
  type HubPanelProps,
  type PendingAgentOperation,
  type PendingOperation,
  type RevealedCredentials,
} from "./hub-panel-types";

export function useHubPanelController({
  open,
  canManageDevice = true,
  inWindow,
  onClose,
  onAppsChanged,
  onOpenWorkbench,
  onOpenAgentAssets,
}: Pick<
  HubPanelProps,
  | "open"
  | "canManageDevice"
  | "onClose"
  | "onAppsChanged"
  | "onOpenWorkbench"
  | "onOpenAgentAssets"
> & {
  inWindow: boolean;
}) {
  const [view, setView] = useState<"device" | "agent">("device");
  const [catalog, setCatalog] = useState<HubCatalogResponse | null>(null);
  const [installedDebApps, setInstalledDebApps] = useState<InstalledDebApp[]>(
    [],
  );
  const [debActionPkg, setDebActionPkg] = useState<string | null>(null);
  const [agentCatalog, setAgentCatalog] = useState<AgentHubCatalog | null>(
    null,
  );
  const [loading, setLoading] = useState(false);
  const [agentLoading, setAgentLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [agentError, setAgentError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<AppCatalogFilter>("all");
  const [agentKind, setAgentKind] = useState<AgentAssetFilter>("all");
  const [planningAppId, setPlanningAppId] = useState<string | null>(null);
  const [pendingPlan, setPendingPlan] = useState<PendingOperation | null>(null);
  const [pendingAgentPlan, setPendingAgentPlan] =
    useState<PendingAgentOperation | null>(null);
  const [agentActionId, setAgentActionId] = useState<string | null>(null);
  const [operations, setOperations] = useState<HubOperation[]>([]);
  const [revealedCredentials, setRevealedCredentials] =
    useState<RevealedCredentials | null>(null);
  const [detailTarget, setDetailTarget] = useState<HubApp | null>(null);
  const [agentDetailTarget, setAgentDetailTarget] =
    useState<AgentHubAsset | null>(null);
  const [agentConnectionTarget, setAgentConnectionTarget] =
    useState<AgentHubAsset | null>(null);
  const [appDetail, setAppDetail] = useState<HubAppDetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const detailRequest = useRef(0);
  const catalogRef = useRef<HubCatalogResponse | null>(null);
  const onAppsChangedRef = useRef(onAppsChanged);
  const operationStatuses = useRef(new Map<string, HubOperation["status"]>());
  const operationsLoaded = useRef(false);
  const operationsLoading = useRef(false);
  const claimedCredentialOperations = useRef(new Set<string>());
  catalogRef.current = catalog;
  onAppsChangedRef.current = onAppsChanged;

  const closeDetails = () => {
    detailRequest.current += 1;
    setDetailTarget(null);
    setAppDetail(null);
    setDetailError(null);
    setDetailLoading(false);
  };

  const openDetails = (app: HubApp) => {
    const requestId = ++detailRequest.current;
    setDetailTarget(app);
    setAppDetail(null);
    setDetailError(null);
    setDetailLoading(true);
    fetchHubAppDetail(app.id)
      .then((result) => {
        if (detailRequest.current === requestId) setAppDetail(result);
      })
      .catch((reason) => {
        if (detailRequest.current !== requestId) return;
        setDetailError(
          reason instanceof Error ? reason.message : "无法读取应用详情",
        );
      })
      .finally(() => {
        if (detailRequest.current === requestId) setDetailLoading(false);
      });
  };

  const refresh = useCallback(() => {
    setLoading(true);
    setError(null);
    fetchHubCatalog()
      .then(setCatalog)
      .catch((reason) => {
        setCatalog(null);
        setError(
          reason instanceof Error ? reason.message : "ECHO Hub 暂时不可用",
        );
      })
      .finally(() => setLoading(false));
    void listInstalledDebApps().then(setInstalledDebApps);
  }, []);

  const refreshAgentCatalog = () => {
    setAgentLoading(true);
    setAgentError(null);
    fetchAgentHubCatalog()
      .then((result) => {
        setAgentCatalog(result);
        void syncWorkbenchAvailability().catch(() => undefined);
        setAgentError(result.available ? null : result.error);
      })
      .catch((reason) => {
        setAgentCatalog(null);
        setAgentError(
          reason instanceof Error ? reason.message : "Agent 能力目录尚未连接",
        );
      })
      .finally(() => setAgentLoading(false));
  };

  const refreshOperations = useCallback(() => {
    if (!canManageDevice || operationsLoading.current) return;
    operationsLoading.current = true;
    fetchHubOperations(12)
      .then((result) => {
        const nextStatuses = new Map<string, HubOperation["status"]>();
        for (const operation of result.operations) {
          nextStatuses.set(operation.operationId, operation.status);
          if (
            operation.status === "succeeded" &&
            operation.credentialsAvailable &&
            !claimedCredentialOperations.current.has(operation.operationId)
          ) {
            claimedCredentialOperations.current.add(operation.operationId);
            const app = catalogRef.current?.apps.find(
              (candidate) => candidate.id === operation.appId,
            );
            claimHubOperationCredentials(operation.operationId)
              .then((secrets) => {
                setRevealedCredentials({
                  appName: app?.nameZh ?? operation.appId,
                  secrets,
                });
                refreshOperations();
              })
              .catch(() => {
                toast.error("初始凭据未能领取，请确认是否已在其他窗口查看");
              });
          }
          const previous = operationStatuses.current.get(operation.operationId);
          if (
            operationsLoaded.current &&
            previous &&
            ["queued", "running"].includes(previous) &&
            !["queued", "running"].includes(operation.status)
          ) {
            const app = catalogRef.current?.apps.find(
              (candidate) => candidate.id === operation.appId,
            );
            const appName = app?.nameZh ?? operation.appId;
            if (operation.status === "succeeded") {
              const success = {
                install: `${appName} 已安装并启动`,
                update: `${appName} 已安全更新，应用数据保持不变`,
                uninstall: `${appName} 已卸载，应用数据仍保留`,
                start: `${appName} 的全部服务已启动`,
                stop: `${appName} 的全部服务已停止，数据仍保留`,
                restart: `${appName} 已完成整组安全重启`,
              }[operation.operation];
              toast.success(success);
            } else {
              toast.error(
                OPERATION_FAILURE_LABELS[operation.error?.code ?? ""] ??
                  "后台任务没有完成，请刷新确认应用状态",
              );
            }
            refresh();
            onAppsChangedRef.current?.();
          }
        }
        operationStatuses.current = nextStatuses;
        operationsLoaded.current = true;
        setOperations(result.operations);
      })
      .catch(() => {
        // The catalog remains usable if the optional activity view is briefly unavailable.
      })
      .finally(() => {
        operationsLoading.current = false;
      });
  }, [canManageDevice, refresh]);

  useEffect(() => {
    if (open) {
      refresh();
      if (canManageDevice) refreshOperations();
    } else {
      closeDetails();
      setAgentDetailTarget(null);
      setAgentConnectionTarget(null);
    }
  }, [canManageDevice, open, refresh, refreshOperations]);

  useEffect(() => {
    if (!open || !canManageDevice) return;
    const timer = window.setInterval(refreshOperations, 1600);
    return () => window.clearInterval(timer);
  }, [canManageDevice, open, refreshOperations]);

  useEffect(() => {
    if (open && agentCatalog === null && !agentLoading) {
      refreshAgentCatalog();
    }
  }, [agentCatalog, agentLoading, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        pendingPlan ||
        pendingAgentPlan ||
        revealedCredentials ||
        agentConnectionTarget
      )
        return;
      if (agentDetailTarget) setAgentDetailTarget(null);
      else if (detailTarget) closeDetails();
      // 窗口形态下 Esc 不关闭整个应用，与其他桌面窗口一致。
      else if (!inWindow) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    agentDetailTarget,
    agentConnectionTarget,
    detailTarget,
    inWindow,
    onClose,
    open,
    pendingAgentPlan,
    pendingPlan,
    revealedCredentials,
  ]);

  const categories = useMemo(() => {
    const present = new Set(catalog?.apps.map((app) => app.category) ?? []);
    return [
      "all",
      "standalone",
      "workbench",
      "installed",
      "updates",
      ...Object.keys(CATEGORY_LABELS).filter(
        (key) =>
          !["all", "installed", "updates"].includes(key) && present.has(key),
      ),
    ];
  }, [catalog]);

  const deviceCounts = useMemo(
    () => ({
      installed:
        WORKBENCH_BUILTIN_APPS.filter((app) => app.delivery === "core").length +
        (catalog?.apps.filter((app) => app.installation.installed).length ??
          0) +
        installedDebApps.length +
        (agentCatalog?.assets.filter(
          (asset) => isWorkbenchApplication(asset) && asset.installed,
        ).length ?? 0),
      updates:
        (catalog?.apps.filter((app) => app.updateAvailable).length ?? 0) +
        (agentCatalog?.assets.filter(
          (asset) =>
            isWorkbenchApplication(asset) &&
            asset.lifecycleState === "update_available",
        ).length ?? 0),
    }),
    [agentCatalog, catalog, installedDebApps.length],
  );

  const agentCapabilityCounts = useMemo(() => {
    const capabilities = (agentCatalog?.assets ?? []).filter(
      (asset) => !isWorkbenchApplication(asset),
    );
    return {
      installed: capabilities.filter((asset) => asset.installed).length,
      updates: capabilities.filter(
        (asset) => asset.lifecycleState === "update_available",
      ).length,
    };
  }, [agentCatalog]);

  const activeOperationAppIds = useMemo(
    () =>
      new Set(
        operations
          .filter((operation) =>
            ["queued", "running"].includes(operation.status),
          )
          .map((operation) => operation.appId),
      ),
    [operations],
  );

  const coreApps = WORKBENCH_BUILTIN_APPS.filter(
    (app) => app.delivery === "core",
  );
  const visibleCoreApps = coreApps.filter(
    (app) =>
      (["all", "installed"].includes(category) ||
        supportsPresentation(app, category as "standalone" | "workbench")) &&
      `${app.name} ${app.description}`
        .toLocaleLowerCase()
        .includes(search.trim().toLocaleLowerCase()),
  );

  const visibleApps = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return (catalog?.apps ?? []).filter((app) => {
      if (category === "workbench") return false;
      if (category === "installed" && !app.installation.installed) return false;
      if (category === "updates" && !app.updateAvailable) return false;
      if (
        !["all", "standalone", "installed", "updates"].includes(category) &&
        app.category !== category
      )
        return false;
      if (!needle) return true;
      return `${app.nameZh} ${app.name} ${app.summary}`
        .toLocaleLowerCase()
        .includes(needle);
    });
  }, [catalog, category, search]);

  const visibleWorkbenchApps = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return (agentCatalog?.assets ?? []).filter((asset) => {
      if (!isWorkbenchApplication(asset)) return false;
      const registeredApp = workbenchAppForAsset(asset);
      if (
        (category === "standalone" || category === "workbench") &&
        (!registeredApp ||
          !supportsPresentation(
            registeredApp,
            category as "standalone" | "workbench",
          ))
      )
        return false;
      if (category === "installed" && !asset.installed) return false;
      if (category === "updates" && asset.lifecycleState !== "update_available")
        return false;
      if (
        !["all", "standalone", "workbench", "installed", "updates"].includes(
          category,
        )
      )
        return false;
      if (!needle) return true;
      return `${asset.name} ${asset.description} ${asset.source}`
        .toLocaleLowerCase()
        .includes(needle);
    });
  }, [agentCatalog, category, search]);

  const visibleAgentAssets = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    return (agentCatalog?.assets ?? []).filter((asset) => {
      if (isWorkbenchApplication(asset)) return false;
      if (agentKind === "installed" && !asset.installed) return false;
      if (
        agentKind === "updates" &&
        asset.lifecycleState !== "update_available"
      )
        return false;
      if (
        !["all", "installed", "updates"].includes(agentKind) &&
        asset.kind !== agentKind
      )
        return false;
      if (!needle) return true;
      return `${asset.name} ${asset.description} ${asset.source}`
        .toLocaleLowerCase()
        .includes(needle);
    });
  }, [agentCatalog, agentKind, search]);

  const refreshActiveView = () => {
    if (view === "agent") refreshAgentCatalog();
    else {
      refresh();
      refreshAgentCatalog();
    }
  };

  const beginInstall = async (app: HubApp) => {
    if (!canManageDevice) {
      toast.info("设备应用由管理员安装；你仍可浏览目录和连接个人账户");
      return;
    }
    if (!app.installable || planningAppId) return;
    setPlanningAppId(app.id);
    try {
      const plan = await createHubInstallPlan(app.id);
      if (!plan.ready) {
        const reason = plan.blockers[0]?.message || "当前不能安装这个应用";
        toast.error(reason);
        refresh();
        return;
      }
      setPendingPlan({ operation: "install", app, plan });
    } catch (reason) {
      toast.error(
        reason instanceof Error ? reason.message : "无法检查安装计划",
      );
    } finally {
      setPlanningAppId(null);
    }
  };

  const beginUninstall = async (app: HubApp) => {
    if (!canManageDevice) {
      toast.info("设备应用只能由管理员卸载");
      return;
    }
    if (!app.installation.installed || planningAppId) return;
    setPlanningAppId(app.id);
    try {
      const plan = await createHubUninstallPlan(app.id);
      if (!plan.ready) {
        const reason = plan.blockers[0]?.message || "当前不能卸载这个应用";
        toast.error(reason);
        refresh();
        return;
      }
      setPendingPlan({ operation: "uninstall", app, plan });
    } catch (reason) {
      toast.error(
        reason instanceof Error ? reason.message : "无法检查卸载计划",
      );
    } finally {
      setPlanningAppId(null);
    }
  };

  const beginUpdate = async (app: HubApp) => {
    if (!canManageDevice) {
      toast.info("设备应用只能由管理员更新");
      return;
    }
    if (!app.installation.installed || !app.updateAvailable || planningAppId)
      return;
    setPlanningAppId(app.id);
    try {
      const plan = await createHubUpdatePlan(app.id);
      if (!plan.ready) {
        const reason = plan.blockers[0]?.message || "当前不能更新这个应用";
        toast.error(reason);
        refresh();
        return;
      }
      setPendingPlan({ operation: "update", app, plan });
    } catch (reason) {
      toast.error(
        reason instanceof Error ? reason.message : "无法检查更新计划",
      );
    } finally {
      setPlanningAppId(null);
    }
  };

  const beginControl = async (operation: HubControlOperation, app: HubApp) => {
    if (!canManageDevice) {
      toast.info("应用运行状态只能由设备管理员修改");
      return;
    }
    if (!app.installation.installed || planningAppId) return;
    setPlanningAppId(app.id);
    try {
      const plan = await createHubControlPlan(operation, app.id);
      if (!plan.ready) {
        const reason =
          plan.blockers[0]?.message ||
          `当前不能${OPERATION_LABELS[operation]}这个应用`;
        toast.error(reason);
        refresh();
        return;
      }
      closeDetails();
      setPendingPlan({ operation, app, plan });
    } catch (reason) {
      toast.error(
        reason instanceof Error ? reason.message : "无法检查应用运行计划",
      );
    } finally {
      setPlanningAppId(null);
    }
  };

  const confirmOperation = async (password: string) => {
    if (!pendingPlan) return;
    const { operation, app, plan } = pendingPlan;
    const action = `hub.app.${operation}` as const;
    const approval = await requestHighRiskApproval(
      action,
      plan.planId,
      password,
    );
    if (operation === "install") {
      const result = await queueHubInstall(
        app.id,
        plan.planId,
        approval.approvalToken,
      );
      operationStatuses.current.set(result.operationId, result.status);
      setOperations((current) => [
        result,
        ...current.filter((item) => item.operationId !== result.operationId),
      ]);
    } else if (operation === "update") {
      const result = await queueHubUpdate(
        app.id,
        plan.planId,
        approval.approvalToken,
      );
      operationStatuses.current.set(result.operationId, result.status);
      setOperations((current) => [
        result,
        ...current.filter((item) => item.operationId !== result.operationId),
      ]);
    } else if (operation === "uninstall") {
      const result = await queueHubUninstall(
        app.id,
        plan.planId,
        approval.approvalToken,
      );
      operationStatuses.current.set(result.operationId, result.status);
      setOperations((current) => [
        result,
        ...current.filter((item) => item.operationId !== result.operationId),
      ]);
    } else {
      const result = await queueHubControl(
        operation,
        app.id,
        plan.planId,
        approval.approvalToken,
      );
      operationStatuses.current.set(result.operationId, result.status);
      setOperations((current) => [
        result,
        ...current.filter((item) => item.operationId !== result.operationId),
      ]);
    }
    setPendingPlan(null);
    toast.message(
      `${app.nameZh} 已加入${OPERATION_LABELS[operation]}任务，可关闭商城继续后台执行`,
    );
    refreshOperations();
  };

  const beginAgentLifecycle = async (
    operation: PendingAgentOperation["operation"],
    asset: AgentHubAsset,
  ) => {
    if (!canManageDevice) {
      toast.info("Agent 能力由管理员安装；个人账户连接仍按当前用户隔离");
      return;
    }
    if (agentActionId) return;
    setAgentActionId(asset.id);
    try {
      const plan = await createAgentCapabilityPlan(operation, asset.installId);
      if (!plan.ready) {
        toast.error(
          operation === "rollback"
            ? "当前没有可用的回滚代际"
            : operation === "uninstall"
              ? "当前能力不能卸载"
              : "当前能力不能安装或更新",
        );
        refreshAgentCatalog();
        return;
      }
      setAgentDetailTarget(null);
      setPendingAgentPlan({ operation, asset, plan });
    } catch (reason) {
      toast.error(
        reason instanceof Error
          ? reason.message
          : "无法检查 Agent 能力操作计划",
      );
    } finally {
      setAgentActionId(null);
    }
  };

  const authorizeAgent = async (asset: AgentHubAsset) => {
    if (!canManageDevice) {
      toast.info("Agent 能力权限只能由设备管理员确认");
      return;
    }
    if (agentActionId) return;
    setAgentActionId(asset.id);
    try {
      const plan = await createAgentCapabilityPlan(
        "authorize",
        asset.installId,
      );
      if (!plan.ready) throw new Error("当前能力不能启用");
      setAgentDetailTarget(null);
      setPendingAgentPlan({ operation: "authorize", asset, plan });
    } catch (reason) {
      toast.error(
        reason instanceof Error ? reason.message : "权限确认没有完成",
      );
    } finally {
      setAgentActionId(null);
    }
  };

  const disableAgent = async (asset: AgentHubAsset) => {
    if (agentActionId) return;
    setAgentActionId(asset.id);
    try {
      await disableAgentCapability(asset.installId);
      setAgentDetailTarget(null);
      toast.success(`${asset.name} 已对当前用户停用`);
      refreshAgentCatalog();
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : "停用没有完成");
    } finally {
      setAgentActionId(null);
    }
  };

  const confirmAgentOperation = async (password: string) => {
    if (!pendingAgentPlan) return;
    const { operation, asset, plan } = pendingAgentPlan;
    const action = `agent.capability.${operation}` as const;
    const approval = await requestHighRiskApproval(
      action,
      plan.planId,
      password,
    );
    if (operation === "authorize") {
      await authorizeAgentCapability(
        asset.installId,
        plan.planId,
        plan.permissions,
        approval.approvalToken,
      );
    } else {
      await applyAgentCapabilityLifecycle(
        operation,
        asset.installId,
        plan.planId,
        approval.approvalToken,
      );
    }
    setPendingAgentPlan(null);
    toast.success(
      operation === "uninstall"
        ? `${asset.name} 已从设备卸载`
        : operation === "rollback"
          ? `${asset.name} 已恢复上一代`
          : operation === "authorize"
            ? `${asset.name} 已为当前用户启用`
            : `${asset.name} 已安装，确认权限后即可启用`,
    );
    refreshAgentCatalog();
  };

  const handleWorkbenchAppAction = (asset: AgentHubAsset) => {
    if (
      asset.installed &&
      (asset.lifecycleState === "broken" ||
        asset.compatibility === "incompatible")
    ) {
      setAgentDetailTarget(asset);
      return;
    }
    if (!asset.installed || asset.lifecycleState === "update_available") {
      void beginAgentLifecycle("install", asset);
      return;
    }
    if (asset.permissionReviewRequired || !asset.enabled) {
      void authorizeAgent(asset);
      return;
    }
    const app = workbenchAppForAsset(asset);
    if (app && canOpenWorkbenchAsset(asset) && onOpenWorkbench) {
      onOpenWorkbench(app.workspaceRoute);
    } else if (!canOpenWorkbenchAsset(asset)) {
      setAgentDetailTarget(asset);
    } else if (onOpenAgentAssets) onOpenAgentAssets(asset);
    else setAgentDetailTarget(asset);
  };

  const visibleDebApps = useMemo(() => {
    if (!["all", "installed", "standalone"].includes(category)) return [];
    const needle = search.trim().toLocaleLowerCase();
    return installedDebApps.filter((app) => {
      if (!needle) return true;
      const displayName = app.desktopEntries[0]?.name || "";
      return `${displayName} ${app.package} ${app.summary}`
        .toLocaleLowerCase()
        .includes(needle);
    });
  }, [category, installedDebApps, search]);

  const handleLaunchDebApp = async (pkg: string) => {
    setDebActionPkg(pkg);
    try {
      await launchDebApp(pkg);
      toast.success(`已启动容器应用「${pkg}」`);
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : `启动 ${pkg} 失败`);
    } finally {
      setDebActionPkg(null);
    }
  };

  const handleUninstallDebApp = async (pkg: string) => {
    setDebActionPkg(pkg);
    try {
      await uninstallDebApp(pkg);
      toast.success(`已卸载 Debian 容器应用「${pkg}」`);
      refresh();
      onAppsChangedRef.current?.();
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : `卸载 ${pkg} 失败`);
    } finally {
      setDebActionPkg(null);
    }
  };

  return {
    view,
    setView,
    catalog,
    agentCatalog,
    loading,
    agentLoading,
    error,
    agentError,
    search,
    setSearch,
    category,
    setCategory,
    agentKind,
    setAgentKind,
    planningAppId,
    pendingPlan,
    setPendingPlan,
    pendingAgentPlan,
    setPendingAgentPlan,
    agentActionId,
    operations,
    revealedCredentials,
    setRevealedCredentials,
    detailTarget,
    agentDetailTarget,
    setAgentDetailTarget,
    agentConnectionTarget,
    setAgentConnectionTarget,
    appDetail,
    detailLoading,
    detailError,
    categories,
    deviceCounts,
    agentCapabilityCounts,
    activeOperationAppIds,
    coreApps,
    visibleCoreApps,
    visibleApps,
    visibleWorkbenchApps,
    visibleDebApps,
    debActionPkg,
    visibleAgentAssets,
    handleLaunchDebApp,
    handleUninstallDebApp,
    closeDetails,
    openDetails,
    refresh,
    refreshAgentCatalog,
    refreshActiveView,
    beginInstall,
    beginUninstall,
    beginUpdate,
    beginControl,
    confirmOperation,
    beginAgentLifecycle,
    authorizeAgent,
    disableAgent,
    confirmAgentOperation,
    handleWorkbenchAppAction,
  };
}
