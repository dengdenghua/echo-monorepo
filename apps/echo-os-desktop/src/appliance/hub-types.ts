export type HubInstallBlocker =
  | "PACKAGE_NOT_PUBLISHED"
  | "ARCHITECTURE_UNSUPPORTED"
  | "DOCKER_RUNTIME_UNAVAILABLE"
  | "DOCKER_STORAGE_UNAVAILABLE"
  | "DOCKER_STORAGE_INSUFFICIENT"
  | "PORT_IN_USE"
  | "ALREADY_INSTALLED"
  | "NOT_INSTALLED"
  | "INSTALLATION_AMBIGUOUS"
  | "INSTALLATION_NOT_MANAGED"
  | "ALREADY_CURRENT"
  | "ALREADY_RUNNING"
  | "ALREADY_STOPPED"
  | "RUNTIME_STATE_UNAVAILABLE"
  | "UPGRADE_PATH_UNSUPPORTED"
  | "REQUIRED_PROVIDER_UNAVAILABLE";

export type HubPort = {
  container: number;
  host: number;
  protocol: "tcp" | "udp";
};

export type HubPackage = {
  schema: "echo.hub.docker-package.v1";
  image: string;
  architectures: string[];
  ports: HubPort[];
  volumes: Array<{
    source: "app-data" | "nas-root";
    name: string;
    target: string;
    readOnly: boolean;
  }>;
  environment: Record<string, string>;
  runtime: {
    memoryMiB: number;
    pids: number;
    shmSizeMiB: number;
    readOnlyRootfs: boolean;
  };
};

export type HubBundlePackage = {
  schema: "echo.hub.bundle-package.v1";
  architectures: string[];
  publicService: string;
  providers?: Array<"lan-discovery">;
  networks: Array<{ name: string; internal: boolean }>;
  volumes: Array<{
    name: string;
    source: "app-data" | "nas-data";
    relativePath: string | null;
    retention: "retain";
    snapshotOnUpdate: boolean;
  }>;
  secrets: Array<{
    name: string;
    generation: "random-base64url" | "random-alphanumeric";
    bytes: number;
    revealOnce: boolean;
  }>;
  services: Array<{
    id: string;
    role: "app" | "database" | "cache" | "worker";
    version: string;
    image: string;
    dependsOn: string[];
    networks: string[];
    networkMode?: "bridge" | "host";
    ports: HubPort[];
    mounts: Array<{ volume: string; target: string; readOnly: boolean }>;
    secrets: Array<{ secret: string; target: string }>;
    secretEnvironment: Record<string, string>;
    environment: Record<string, string>;
    entrypoint: string[];
    command: string[];
    healthcheck: {
      command: string[];
      intervalSeconds: number;
      timeoutSeconds: number;
      retries: number;
      startPeriodSeconds: number;
    } | null;
    runtime: {
      profile: "unprivileged" | "data-root-dropper" | "web-root-dropper";
      memoryMiB: number;
      pids: number;
      shmSizeMiB: number;
      readOnlyRootfs: boolean;
    };
  }>;
  upgradePolicy: {
    applicationVersion: string;
    maxMajorStep: 1;
    snapshotVolumes: string[];
    serviceOrder: string[];
  };
};

export type HubApp = {
  id: string;
  name: string;
  nameZh: string;
  version: string;
  summary: string;
  category: string;
  icon: string;
  sourceUrl: string;
  featured: boolean;
  imageStorage: {
    schema: "echo.hub.image-storage.v1";
    architectures: Record<string, { downloadBytes: number; blobCount: number }>;
  } | null;
  package: HubPackage | null;
  bundle?: HubBundlePackage | null;
  integrationStatus: "available" | "integration-pending";
  integrationNote: string;
  installation: {
    installed: boolean;
    containerId: string | null;
    state: string;
    status: string;
    image: string | null;
    version: string | null;
  };
  installable: boolean;
  installBlockers: HubInstallBlocker[];
  updateAvailable: boolean;
};

export type HubCatalogResponse = {
  schema: "echo.hub.catalog-response.v1";
  version: string;
  digest: string;
  publisher: { id: string; name: string };
  architecture: string;
  runtime: { available: boolean; error: string | null };
  total: number;
  apps: HubApp[];
};

