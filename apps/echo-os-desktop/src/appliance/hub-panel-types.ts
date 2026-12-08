import type {
  AgentCapabilityPlan,
  AgentHubAsset,
} from "@/appliance/agent-assets";
import type {
  HubApp,
  HubAppRuntime,
  HubControlOperation,
  HubControlPlan,
  HubDiagnostics,
  HubInstallBlocker,
  HubInstallPlan,
  HubOperation,
  HubResourcePreflight,
  HubUninstallPlan,
  HubUpdatePlan,
} from "@/appliance/hub";

export type HubPanelProps = {
  open: boolean;
  canManageDevice?: boolean;
  onClose: () => void;
  onAppsChanged?: () => void;
  onOpenDeviceApp?: (app: HubApp) => void;
  onOpenSystemApp?: (route: string) => void;
  onOpenWorkbench?: (route: string) => void;
  onOpenAgentAssets?: (asset: AgentHubAsset) => void;
};

export const CATEGORY_LABELS: Record<string, string> = {
  all: "全部",
  installed: "已安装",
  updates: "可更新",
  photos: "照片",
  media: "影音",
  sync: "同步",
  automation: "自动化",
  downloads: "下载",
  productivity: "效率",
  documents: "文档",
  ai: "AI",
  backup: "备份",
  system: "系统",
};

export type AgentAssetFilter =
  | "all"
  | "installed"
  | "updates"
  | "plugin"
  | "connector"
  | "skill";

export const AGENT_ASSET_FILTERS: AgentAssetFilter[] = [
  "all",
  "installed",
  "updates",
  "plugin",
  "connector",
  "skill",
];

export type AppCatalogFilter =
  | "all"
  | "standalone"
  | "workbench"
  | "installed"
  | "updates"
  | string;

export const AGENT_ASSET_LABELS: Record<AgentHubAsset["kind"], string> = {
  workbench: "工作台",
  plugin: "插件",
  connector: "连接器",
  skill: "技能",
};

export const AGENT_PERMISSION_LABELS: Record<string, string> = {
  "account.credentials": "使用账户凭据",
  "content.read": "读取内容",
  "content.write": "修改内容",
  "interaction.user": "发起交互操作",
  "network.remote": "访问远程服务",
  "process.local": "运行本地进程",
};

export const AGENT_AUTH_LABELS: Record<string, string> = {
  "connected-account": "已连接账户",
  mcp: "MCP 服务认证",
  oauth: "OAuth 授权",
  "oneid-token": "OneID 凭据",
  "server-side": "服务端代管认证",
  token: "访问令牌",
};

export const BLOCKER_LABELS: Record<HubInstallBlocker, string> = {
  PACKAGE_NOT_PUBLISHED: "安全安装包正在接入",
  ARCHITECTURE_UNSUPPORTED: "当前设备暂不兼容",
  DOCKER_RUNTIME_UNAVAILABLE: "应用服务暂时离线",
  DOCKER_STORAGE_UNAVAILABLE: "暂时无法核对应用数据盘",
  DOCKER_STORAGE_INSUFFICIENT: "应用数据盘空间不足",
  PORT_IN_USE: "所需端口已被占用",
  ALREADY_INSTALLED: "已经安装到设备",
  NOT_INSTALLED: "应用尚未安装",
  INSTALLATION_AMBIGUOUS: "存在多个同名容器，请先检查 Docker",
  INSTALLATION_NOT_MANAGED: "当前容器不属于 ECHO Hub",
  ALREADY_CURRENT: "已经是当前版本",
  ALREADY_RUNNING: "全部服务已经在运行",
  ALREADY_STOPPED: "全部服务已经停止",
  RUNTIME_STATE_UNAVAILABLE: "无法安全确认全部受管服务",
  UPGRADE_PATH_UNSUPPORTED: "需要逐个大版本升级",
  REQUIRED_PROVIDER_UNAVAILABLE: "局域网发现服务尚未就绪",
};

export const INCIDENT_LABELS: Record<
  HubDiagnostics["incidents"][number]["code"],
  string
> = {
  OOM_KILLED: "内存达到上限，服务被系统终止",
  HEALTHCHECK_FAILED: "服务没有通过健康检查",
  RESTART_LOOP: "服务正在反复重启",
  CRASHED: "服务异常退出",
  SERVICE_STOPPED: "部分配套服务没有运行",
  STATE_UNAVAILABLE: "服务处于无法自动恢复的状态",
};

