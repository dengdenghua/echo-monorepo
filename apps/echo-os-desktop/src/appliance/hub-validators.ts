import type {
  HubAppRuntime,
  HubDiagnostics,
  HubOperation,
  HubResourcePreflight,
} from "./hub-types";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isBoundedInteger(value: unknown, maximum: number): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= maximum
  );
}

function isNullableCapacity(value: unknown): value is number | null {
  return (
    value === null ||
    (typeof value === "number" && Number.isFinite(value) && value >= 0)
  );
}

function hasExactKeys(value: Record<string, unknown>, keys: string[]) {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => key in value);
}

function isNullableBoundedInteger(
  value: unknown,
  maximum: number,
): value is number | null {
  return value === null || isBoundedInteger(value, maximum);
}

function isRuntimeCpu(value: unknown): value is number | null {
  return (
    value === null ||
    (typeof value === "number" &&
      Number.isFinite(value) &&
      value >= 0 &&
      value <= 409_600)
  );
}

export function isHubOperation(value: unknown): value is HubOperation {
  if (!isRecord(value)) return false;
  const validStatus = [
    "queued",
    "running",
    "succeeded",
    "failed",
    "interrupted",
  ].includes(String(value.status));
  const validOperation = [
    "install",
    "update",
    "uninstall",
    "start",
    "stop",
    "restart",
  ].includes(String(value.operation));
  const progress = value.progress;
  const validCounter = (counter: unknown) =>
    counter === null ||
    (typeof counter === "number" &&
      Number.isInteger(counter) &&
      counter >= 0 &&
      counter <= 4096);
  const validProgress =
    isRecord(progress) &&
    progress.schema === "echo.hub.progress.v1" &&
    [
      "queued",
      "validating",
      "pulling",
      "preparing",
      "snapshotting",
      "stopping",
      "starting",
      "verifying",
      "switching",
      "removing",
      "rolling-back",
      "completed",
      "failed",
      "interrupted",
    ].includes(String(progress.stage)) &&
    [
      "waiting",
      "checking-plan",
      "pulling-image",
      "creating-resources",
      "snapshotting-data",
      "stopping-services",
      "starting-services",
      "checking-health",
      "switching-services",
      "removing-services",
      "restoring-state",
      "finished",
      "operation-failed",
      "runtime-restarted",
    ].includes(String(progress.step)) &&
    validCounter(progress.completed) &&
    validCounter(progress.total) &&
    (progress.unit === null ||
      ["layers", "images", "services", "volumes"].includes(
        String(progress.unit),
      )) &&
    validCounter(progress.item) &&
    validCounter(progress.items) &&
    ((progress.completed === null && progress.total === null) ||
      (typeof progress.completed === "number" &&
        typeof progress.total === "number" &&
        progress.total > 0 &&
        progress.completed <= progress.total)) &&
    ((progress.item === null && progress.items === null) ||
      (typeof progress.item === "number" &&
        typeof progress.items === "number" &&
        progress.item > 0 &&
        progress.items > 0 &&
        progress.item <= progress.items)) &&
    typeof progress.sequence === "number" &&
    Number.isInteger(progress.sequence) &&
    progress.sequence >= 0;
  return (
    value.schema === "echo.hub.operation.v1" &&
    typeof value.operationId === "string" &&
    /^[0-9a-f]{32}$/.test(value.operationId) &&
    validOperation &&
    typeof value.appId === "string" &&
    typeof value.planId === "string" &&
    /^[0-9a-f]{64}$/.test(value.planId) &&
    typeof value.catalogDigest === "string" &&
    /^[0-9a-f]{64}$/.test(value.catalogDigest) &&
    validStatus &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string" &&
    (value.startedAt === null || typeof value.startedAt === "string") &&
    (value.finishedAt === null || typeof value.finishedAt === "string") &&
    (value.error === null || isRecord(value.error)) &&
    (value.warning === null || isRecord(value.warning)) &&
    validProgress &&
    typeof value.credentialsAvailable === "boolean" &&
    (value.result === null || isRecord(value.result))
  );
}