export type HubResourcePreflight = {
  schema: "echo.hub.resource-preflight.v1";
  readyForInstall: boolean;
  blockingIssues: HubInstallBlocker[];
  checks: Array<{
    id:
      | "architecture"
      | "docker-runtime"
      | "docker-storage"
      | "ports"
      | "providers"
      | "nas-capacity";
    status:
      | "pass"
      | "fail"
      | "unavailable"
      | "mismatch"
      | "observed"
      | "not-requested";
    blocking: boolean;
  }>;
  runtime: {
    serviceCount: number;
    memoryLimitMiB: number;
    pidsLimit: number;
    shmLimitMiB: number;
    healthcheckedServices: number;
  };
  network: {
    mode: "bridge" | "host";
    ports: Array<HubPort & { status: "available" | "owned" | "conflict" }>;
    requiredProviders: Array<"lan-discovery">;
    providersReady: boolean;
  };
  storage: {
    appDataVolumes: number;
    nasVolumes: number;
    nasAccess: "none" | "read-only" | "read-write";
    snapshotVolumes: number;
    nasCapacity: {
      status: "observed" | "unavailable" | "not-requested";
      totalBytes: number | null;
      freeBytes: number | null;
      usedPercent: number | null;
    };
    imageStorage: {
      status: "sufficient" | "insufficient" | "unavailable" | "mismatch";
      downloadBytes: number | null;
      blobCount: number | null;
      requiredFreeBytes: number | null;
      reservePolicy: "compressed-times-three-or-plus-512MiB";
      capacity: {
        schema: "echo.hub.docker-storage.v1";
        status: "observed" | "unavailable" | "mismatch";
        totalBytes: number | null;
        freeBytes: number | null;
        usedPercent: number | null;
      };
    };
  };
  notices: Array<
    | "HOST_LAN"
    | "NAS_READ_WRITE"
    | "NAS_READ_ONLY"
    | "MULTI_SERVICE"
    | "ONE_TIME_CREDENTIALS"
  >;
};

export type HubAppRuntime = {
  schema: "echo.hub.runtime.v1";
  status:
    | "healthy"
    | "degraded"
    | "starting"
    | "stopped"
    | "not-installed"
    | "unavailable";
  summary: {
    serviceCount: number;
    runningServices: number;
    healthyServices: number;
    restartCount: number;
    cpuPercent: number | null;
    memoryUsageBytes: number | null;
    memoryLimitBytes: number | null;
    pids: number | null;
  };
  services: Array<{
    id: string;
    role: "app" | "database" | "cache" | "worker";
    public: boolean;
    state:
      | "created"
      | "running"
      | "paused"
      | "restarting"
      | "removing"
      | "exited"
      | "dead"
      | "unknown";
    health: "healthy" | "unhealthy" | "starting" | "not-configured" | "unknown";
    restartCount: number;
    oomKilled: boolean;
    exitCode: number | null;
    cpuPercent: number | null;
    memoryUsageBytes: number | null;
    memoryLimitBytes: number | null;
    pids: number | null;
  }>;
};

export type HubAppDetailResponse = {
  schema: "echo.hub.app-detail.v1";
  catalogDigest: string;
  architecture: string;
  runtime: { available: boolean; error: string | null };
  appRuntime: HubAppRuntime;
  diagnostics: HubDiagnostics;
  app: HubApp;
  resourcePreflight: HubResourcePreflight;
};

export type HubDiagnostics = {
  schema: "echo.hub.diagnostics.v1";
  status:
    | "ok"
    | "attention"
    | "observing"
    | "stopped"
    | "not-installed"
    | "unavailable";
  incidents: Array<{
    code:
      | "OOM_KILLED"
      | "HEALTHCHECK_FAILED"
      | "RESTART_LOOP"
      | "CRASHED"
      | "SERVICE_STOPPED"
      | "STATE_UNAVAILABLE";
    severity: "warning" | "error" | "critical";
    serviceId: string;
    recovery: "restart" | "inspect";
  }>;
};

export type HubInstallPlan = {
  schema: "echo.hub.install-plan.v1";
  planId: string;
  operation: "install";
  ready: boolean;
  requiresApproval: boolean;
  approvalAction: "hub.app.install" | null;
  approvalTarget: string | null;
  current: HubApp["installation"];
  desired: {
    appId: string;
    architecture: string;
    catalogDigest: string;
    package: HubPackage | null;
    bundle?: HubBundlePackage | null;
  };
  changes: Array<{ field: string; before: unknown; after: unknown }>;
  blockers: Array<{ code: HubInstallBlocker; message: string }>;
  resourcePreflight: HubResourcePreflight;
};

export type HubInstallResult = {
  schema: "echo.hub.install-result.v1";
  appId: string;
  planId: string;
  catalogDigest: string;
  containerId: string;
  state: string;
  image: string;
  serviceContainerIds?: Record<string, string>;
  revealedSecrets?: Record<string, string>;
};