export const OPERATION_FAILURE_LABELS: Record<string, string> = {
  CONTROL_DENIED: "系统拒绝了这次操作，请刷新后重新检查",
  STATE_CHANGED: "设备状态已经变化，请刷新并重新确认计划",
  RUNTIME_UNAVAILABLE: "应用服务暂时离线，恢复后可重新尝试",
  OPERATION_FAILED: "任务没有完成，请先刷新确认应用当前状态",
  RUNTIME_RESTARTED: "Echo 重启时任务尚未结束，请刷新确认后再决定是否重试",
  OPERATION_QUEUE_FULL: "后台任务较多，请稍后重新尝试",
};

export const OPERATION_LABELS: Record<HubOperation["operation"], string> = {
  install: "安装",
  update: "更新",
  uninstall: "卸载",
  start: "启动",
  stop: "停止",
  restart: "安全重启",
};

export function runtimeUnavailableMessage(error: string | null) {
  const detail = String(error || "").toLowerCase();
  if (
    detail.includes("configure echo_docker_host") ||
    detail.includes("docker socket not found")
  ) {
    return "当前预览未连接 ECHO OS 设备应用服务；部署到设备或配置受限容器代理后即可安装。";
  }
  return "应用目录可浏览，但设备安装服务暂时离线。";
}

export function operationProgressLabel(operation: HubOperation) {
  const progress = operation.progress;
  const count =
    progress.completed !== null && progress.total !== null
      ? `${progress.completed}/${progress.total}`
      : null;
  const item =
    progress.item !== null && progress.items !== null && progress.items > 1
      ? ` · 镜像 ${progress.item}/${progress.items}`
      : "";
  if (progress.stage === "queued") return "等待执行";
  if (progress.stage === "validating") return "正在复核安全计划";
  if (progress.stage === "pulling") {
    if (progress.unit === "layers" && count) return `镜像层 ${count}${item}`;
    if (progress.unit === "images" && count)
      return `正在拉取镜像 ${count}${item}`;
    return `正在拉取镜像${item}`;
  }
  if (progress.stage === "preparing") return "正在创建隔离资源";
  if (progress.stage === "snapshotting")
    return count ? `正在保护数据卷 ${count}` : "正在保护数据卷";
  if (progress.stage === "stopping")
    return count ? `正在停止服务 ${count}` : "正在停止服务";
  if (progress.stage === "starting")
    return count ? `正在启动服务 ${count}` : "正在启动服务";
  if (progress.stage === "verifying")
    return count ? `正在检查健康状态 ${count}` : "正在检查健康状态";
  if (progress.stage === "switching") return "正在切换到新版本";
  if (progress.stage === "removing")
    return count ? `正在移除服务 ${count}` : "正在移除服务";
  if (progress.stage === "rolling-back") return "正在恢复原状态";
  if (progress.stage === "completed") return "已完成";
  return (
    OPERATION_FAILURE_LABELS[operation.error?.code ?? ""] ??
    "未完成，请刷新确认"
  );
}

export type PendingOperation =
  | { operation: "install"; app: HubApp; plan: HubInstallPlan }
  | { operation: "update"; app: HubApp; plan: HubUpdatePlan }
  | { operation: "uninstall"; app: HubApp; plan: HubUninstallPlan }
  | {
      operation: HubControlOperation;
      app: HubApp;
      plan: HubControlPlan;
    };

export type PendingAgentOperation = {
  operation: "install" | "authorize" | "uninstall" | "rollback";
  asset: AgentHubAsset;
  plan: AgentCapabilityPlan;
};

export type RevealedCredentials = {
  appName: string;
  secrets: Record<string, string>;
};

export function appStatus(app: HubApp) {
  if (app.installation.installed) {
    if (app.updateAvailable) {
      return { label: "可更新", className: "text-warning bg-warning/10" };
    }
    return app.installation.state === "running"
      ? { label: "运行中", className: "text-core bg-core/10" }
      : { label: "已安装", className: "text-muted-foreground bg-muted" };
  }
  if (app.installable) {
    return { label: "可安装", className: "text-core bg-core/10" };
  }
  if (app.integrationStatus === "integration-pending") {
    return { label: "接入中", className: "text-warning bg-warning/10" };
  }
  return { label: "暂不可用", className: "text-muted-foreground bg-muted" };
}

