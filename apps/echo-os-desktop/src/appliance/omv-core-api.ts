import { approvalHeader } from "@/appliance/approval";
import { postJson, readJson } from "./omv-http";

export type OmvStatus = {
  configured: boolean;
  available: boolean;
  readOnly: boolean;
  adminUrl: string | null;
  capabilities: string[];
  source?: "native";
  coverage?: "complete" | "partial" | "none";
  probeEvidence?: StorageProbeEvidence[];
};

export type StorageProbeEvidence = {
  source:
    | "block-devices"
    | "filesystems"
    | "mdraid"
    | "btrfs"
    | "zfs"
    | "smart";
  target?: string;
  state:
    | "ok"
    | "empty"
    | "partial"
    | "unavailable"
    | "error"
    | "not-applicable";
  code?: string;
  required: boolean;
  checkedAt: string;
  count?: number;
  exitCode?: number;
};

export type OmvFilesystem = {
  devicefile: string;
  parentdevicefile: string | null;
  uuid: string | null;
  label: string;
  type: string;
  mountpoint: string;
  sizeBytes: number;
  availableBytes: number;
  usedPercent: number | null;
  readOnly: boolean;
  supportsAcl: boolean;
  supportsQuota: boolean;
};

export type OmvSmart = {
  devicefile: string;
  model: string;
  health: string;
  temperatureC: number | null;
  powerOnHours: number | null;
  powerCycles: number | null;
  available?: boolean;
  coverage?: "complete" | "partial" | "none";
  probeEvidence?: StorageProbeEvidence[];
};

export type OmvSmartDevice = {
  devicefile: string;
  model: string;
  sizeBytes: number | null;
  health: string;
  temperatureC: number | null;
  available?: boolean;
  coverage?: "complete" | "partial" | "none";
  probeEvidence?: StorageProbeEvidence[];
};

export type OmvTopologyDevice = {
  devicefile: string;
  type: string;
  sizeBytes: number | null;
  filesystemType: string | null;
  rotational: boolean | null;
  parentDevicefiles: string[];
};

export type OmvRaidArray = {
  devicefile: string;
  level: string;
  status:
    | "healthy"
    | "degraded"
    | "recovering"
    | "checking"
    | "inactive"
    | "unknown"
    | string;
  totalDevices: number | null;
  activeDevices: number | null;
  operation: string | null;
  operationPercent: number | null;
};

export type OmvStorageTopology = {
  devices: OmvTopologyDevice[];
  arrays: OmvRaidArray[];
  available?: boolean;
  coverage?: "complete" | "partial" | "none";
  probeEvidence?: StorageProbeEvidence[];
};

export type OmvHealthAlert = {
  id: string;
  code: string;
  severity: "warning" | "critical";
  resource: string;
  message: string;
  firstSeenAt: string;
  lastSeenAt: string;
  occurrences: number;
};

export type OmvHealthEvent = {
  id: string;
  alertId: string;
  event: "opened" | "changed" | "resolved";
  at: string;
  code: string;
  severity: "warning" | "critical";
  resource: string;
  message: string;
};

export type OmvHealthSnapshot = {
  schemaVersion: number;
  state:
    | "notConfigured"
    | "pending"
    | "healthy"
    | "warning"
    | "critical"
    | "unavailable"
    | "unknown"
    | "degraded";
  stale: boolean;
  checkedAt: string | null;
  lastSuccessfulAt: string | null;
  intervalSeconds: number;
  persistenceHealthy: boolean | null;
  monitoring: boolean;
  activeAlerts: OmvHealthAlert[];
  events: OmvHealthEvent[];
  summary: { critical: number; warning: number; total: number };
  readOnly: true;
  available?: boolean;
  coverage?: "complete" | "partial" | "none";
  probeEvidence?: StorageProbeEvidence[];
  persistence?: "not-applicable";
};

export type OmvUpsDevice = {
  name: string;
  available: boolean;
  state:
    | "online"
    | "onBattery"
    | "lowBattery"
    | "replaceBattery"
    | "shutdownPending"
    | "offline"
    | "unknown";
  statusFlags: string[];
  chargePercent: number | null;
  runtimeSeconds: number | null;
  loadPercent: number | null;
  inputVoltage: number | null;
  outputVoltage: number | null;
  batteryVoltage: number | null;
  temperatureC: number | null;
  manufacturer: string | null;
  model: string | null;
};