export type HubUninstallPlan = {
  schema: "echo.hub.uninstall-plan.v1";
  planId: string;
  operation: "uninstall";
  ready: boolean;
  requiresApproval: boolean;
  approvalAction: "hub.app.uninstall" | null;
  approvalTarget: string | null;
  current: HubApp["installation"];
  desired: {
    appId: string;
    catalogDigest: string;
    containerRemoved: true;
    dataVolumesRetained: true;
    nasDataRetained: true;
  };
  changes: Array<{ field: string; before: unknown; after: unknown }>;
  blockers: Array<{ code: HubInstallBlocker; message: string }>;
};

export type HubUninstallResult = {
  schema: "echo.hub.uninstall-result.v1";
  appId: string;
  planId: string;
  catalogDigest: string;
  containerId: string;
  state: "not-installed";
  dataVolumesRetained: true;
  nasDataRetained: true;
};

export type HubUpdatePlan = {
  schema: "echo.hub.update-plan.v1";
  planId: string;
  operation: "update";
  ready: boolean;
  requiresApproval: boolean;
  approvalAction: "hub.app.update" | null;
  approvalTarget: string | null;
  current: HubApp["installation"];
  desired: {
    appId: string;
    architecture: string;
    catalogDigest: string;
    packageDigest: string | null;
    package: HubPackage | null;
    bundle?: HubBundlePackage | null;
    appDataVolumesRetained: true;
    nasDataRetained: true;
    runningStatePreserved: true;
  };
  changes: Array<{ field: string; before: unknown; after: unknown }>;
  blockers: Array<{ code: HubInstallBlocker; message: string }>;
};

export type HubUpdateResult = {
  schema: "echo.hub.update-result.v1";
  appId: string;
  planId: string;
  catalogDigest: string;
  previousContainerId: string;
  containerId: string;
  previousImage: string;
  image: string;
  state: "running" | "stopped";
  dataVolumesRetained: true;
  nasDataRetained: true;
};

export type HubControlOperation = "start" | "stop" | "restart";

export type HubControlPlan = {
  schema:
    | "echo.hub.start-plan.v1"
    | "echo.hub.stop-plan.v1"
    | "echo.hub.restart-plan.v1";
  planId: string;
  operation: HubControlOperation;
  ready: boolean;
  requiresApproval: boolean;
  approvalAction: "hub.app.start" | "hub.app.stop" | "hub.app.restart" | null;
  approvalTarget: string | null;
  current: {
    installation: Pick<
      HubApp["installation"],
      "installed" | "containerId" | "state" | "image" | "version"
    >;
    runtime: {
      status: HubAppRuntime["status"];
      services: Array<
        Pick<
          HubAppRuntime["services"][number],
          "id" | "state" | "health" | "restartCount" | "oomKilled" | "exitCode"
        >
      >;
    };
  };
  desired: {
    appId: string;
    catalogDigest: string;
    state: "running" | "stopped";
    serviceOrder: string[];
    dataVolumesRetained: true;
    nasDataRetained: true;
  };
  changes: Array<{ field: string; before: unknown; after: unknown }>;
  blockers: Array<{ code: HubInstallBlocker; message: string }>;
};

export type HubControlResult = {
  schema:
    | "echo.hub.start-result.v1"
    | "echo.hub.stop-result.v1"
    | "echo.hub.restart-result.v1";
  appId: string;
  planId: string;
  catalogDigest: string;
  containerId: string;
  state: "running" | "stopped";
  serviceCount: number;
  dataVolumesRetained: true;
  nasDataRetained: true;
};

export type HubOperationStatus =
  | "queued"
  | "running"
  | "succeeded"
  | "failed"
  | "interrupted";

export type HubOperationProgress = {
  schema: "echo.hub.progress.v1";
  stage:
    | "queued"
    | "validating"
    | "pulling"
    | "preparing"
    | "snapshotting"
    | "stopping"
    | "starting"
    | "verifying"
    | "switching"
    | "removing"
    | "rolling-back"
    | "completed"
    | "failed"
    | "interrupted";
  step: string;
  completed: number | null;
  total: number | null;
  unit: "layers" | "images" | "services" | "volumes" | null;
  item: number | null;
  items: number | null;
  sequence: number;
};

export type HubOperation = {
  schema: "echo.hub.operation.v1";
  operationId: string;
  operation: "install" | "update" | "uninstall" | "start" | "stop" | "restart";
  appId: string;
  planId: string;
  catalogDigest: string;
  status: HubOperationStatus;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  error: {
    code: string;
    message: string;
    recoveryAction: string;
  } | null;
  warning: { code: string; message: string } | null;
  progress: HubOperationProgress;
  credentialsAvailable: boolean;
  result:
    | HubInstallResult
    | HubUpdateResult
    | HubUninstallResult
    | HubControlResult
    | null;
};

export type HubOperationsResponse = {
  schema: "echo.hub.operations.v1";
  operations: HubOperation[];
  total: number;
};