export function usesHostLan(app: HubApp) {
  return app.bundle?.services.some((service) => service.networkMode === "host");
}

export type AppStorageRow = {
  key: string;
  name: string;
  location: string;
  target: string;
  access: "只读" | "读写";
  snapshotOnUpdate: boolean;
};

export function appArchitectures(app: HubApp): string[] {
  return app.package?.architectures ?? app.bundle?.architectures ?? [];
}

export function architectureLabel(architecture: string) {
  if (architecture === "amd64") return "x86-64";
  if (architecture === "arm64") return "ARM64";
  return architecture;
}

export function formatStorageBytes(bytes: number) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(1024)),
  );
  const value = bytes / 1024 ** index;
  return `${value >= 100 || index === 0 || Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

export function formatMemoryLimit(memoryMiB: number) {
  if (memoryMiB >= 1024) {
    const gib = memoryMiB / 1024;
    return `${Number.isInteger(gib) ? gib.toFixed(0) : gib.toFixed(1)} GB`;
  }
  return `${memoryMiB} MB`;
}

export function runtimeStatus(runtime: HubAppRuntime) {
  const statuses = {
    healthy: {
      label: "运行健康",
      className: "bg-core/10 text-core",
      description: "全部受管服务运行正常",
    },
    degraded: {
      label: "需要处理",
      className: "bg-breach/10 text-breach",
      description: "至少一个受管服务状态异常",
    },
    starting: {
      label: "正在启动",
      className: "bg-warning/10 text-warning",
      description: "服务仍在启动或健康检查中",
    },
    stopped: {
      label: "已停止",
      className: "bg-muted text-muted-foreground",
      description: "全部受管服务当前已停止",
    },
    "not-installed": {
      label: "未安装",
      className: "bg-muted text-muted-foreground",
      description: "应用尚未安装",
    },
    unavailable: {
      label: "暂不可读",
      className: "bg-warning/10 text-warning",
      description: "无法安全确认容器归属或运行状态",
    },
  } as const;
  return statuses[runtime.status];
}

export function runtimeServiceState(service: HubAppRuntime["services"][number]) {
  if (service.health === "unhealthy" || service.oomKilled) return "异常";
  if (service.health === "starting" || service.state === "restarting")
    return "启动中";
  if (service.state === "running") return "运行中";
  if (service.state === "exited") return "已停止";
  return "待确认";
}

export function installResourceSummary(preflight: HubResourcePreflight) {
  const capacity = preflight.storage.nasCapacity;
  const capacityLabel =
    capacity.status === "observed" && capacity.freeBytes !== null
      ? `NAS 可用 ${formatStorageBytes(capacity.freeBytes)}`
      : preflight.storage.nasVolumes
        ? "NAS 容量当前不可读"
        : "不新增 NAS 写入目录";
  const imageStorage = preflight.storage.imageStorage;
  const dockerLabel =
    imageStorage.status === "sufficient" &&
    imageStorage.capacity.freeBytes !== null &&
    imageStorage.requiredFreeBytes !== null
      ? `Docker 可用 ${formatStorageBytes(imageStorage.capacity.freeBytes)}，预留 ${formatStorageBytes(imageStorage.requiredFreeBytes)}`
      : imageStorage.status === "insufficient"
        ? "Docker 数据盘空间不足"
        : "Docker 数据盘余量未核对";
  return `内存上限 ${formatMemoryLimit(preflight.runtime.memoryLimitMiB)} · ${preflight.network.ports.length} 个固定端口已核对 · ${dockerLabel} · ${capacityLabel}`;
}

export function operationDescription(pending: PendingOperation | null) {
  if (!pending) return "";
  if (pending.operation === "start") {
    return "Echo 将按依赖顺序启动全部受管服务，并逐项确认运行与健康状态；失败时会停止本次新启动的服务，保留原状态和全部数据。";
  }
  if (pending.operation === "stop") {
    return "Echo 将按反向依赖顺序停止全部受管服务，不移除容器、配置卷或 NAS 数据；失败时会尝试恢复原来正在运行的服务。";
  }
  if (pending.operation === "restart") {
    return "Echo 将整组停止后按依赖顺序重新启动，并等待健康检查；若中途失败，会尝试恢复操作前的运行集合，全部数据保持不变。";
  }
  if (pending.operation === "uninstall") {
    return "Echo 只移除受管容器，应用配置卷和 NAS 文件都会保留。计划若发生变化，本次操作会自动停止。";
  }
  if (pending.operation === "update") {
    return "Echo 会先验证候选容器，再替换旧版本；应用配置卷、NAS 文件和运行状态都会保留，失败时恢复旧容器。";
  }
  const scope = usesHostLan(pending.app)
    ? "该应用会直接接入局域网以完成 mDNS/SSDP 设备发现；Echo 仍禁止提权、Docker socket、设备与 D-Bus 直通。当前不支持 USB、Bluetooth 或 Zigbee 直连。"
    : "Echo 将按刚刚校验的固定镜像、端口和存储范围安装。计划若发生变化，本次操作会自动停止。";
  const installPlan = pending.plan as HubInstallPlan;
  return `${scope} ${installResourceSummary(installPlan.resourcePreflight)}。下载量来自受信 OCI 清单，解压空间按固定保守规则预留；Docker 拉取仍会执行最终校验。`;
}

export function operationTargetLabel(pending: PendingOperation | null) {
  if (!pending) return undefined;
  const base = `${pending.app.name} · ${pending.plan.changes.length} 项受控变更`;
  if (
    pending.operation === "start" ||
    pending.operation === "stop" ||
    pending.operation === "restart"
  ) {
    return `${base} · ${pending.plan.desired.serviceOrder.length} 个受管服务 · 保留数据`;
  }
  if (pending.operation === "uninstall") return `${base} · 保留数据`;
  if (pending.operation === "update") return `${base} · 保留数据 · 失败回滚`;
  const installPlan = pending.plan as HubInstallPlan;
  return `${base} · ${installResourceSummary(installPlan.resourcePreflight)}${
    usesHostLan(pending.app) ? " · 局域网发现模式" : ""
  }`;
}

export function publicService(app: HubApp) {
  if (!app.bundle) return null;
  return (
    app.bundle.services.find(
      (service) => service.id === app.bundle?.publicService,
    ) ?? null
  );
}

export function appPublicPorts(app: HubApp) {
  if (app.package) return app.package.ports;
  return publicService(app)?.ports ?? [];
}

export function appStorageRows(app: HubApp): AppStorageRow[] {
  if (app.package) {
    return app.package.volumes.map((volume) => ({
      key: volume.name,
      name: volume.name,
      location: volume.source === "nas-root" ? "NAS 全盘" : "应用私有数据",
      target: volume.target,
      access: volume.readOnly ? "只读" : "读写",
      snapshotOnUpdate:
        volume.source === "app-data" && volume.readOnly === false,
    }));
  }
  if (!app.bundle) return [];
  return app.bundle.volumes.map((volume) => {
    const mounts = app.bundle?.services.flatMap((service) =>
      service.mounts
        .filter((mount) => mount.volume === volume.name)
        .map((mount) => ({ ...mount, service: service.id })),
    );
    const target = (mounts ?? [])
      .map((mount) => `${mount.service}:${mount.target}`)
      .join(" · ");
    return {
      key: volume.name,
      name: volume.name,
      location:
        volume.source === "nas-data"
          ? `NAS 数据${volume.relativePath ? `/${volume.relativePath}` : ""}`
          : "应用私有数据",
      target: target || "由应用内部管理",
      access: mounts?.some((mount) => !mount.readOnly) ? "读写" : "只读",
      snapshotOnUpdate: volume.snapshotOnUpdate,
    };
  });
}

export function serviceSummary(app: HubApp) {
  if (!app.bundle) return "1 个独立应用容器";
  const labels = {
    app: "应用",
    database: "数据库",
    cache: "缓存",
    worker: "后台任务",
  } as const;
  const parts = (["app", "database", "cache", "worker"] as const)
    .map((role) => {
      const count = app.bundle?.services.filter(
        (service) => service.role === role,
      ).length;
      return count ? `${count} 个${labels[role]}` : null;
    })
    .filter(Boolean);
  return `${app.bundle.services.length} 个受管服务 · ${parts.join(" · ")}`;
}