export type OmvUpsSnapshot = {
  schemaVersion: 1;
  source: "nut";
  readOnly: true;
  configured: boolean;
  available: boolean;
  state: "ready" | "degraded" | "unavailable" | "notConfigured";
  code:
    | "toolMissing"
    | "serviceUnavailable"
    | "emptyInventory"
    | "partialRead"
    | "deviceUnavailable"
    | null;
  devices: OmvUpsDevice[];
};

export type OmvUpsShutdownPolicyDesiredState = {
  schema: "echo.ups-shutdown-policy-desired.v1";
  enabled: boolean;
  requiredConsecutiveSamples: number;
};

export type OmvUpsShutdownPolicy = {
  schemaVersion: 1;
  enabled: boolean;
  requiredConsecutiveSamples: number;
  configured?: boolean;
  source?: "localPolicy";
  shutdownTrigger: "FSD or persistent OB+LB";
};

export type OmvUpsShutdownPolicyPlan = {
  schema: "echo.ups-shutdown-policy-desired.v1";
  planId: string;
  operation: "none" | "enable" | "disable" | "update";
  requiresApproval: boolean;
  configured: boolean;
  current: Omit<
    OmvUpsShutdownPolicy,
    "configured" | "source" | "shutdownTrigger"
  >;
  desired: Omit<
    OmvUpsShutdownPolicy,
    "configured" | "source" | "shutdownTrigger"
  >;
  shutdownTrigger: "FSD or persistent OB+LB";
  applied?: boolean;
  verified?: boolean;
};

export type OmvSmartSelfTestDesiredState = {
  schema: "echo.omv.smart-self-test-desired.v1";
  devicefile: string;
  test: "short" | "long";
};

export type OmvSmartSelfTestStatus = {
  devicefile: string;
  model: string | null;
  identityHash: string;
  supported: boolean;
  state: "idle" | "inProgress" | "unknown";
  kind: "short" | "long" | "unknown" | null;
  progressPercent: number | null;
  readOnly: true;
  source: "smartctl";
};

export type OmvSmartSelfTestPlan = {
  schema: "echo.omv.smart-self-test-plan.v1";
  planId: string;
  operation: "start";
  requiresApproval: true;
  desired: OmvSmartSelfTestDesiredState;
  identityHash: string;
  before: Pick<OmvSmartSelfTestStatus, "state" | "kind" | "progressPercent">;
  safety: {
    target: "enumeratedWholeDisk";
    allowedTests: ["short", "long"];
    activeTest: "mustBeAbsent";
    captive: false;
    abort: false;
  };
  applied?: boolean;
  verified?: boolean;
  selfTest?: OmvSmartSelfTestStatus;
};

export function fetchOmvStatus(): Promise<OmvStatus> {
  return readJson("/api/appliance/omv/status", "无法读取 OMV 接入状态");
}

export async function fetchOmvFilesystems(): Promise<OmvFilesystem[]> {
  const result = await readJson<{ filesystems: OmvFilesystem[] }>(
    "/api/appliance/omv/filesystems",
    "无法读取 OMV 存储卷",
  );
  return result.filesystems;
}

export async function fetchOmvSmart(devicefile: string): Promise<OmvSmart> {
  const result = await readJson<{ smart: OmvSmart }>(
    `/api/appliance/omv/smart?devicefile=${encodeURIComponent(devicefile)}`,
    "无法读取磁盘 SMART 状态",
  );
  return result.smart;
}

export async function fetchOmvSmartDevices(): Promise<OmvSmartDevice[]> {
  const result = await readJson<{ devices: OmvSmartDevice[] }>(
    "/api/appliance/omv/smart/devices",
    "无法读取 OMV 物理磁盘",
  );
  return result.devices;
}

export async function fetchOmvStorageTopology(): Promise<OmvStorageTopology> {
  return readJson<OmvStorageTopology>(
    "/api/appliance/omv/topology",
    "无法读取磁盘、阵列与逻辑卷关系",
  );
}

