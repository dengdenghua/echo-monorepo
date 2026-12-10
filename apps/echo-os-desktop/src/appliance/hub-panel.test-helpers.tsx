import type { ReactElement } from "react";
import { renderWithProviders } from "@/test/harness";
import type {
  HubApp,
  HubAppDetailResponse,
  HubCatalogResponse,
} from "./hub";

export function render(ui: ReactElement) {
  return renderWithProviders(ui, { locale: "zh-CN" });
}
export const pendingApp: HubApp = {
  id: "immich",
  name: "Immich",
  nameZh: "智能相册",
  version: "3.1.0",
  summary: "自动整理与浏览家庭照片。",
  category: "photos",
  icon: "photos",
  sourceUrl: "https://example.com/immich",
  featured: true,
  imageStorage: null,
  package: null,
  integrationStatus: "integration-pending",
  integrationNote: "等待安全合同完成。",
  installation: {
    installed: false,
    containerId: null,
    state: "not-installed",
    status: "",
    image: null,
    version: null,
  },
  installable: false,
  installBlockers: ["PACKAGE_NOT_PUBLISHED"],
  updateAvailable: false,
};

export const bundledPendingApp: HubApp = {
  ...pendingApp,
  id: "nextcloud",
  name: "Nextcloud",
  nameZh: "家庭云盘",
  bundle: {
    schema: "echo.hub.bundle-package.v1",
    architectures: ["amd64", "arm64"],
    publicService: "app",
    networks: [],
    volumes: [],
    secrets: [],
    services: [],
    upgradePolicy: {
      applicationVersion: "34.0.3",
      maxMajorStep: 1,
      snapshotVolumes: [],
      serviceOrder: [],
    },
  },
};

export const installableApp: HubApp = {
  ...pendingApp,
  id: "demo-app",
  name: "Demo App",
  nameZh: "演示应用",
  version: "1.0.0",
  summary: "已通过固定镜像与存储边界检查。",
  category: "media",
  icon: "media",
  imageStorage: {
    schema: "echo.hub.image-storage.v1",
    architectures: {
      amd64: { downloadBytes: 256 * 1024 ** 2, blobCount: 8 },
    },
  },
  package: {
    schema: "echo.hub.docker-package.v1",
    image: `registry.example.com/echo/demo@sha256:${"a".repeat(64)}`,
    architectures: ["amd64"],
    ports: [{ container: 8080, host: 18080, protocol: "tcp" }],
    volumes: [],
    environment: {},
    runtime: {
      memoryMiB: 2048,
      pids: 384,
      shmSizeMiB: 128,
      readOnlyRootfs: false,
    },
  },
  integrationStatus: "available",
  integrationNote: "已验证。",
  installable: true,
  installBlockers: [],
};

export const detailApp: HubApp = {
  ...installableApp,
  package: {
    ...installableApp.package!,
    volumes: [
      {
        source: "app-data",
        name: "config",
        target: "/config",
        readOnly: false,
      },
      {
        source: "nas-root",
        name: "media",
        target: "/media",
        readOnly: true,
      },
    ],
  },
};

export const hostLanApp: HubApp = {
  ...installableApp,
  id: "home-assistant",
  name: "Home Assistant",
  nameZh: "智能家庭",
  version: "2026.8.3",
  category: "automation",
  icon: "home",
  package: null,
  bundle: {
    schema: "echo.hub.bundle-package.v1",
    architectures: ["amd64", "arm64"],
    publicService: "app",
    networks: [],
    volumes: [
      {
        name: "config",
        source: "app-data",
        relativePath: null,
        retention: "retain",
        snapshotOnUpdate: true,
      },
    ],
    secrets: [],
    services: [
      {
        id: "app",
        role: "app",
        version: "2026.8.3",
        image: `ghcr.io/home-assistant/home-assistant@sha256:${"a".repeat(64)}`,
        dependsOn: [],
        networks: [],
        networkMode: "host",
        ports: [{ container: 8123, host: 8123, protocol: "tcp" }],
        mounts: [{ volume: "config", target: "/config", readOnly: false }],
        secrets: [],
        secretEnvironment: {},
        environment: { TZ: "system" },
        entrypoint: [],
        command: [],
        healthcheck: null,
        runtime: {
          profile: "unprivileged",
          memoryMiB: 2048,
          pids: 512,
          shmSizeMiB: 64,
          readOnlyRootfs: false,
        },
      },
    ],
    upgradePolicy: {
      applicationVersion: "2026.8.3",
      maxMajorStep: 1,
      snapshotVolumes: ["config"],
      serviceOrder: ["app"],
    },
  },
};