export function isHubAppRuntime(value: unknown): value is HubAppRuntime {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ["schema", "status", "summary", "services"]) ||
    value.schema !== "echo.hub.runtime.v1" ||
    ![
      "healthy",
      "degraded",
      "starting",
      "stopped",
      "not-installed",
      "unavailable",
    ].includes(String(value.status)) ||
    !isRecord(value.summary) ||
    !hasExactKeys(value.summary, [
      "serviceCount",
      "runningServices",
      "healthyServices",
      "restartCount",
      "cpuPercent",
      "memoryUsageBytes",
      "memoryLimitBytes",
      "pids",
    ]) ||
    !Array.isArray(value.services) ||
    value.services.length > 64
  )
    return false;
  const summary = value.summary;
  if (
    !isBoundedInteger(summary.serviceCount, 64) ||
    summary.serviceCount !== value.services.length ||
    !isBoundedInteger(summary.runningServices, summary.serviceCount) ||
    !isBoundedInteger(summary.healthyServices, summary.runningServices) ||
    !isBoundedInteger(summary.restartCount, 64_000_000) ||
    !isRuntimeCpu(summary.cpuPercent) ||
    !isNullableBoundedInteger(
      summary.memoryUsageBytes,
      Number.MAX_SAFE_INTEGER,
    ) ||
    !isNullableBoundedInteger(
      summary.memoryLimitBytes,
      Number.MAX_SAFE_INTEGER,
    ) ||
    !isNullableBoundedInteger(summary.pids, 67_108_864)
  )
    return false;
  if (
    ["not-installed", "unavailable"].includes(String(value.status)) &&
    value.services.length !== 0
  )
    return false;
  const serviceKeys = [
    "id",
    "role",
    "public",
    "state",
    "health",
    "restartCount",
    "oomKilled",
    "exitCode",
    "cpuPercent",
    "memoryUsageBytes",
    "memoryLimitBytes",
    "pids",
  ];
  return value.services.every(
    (service) =>
      isRecord(service) &&
      hasExactKeys(service, serviceKeys) &&
      typeof service.id === "string" &&
      /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(service.id) &&
      ["app", "database", "cache", "worker"].includes(String(service.role)) &&
      typeof service.public === "boolean" &&
      [
        "created",
        "running",
        "paused",
        "restarting",
        "removing",
        "exited",
        "dead",
        "unknown",
      ].includes(String(service.state)) &&
      [
        "healthy",
        "unhealthy",
        "starting",
        "not-configured",
        "unknown",
      ].includes(String(service.health)) &&
      isBoundedInteger(service.restartCount, 1_000_000) &&
      typeof service.oomKilled === "boolean" &&
      (service.exitCode === null ||
        (typeof service.exitCode === "number" &&
          Number.isInteger(service.exitCode) &&
          service.exitCode >= -2_147_483_648 &&
          service.exitCode <= 2_147_483_647)) &&
      isRuntimeCpu(service.cpuPercent) &&
      isNullableBoundedInteger(
        service.memoryUsageBytes,
        Number.MAX_SAFE_INTEGER,
      ) &&
      isNullableBoundedInteger(
        service.memoryLimitBytes,
        Number.MAX_SAFE_INTEGER,
      ) &&
      isNullableBoundedInteger(service.pids, 1_048_576),
  );
}

export function isHubDiagnostics(value: unknown): value is HubDiagnostics {
  if (
    !isRecord(value) ||
    !hasExactKeys(value, ["schema", "status", "incidents"]) ||
    value.schema !== "echo.hub.diagnostics.v1" ||
    ![
      "ok",
      "attention",
      "observing",
      "stopped",
      "not-installed",
      "unavailable",
    ].includes(String(value.status)) ||
    !Array.isArray(value.incidents) ||
    value.incidents.length > 64
  )
    return false;
  return value.incidents.every(
    (incident) =>
      isRecord(incident) &&
      hasExactKeys(incident, ["code", "severity", "serviceId", "recovery"]) &&
      [
        "OOM_KILLED",
        "HEALTHCHECK_FAILED",
        "RESTART_LOOP",
        "CRASHED",
        "SERVICE_STOPPED",
        "STATE_UNAVAILABLE",
      ].includes(String(incident.code)) &&
      ["warning", "error", "critical"].includes(String(incident.severity)) &&
      typeof incident.serviceId === "string" &&
      /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(incident.serviceId) &&
      ["restart", "inspect"].includes(String(incident.recovery)),
  );
}