export function fetchOmvHealth(): Promise<OmvHealthSnapshot> {
  return readJson<OmvHealthSnapshot>(
    "/api/appliance/omv/health",
    "无法读取持续存储监测状态",
  );
}

/* ------------------------------------------------------------------ *
 * 原生存储面:不经 OMV,直接读内核 / zpool / smartctl。
 * 载荷与 OMV 桥完全同构,页面可无缝切换数据源。
 * ------------------------------------------------------------------ */

const NATIVE = "/api/appliance/storage";

export type StorageSource = "omv" | "native";

export function fetchNativeStatus(): Promise<OmvStatus> {
  return readJson(`${NATIVE}/status`, "无法读取原生存储接入状态");
}

export async function fetchNativeFilesystems(): Promise<OmvFilesystem[]> {
  const result = await readJson<{ filesystems: OmvFilesystem[] }>(
    `${NATIVE}/filesystems`,
    "无法读取存储卷",
  );
  return result.filesystems;
}

export async function fetchNativeSmart(devicefile: string): Promise<OmvSmart> {
  const result = await readJson<{ smart: OmvSmart }>(
    `${NATIVE}/smart?devicefile=${encodeURIComponent(devicefile)}`,
    "无法读取磁盘 SMART 状态",
  );
  return result.smart;
}

export async function fetchNativeSmartDevices(): Promise<OmvSmartDevice[]> {
  const result = await readJson<{ devices: OmvSmartDevice[] }>(
    `${NATIVE}/smart/devices`,
    "无法读取物理磁盘",
  );
  return result.devices;
}

export async function fetchNativeStorageTopology(): Promise<OmvStorageTopology> {
  return readJson<OmvStorageTopology>(
    `${NATIVE}/topology`,
    "无法读取磁盘、阵列与逻辑卷关系",
  );
}

export function fetchNativeHealth(): Promise<OmvHealthSnapshot> {
  return readJson<OmvHealthSnapshot>(
    `${NATIVE}/health`,
    "无法读取原生存储健康状态",
  );
}

export function fetchOmvUpsStatus(): Promise<OmvUpsSnapshot> {
  return readJson("/api/appliance/omv/power/ups", "无法读取 UPS 电源状态");
}

export function fetchOmvUpsShutdownPolicy(): Promise<OmvUpsShutdownPolicy> {
  return readJson(
    "/api/appliance/omv/power/ups/shutdown-policy",
    "无法读取 UPS 自动关机策略",
  );
}

export function planOmvUpsShutdownPolicy(
  desired: OmvUpsShutdownPolicyDesiredState,
): Promise<OmvUpsShutdownPolicyPlan> {
  return postJson(
    "/api/appliance/omv/power/ups/shutdown-policy/plan",
    desired,
    "无法生成 UPS 自动关机策略预览",
  );
}

export function applyOmvUpsShutdownPolicy(
  desired: OmvUpsShutdownPolicyDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvUpsShutdownPolicyPlan> {
  return postJson(
    "/api/appliance/omv/power/ups/shutdown-policy/apply",
    { desired, planId },
    "无法更新 UPS 自动关机策略",
    approvalHeader(approvalToken),
  );
}

export function fetchOmvSmartSelfTest(
  devicefile: string,
): Promise<OmvSmartSelfTestStatus> {
  return readJson(
    `/api/appliance/omv/smart/self-test?devicefile=${encodeURIComponent(devicefile)}`,
    "无法读取 SMART 自检状态",
  );
}

export function planOmvSmartSelfTest(
  desired: OmvSmartSelfTestDesiredState,
): Promise<OmvSmartSelfTestPlan> {
  return postJson(
    "/api/appliance/omv/smart/self-test/plan",
    desired,
    "无法生成 SMART 自检预览",
  );
}

export function applyOmvSmartSelfTest(
  desired: OmvSmartSelfTestDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvSmartSelfTestPlan> {
  return postJson(
    "/api/appliance/omv/smart/self-test/apply",
    { desired, planId },
    "无法启动 SMART 自检",
    approvalHeader(approvalToken),
  );
}