export const installedApp: HubApp = {
  ...installableApp,
  installation: {
    installed: true,
    containerId: "d".repeat(12),
    state: "running",
    status: "Up",
    image: installableApp.package?.image ?? null,
    version: "1.0.0",
  },
  installable: false,
  installBlockers: ["ALREADY_INSTALLED"],
  updateAvailable: false,
};

export const runtimeOfflineApp: HubApp = {
  ...installableApp,
  installable: false,
  installBlockers: ["DOCKER_RUNTIME_UNAVAILABLE"],
};

export const portConflictApp: HubApp = {
  ...installableApp,
  installable: false,
  installBlockers: ["PORT_IN_USE"],
};

export const updatableApp: HubApp = {
  ...installedApp,
  installation: {
    ...installedApp.installation,
    image: `registry.example.com/echo/demo@sha256:${"9".repeat(64)}`,
    version: "0.9.0",
  },
  updateAvailable: true,
};

export function catalog(apps: HubApp[]): HubCatalogResponse {
  return {
    schema: "echo.hub.catalog-response.v1",
    version: "test.1",
    digest: "b".repeat(64),
    publisher: { id: "echo", name: "Echo" },
    architecture: "amd64",
    runtime: { available: true, error: null },
    total: apps.length,
    apps,
  };
}

export function operationList(operations: unknown[] = []) {
  return {
    schema: "echo.hub.operations.v1",
    operations,
    total: operations.length,
  };
}

export function hubOperation({
  operation,
  appId,
  planId,
  status,
  result = null,
  credentialsAvailable = false,
  progress,
}: {
  operation: "install" | "update" | "uninstall";
  appId: string;
  planId: string;
  status: "queued" | "running" | "succeeded";
  result?: unknown;
  credentialsAvailable?: boolean;
  progress?: Record<string, unknown>;
}) {
  return {
    schema: "echo.hub.operation.v1",
    operationId: "1".repeat(32),
    operation,
    appId,
    planId,
    catalogDigest: "b".repeat(64),
    status,
    createdAt: "2026-08-29T00:00:00.000Z",
    updatedAt: "2026-08-29T00:00:00.000Z",
    startedAt: status === "queued" ? null : "2026-08-29T00:00:00.010Z",
    finishedAt: status === "queued" ? null : "2026-08-29T00:00:00.020Z",
    error: null,
    warning: null,
    progress:
      progress ??
      ({
        schema: "echo.hub.progress.v1",
        stage:
          status === "queued"
            ? "queued"
            : status === "running"
              ? "pulling"
              : "completed",
        step:
          status === "queued"
            ? "waiting"
            : status === "running"
              ? "pulling-image"
              : "finished",
        completed: null,
        total: null,
        unit: null,
        item: null,
        items: null,
        sequence: status === "queued" ? 0 : 8,
      } as const),
    credentialsAvailable,
    result,
  };
}