export function isHubResourcePreflight(
  value: unknown,
): value is HubResourcePreflight {
  if (!isRecord(value) || value.schema !== "echo.hub.resource-preflight.v1")
    return false;
  if (
    typeof value.readyForInstall !== "boolean" ||
    !Array.isArray(value.blockingIssues) ||
    value.blockingIssues.length > 16 ||
    !value.blockingIssues.every(
      (item) =>
        typeof item === "string" &&
        [
          "PACKAGE_NOT_PUBLISHED",
          "ARCHITECTURE_UNSUPPORTED",
          "DOCKER_RUNTIME_UNAVAILABLE",
          "DOCKER_STORAGE_UNAVAILABLE",
          "DOCKER_STORAGE_INSUFFICIENT",
          "PORT_IN_USE",
          "ALREADY_INSTALLED",
          "NOT_INSTALLED",
          "INSTALLATION_AMBIGUOUS",
          "INSTALLATION_NOT_MANAGED",
          "ALREADY_CURRENT",
          "UPGRADE_PATH_UNSUPPORTED",
          "REQUIRED_PROVIDER_UNAVAILABLE",
        ].includes(item),
    ) ||
    !Array.isArray(value.checks) ||
    value.checks.length > 8
  )
    return false;
  const checkIds = [
    "architecture",
    "docker-runtime",
    "docker-storage",
    "ports",
    "providers",
    "nas-capacity",
  ];
  const checkStatuses = [
    "pass",
    "fail",
    "unavailable",
    "mismatch",
    "observed",
    "not-requested",
  ];
  if (
    !value.checks.every(
      (check) =>
        isRecord(check) &&
        typeof check.id === "string" &&
        checkIds.includes(check.id) &&
        typeof check.status === "string" &&
        checkStatuses.includes(check.status) &&
        typeof check.blocking === "boolean",
    ) ||
    !isRecord(value.runtime) ||
    !isBoundedInteger(value.runtime.serviceCount, 64) ||
    !isBoundedInteger(value.runtime.memoryLimitMiB, 524288) ||
    !isBoundedInteger(value.runtime.pidsLimit, 131072) ||
    !isBoundedInteger(value.runtime.shmLimitMiB, 65536) ||
    !isBoundedInteger(value.runtime.healthcheckedServices, 64) ||
    !isRecord(value.network) ||
    !["bridge", "host"].includes(String(value.network.mode)) ||
    !Array.isArray(value.network.ports) ||
    value.network.ports.length > 32 ||
    !Array.isArray(value.network.requiredProviders) ||
    value.network.requiredProviders.length > 4 ||
    !value.network.requiredProviders.every(
      (item) => item === "lan-discovery",
    ) ||
    typeof value.network.providersReady !== "boolean"
  )
    return false;
  if (
    !value.network.ports.every(
      (port) =>
        isRecord(port) &&
        isBoundedInteger(port.container, 65535) &&
        port.container >= 1 &&
        isBoundedInteger(port.host, 65535) &&
        port.host >= 1 &&
        ["tcp", "udp"].includes(String(port.protocol)) &&
        ["available", "owned", "conflict"].includes(String(port.status)),
    ) ||
    !isRecord(value.storage) ||
    !isBoundedInteger(value.storage.appDataVolumes, 64) ||
    !isBoundedInteger(value.storage.nasVolumes, 64) ||
    !["none", "read-only", "read-write"].includes(
      String(value.storage.nasAccess),
    ) ||
    !isBoundedInteger(value.storage.snapshotVolumes, 64) ||
    !isRecord(value.storage.nasCapacity) ||
    !["observed", "unavailable", "not-requested"].includes(
      String(value.storage.nasCapacity.status),
    ) ||
    !isNullableCapacity(value.storage.nasCapacity.totalBytes) ||
    !isNullableCapacity(value.storage.nasCapacity.freeBytes) ||
    !isNullableCapacity(value.storage.nasCapacity.usedPercent) ||
    !isRecord(value.storage.imageStorage) ||
    !["sufficient", "insufficient", "unavailable", "mismatch"].includes(
      String(value.storage.imageStorage.status),
    ) ||
    !isNullableCapacity(value.storage.imageStorage.downloadBytes) ||
    !isNullableCapacity(value.storage.imageStorage.blobCount) ||
    !isNullableCapacity(value.storage.imageStorage.requiredFreeBytes) ||
    value.storage.imageStorage.reservePolicy !==
      "compressed-times-three-or-plus-512MiB" ||
    !Array.isArray(value.notices) ||
    value.notices.length > 8 ||
    !value.notices.every(
      (notice) =>
        typeof notice === "string" &&
        [
          "HOST_LAN",
          "NAS_READ_WRITE",
          "NAS_READ_ONLY",
          "MULTI_SERVICE",
          "ONE_TIME_CREDENTIALS",
        ].includes(notice),
    )
  )
    return false;
  const capacity = value.storage.nasCapacity;
  const imageStorage = value.storage.imageStorage;
  const dockerCapacity = imageStorage.capacity;
  if (
    !isRecord(dockerCapacity) ||
    dockerCapacity.schema !== "echo.hub.docker-storage.v1" ||
    !["observed", "unavailable", "mismatch"].includes(
      String(dockerCapacity.status),
    )
  )
    return false;
  if (
    (capacity.status === "observed" &&
      (!isBoundedInteger(capacity.totalBytes, Number.MAX_SAFE_INTEGER) ||
        capacity.totalBytes === 0 ||
        !isBoundedInteger(capacity.freeBytes, capacity.totalBytes) ||
        typeof capacity.usedPercent !== "number" ||
        !Number.isFinite(capacity.usedPercent) ||
        capacity.usedPercent < 0 ||
        capacity.usedPercent > 100)) ||
    (capacity.status !== "observed" &&
      (capacity.totalBytes !== null ||
        capacity.freeBytes !== null ||
        capacity.usedPercent !== null))
  )
    return false;
  if (
    (dockerCapacity.status === "observed" &&
      (!isBoundedInteger(dockerCapacity.totalBytes, Number.MAX_SAFE_INTEGER) ||
        dockerCapacity.totalBytes === 0 ||
        !isBoundedInteger(
          dockerCapacity.freeBytes,
          dockerCapacity.totalBytes,
        ) ||
        typeof dockerCapacity.usedPercent !== "number" ||
        !Number.isFinite(dockerCapacity.usedPercent) ||
        dockerCapacity.usedPercent < 0 ||
        dockerCapacity.usedPercent > 100)) ||
    (dockerCapacity.status !== "observed" &&
      (dockerCapacity.totalBytes !== null ||
        dockerCapacity.freeBytes !== null ||
        dockerCapacity.usedPercent !== null))
  )
    return false;
  const downloadBytes = imageStorage.downloadBytes;
  const blobCount = imageStorage.blobCount;
  const requiredFreeBytes = imageStorage.requiredFreeBytes;
  const hasImageAttestation = typeof downloadBytes === "number";
  if (
    (hasImageAttestation &&
      (!isBoundedInteger(downloadBytes, Number.MAX_SAFE_INTEGER) ||
        downloadBytes < 1024 ||
        !isBoundedInteger(blobCount, 4096) ||
        blobCount < 1 ||
        !isBoundedInteger(requiredFreeBytes, Number.MAX_SAFE_INTEGER) ||
        requiredFreeBytes < downloadBytes)) ||
    (!hasImageAttestation &&
      (blobCount !== null ||
        requiredFreeBytes !== null ||
        imageStorage.status !== "unavailable")) ||
    (imageStorage.status === "sufficient" &&
      (dockerCapacity.status !== "observed" ||
        typeof dockerCapacity.freeBytes !== "number" ||
        typeof requiredFreeBytes !== "number" ||
        dockerCapacity.freeBytes < requiredFreeBytes)) ||
    (imageStorage.status === "insufficient" &&
      (dockerCapacity.status !== "observed" ||
        typeof dockerCapacity.freeBytes !== "number" ||
        typeof requiredFreeBytes !== "number" ||
        dockerCapacity.freeBytes >= requiredFreeBytes)) ||
    (imageStorage.status === "mismatch" &&
      dockerCapacity.status !== "mismatch") ||
    (imageStorage.status === "unavailable" &&
      hasImageAttestation &&
      dockerCapacity.status !== "unavailable")
  )
    return false;
  return true;
}