export function resourcePreflight(app: HubApp) {
  const bundleServices = app.bundle?.services ?? [];
  const packageRuntime = app.package?.runtime;
  const ports =
    app.package?.ports ??
    bundleServices.find((service) => service.id === app.bundle?.publicService)
      ?.ports ??
    [];
  const nasVolumes = app.package
    ? app.package.volumes.filter((volume) => volume.source === "nas-root")
        .length
    : (app.bundle?.volumes.filter((volume) => volume.source === "nas-data")
        .length ?? 0);
  return {
    schema: "echo.hub.resource-preflight.v1" as const,
    readyForInstall: app.installable,
    blockingIssues: app.installBlockers,
    checks: [
      { id: "architecture" as const, status: "pass" as const, blocking: true },
      {
        id: "docker-runtime" as const,
        status: "pass" as const,
        blocking: true,
      },
      {
        id: "docker-storage" as const,
        status: "pass" as const,
        blocking: true,
      },
      { id: "ports" as const, status: "pass" as const, blocking: true },
      { id: "providers" as const, status: "pass" as const, blocking: true },
      {
        id: "nas-capacity" as const,
        status: nasVolumes ? ("observed" as const) : ("not-requested" as const),
        blocking: false,
      },
    ],
    runtime: {
      serviceCount: app.package ? 1 : bundleServices.length,
      memoryLimitMiB:
        packageRuntime?.memoryMiB ??
        bundleServices.reduce(
          (total, service) => total + service.runtime.memoryMiB,
          0,
        ),
      pidsLimit:
        packageRuntime?.pids ??
        bundleServices.reduce(
          (total, service) => total + service.runtime.pids,
          0,
        ),
      shmLimitMiB:
        packageRuntime?.shmSizeMiB ??
        bundleServices.reduce(
          (total, service) => total + service.runtime.shmSizeMiB,
          0,
        ),
      healthcheckedServices: bundleServices.filter(
        (service) => service.healthcheck,
      ).length,
    },
    network: {
      mode: app.bundle?.services.some(
        (service) => service.networkMode === "host",
      )
        ? ("host" as const)
        : ("bridge" as const),
      ports: ports.map((port) => ({
        ...port,
        status: app.installBlockers.includes("PORT_IN_USE")
          ? ("conflict" as const)
          : app.installation.installed
            ? ("owned" as const)
            : ("available" as const),
      })),
      requiredProviders: app.bundle?.providers ?? [],
      providersReady: true,
    },
    storage: {
      appDataVolumes: app.package
        ? app.package.volumes.filter((volume) => volume.source === "app-data")
            .length
        : (app.bundle?.volumes.filter((volume) => volume.source === "app-data")
            .length ?? 0),
      nasVolumes,
      nasAccess: nasVolumes
        ? app.package?.volumes.some(
            (volume) => volume.source === "nas-root" && !volume.readOnly,
          )
          ? ("read-write" as const)
          : ("read-only" as const)
        : ("none" as const),
      snapshotVolumes:
        app.bundle?.upgradePolicy.snapshotVolumes.length ??
        app.package?.volumes.filter(
          (volume) => volume.source === "app-data" && !volume.readOnly,
        ).length ??
        0,
      nasCapacity: {
        status: nasVolumes ? ("observed" as const) : ("not-requested" as const),
        totalBytes: nasVolumes ? 2 * 1024 ** 4 : null,
        freeBytes: nasVolumes ? 1.25 * 1024 ** 4 : null,
        usedPercent: nasVolumes ? 37.5 : null,
      },
      imageStorage: {
        status:
          app.package || app.bundle
            ? ("sufficient" as const)
            : ("unavailable" as const),
        downloadBytes: app.package || app.bundle ? 256 * 1024 ** 2 : null,
        blobCount: app.package || app.bundle ? 8 : null,
        requiredFreeBytes: app.package || app.bundle ? 768 * 1024 ** 2 : null,
        reservePolicy: "compressed-times-three-or-plus-512MiB" as const,
        capacity: {
          schema: "echo.hub.docker-storage.v1" as const,
          status: "observed" as const,
          totalBytes: 128 * 1024 ** 3,
          freeBytes: 64 * 1024 ** 3,
          usedPercent: 50,
        },
      },
    },
    notices: [] as Array<
      | "HOST_LAN"
      | "NAS_READ_WRITE"
      | "NAS_READ_ONLY"
      | "MULTI_SERVICE"
      | "ONE_TIME_CREDENTIALS"
    >,
  };
}

export function appDetail(app: HubApp, architecture = "amd64"): HubAppDetailResponse {
  const running = app.installation.state === "running";
  const installed = app.installation.installed;
  return {
    schema: "echo.hub.app-detail.v1",
    catalogDigest: "b".repeat(64),
    architecture,
    runtime: { available: true, error: null },
    appRuntime: {
      schema: "echo.hub.runtime.v1" as const,
      status: installed
        ? running
          ? ("healthy" as const)
          : ("stopped" as const)
        : ("not-installed" as const),
      summary: {
        serviceCount: installed ? 1 : 0,
        runningServices: running ? 1 : 0,
        healthyServices: running ? 1 : 0,
        restartCount: 0,
        cpuPercent: running ? 3.2 : null,
        memoryUsageBytes: running ? 256 * 1024 ** 2 : null,
        memoryLimitBytes: running ? 1024 * 1024 ** 2 : null,
        pids: running ? 18 : null,
      },
      services: installed
        ? [
            {
              id: "app",
              role: "app" as const,
              public: true,
              state: running ? ("running" as const) : ("exited" as const),
              health: "not-configured" as const,
              restartCount: 0,
              oomKilled: false,
              exitCode: 0,
              cpuPercent: running ? 3.2 : null,
              memoryUsageBytes: running ? 256 * 1024 ** 2 : null,
              memoryLimitBytes: running ? 1024 * 1024 ** 2 : null,
              pids: running ? 18 : null,
            },
          ]
        : [],
    },
    diagnostics: {
      schema: "echo.hub.diagnostics.v1" as const,
      status: installed
        ? running
          ? ("ok" as const)
          : ("stopped" as const)
        : ("not-installed" as const),
      incidents: [],
    },
    app,
    resourcePreflight: resourcePreflight(app),
  };
}
