export type OmvZfsMirrorCandidate = {
  devicefile: string;
  sizeBytes: number;
  serial: string | null;
  wwn: string | null;
  model: string | null;
};

export type OmvZfsMirrorDesiredState = {
  schema: "echo.omv.zfs-mirror-desired.v1";
  name: string;
  devices: [string, string];
  dataLossConfirmed: true;
};

export type OmvZfsMirrorPlan = {
  schema: "echo.omv.zfs-mirror-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "create";
  requiresApproval: true;
  desired: OmvZfsMirrorDesiredState;
  devices: [OmvZfsMirrorCandidate, OmvZfsMirrorCandidate];
  mountpoint: string;
  safety: {
    destructive: true;
    dataLossConfirmed: true;
    layout: "twoDiskMirrorOnly";
    devices: "wholeBlankNonRemovableWithPersistentIdentity";
    force: false;
    rollback: "bestEffortPoolDestroyBeforeHandoff";
    unsupported: string[];
  };
  applied?: boolean;
  verified?: boolean;
  pool?: {
    name: string;
    health: "ONLINE" | string;
    layout: "mirror";
    mountpoint: string;
    compression: string;
    atime: string;
    xattr: string;
    acltype: string;
  };
};

export type OmvMdRaid1Candidate = OmvZfsMirrorCandidate;

export type OmvMdRaid1DesiredState = {
  schema: "echo.omv.mdraid1-desired.v1";
  name: string;
  devices: [string, string];
  dataLossConfirmed: true;
};

export type OmvMdRaid1Plan = {
  schema: "echo.omv.mdraid1-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "create";
  target: string;
  requiresApproval: true;
  desired: OmvMdRaid1DesiredState;
  devices: [OmvMdRaid1Candidate, OmvMdRaid1Candidate];
  usableBytes: number;
  filesystemCreated: false;
  safety: {
    destructive: true;
    dataLossConfirmed: true;
    layout: "twoDiskRaid1Only";
    devices: "wholeBlankNonRemovableWithPersistentIdentity";
    force: false;
    degradedStart: false;
    filesystemCreated: false;
    unsupported: string[];
  };
  applied?: boolean;
  verified?: boolean;
  array?: {
    name: string;
    devicefile: string;
    uuid: string;
    level: "raid1";
    devices: [string, string] | string[];
    filesystem: null;
  };
};

export type OmvManagedMdRaid1 = NonNullable<OmvMdRaid1Plan["array"]>;

export type OmvBtrfsRaid1Candidate = OmvZfsMirrorCandidate;

export type OmvBtrfsRaid1DesiredState = {
  schema: "echo.omv.btrfs-raid1-desired.v1";
  name: string;
  devices: [string, string];
  dataLossConfirmed: true;
};

export type OmvBtrfsFilesystem = {
  uuid: string;
  mountpoint: string;
  dataProfile: "raid1" | string;
  metadataProfile: "raid1" | string;
  readOnly: boolean;
};

export type OmvBtrfsRaid1Plan = {
  schema: "echo.omv.btrfs-raid1-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "createAndMount";
  requiresApproval: true;
  desired: OmvBtrfsRaid1DesiredState;
  devices: [OmvBtrfsRaid1Candidate, OmvBtrfsRaid1Candidate];
  mountpoint: string;
  safety: {
    destructive: true;
    dataLossConfirmed: true;
    source: "twoBlankWholeDisksWithStableIdentityOnly";
    dataProfile: "raid1";
    metadataProfile: "raid1";
    mountRoot: string;
    persistentIdentity: "filesystemUuid";
    force: false;
  };
  rollback: "unmountRestoreFstabAndClearNewFilesystemSignatures";
  applied?: boolean;
  verified?: boolean;
  filesystem?: OmvBtrfsFilesystem & {
    label: string;
    type: "btrfs";
    devices: string[];
  };
};

export type OmvBtrfsScan = {
  kind: "scrub";
  state: "idle" | "inProgress" | "completed" | "failed";
  progressPercent: number | null;
  errors: number | null;
};

export type OmvBtrfsMaintenanceFilesystem = OmvBtrfsFilesystem & {
  devicefile: string;
  level: string;
  status: "healthy" | "warning" | "degraded" | string;
  totalDevices: number;
  activeDevices: number;
  missingDevices: number;
  operation: string | null;
  operationPercent: number | null;
  deviceErrors: Record<string, number>;
  deviceErrorCount: number;
  kind: "btrfs";
};

export type OmvBtrfsMaintenance = {
  filesystem: OmvBtrfsMaintenanceFilesystem;
  scan: OmvBtrfsScan;
  canStartScrub: boolean;
};

export type OmvBtrfsScrubDesiredState = {
  schema: "echo.omv.btrfs-scrub-desired.v1";
  filesystemUuid: string;
  operation: "start";
};

export type OmvBtrfsScrubPlan = {
  schema: "echo.omv.btrfs-scrub-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "start";
  requiresApproval: true;
  desired: OmvBtrfsScrubDesiredState;
  filesystem: OmvBtrfsMaintenanceFilesystem;
  before: OmvBtrfsScan;
  safety: {
    scope: "echoManagedMountedBtrfsRaid1Only";
    data: "checksummedReplicasMayBeReadAndRepaired";
    activeMaintenance: "mustBeAbsent";
    ioLoad: "high";
    wait: false;
    readOnly: false;
    force: false;
    cancel: false;
    rollback: "noneAfterScrubAccepted";
  };
  applied?: boolean;
  verified?: boolean;
  maintenanceState?: "scrubbing" | "completed" | "completedWithErrors";
  scan?: OmvBtrfsScan;
};

export type OmvBtrfsScrubSchedule = {
  schemaVersion: 1;
  enabled: boolean;
  configured: boolean;
  schedulerInstalled: boolean;
  source: "localPolicy";
  operation: "scrub";
  scope: "echoManagedHealthyBtrfsRaid1Only";
  schedule: string;
};

export type OmvBtrfsScrubScheduleDesiredState = {
  schema: "echo.btrfs-scrub-schedule-desired.v1";
  enabled: boolean;
};

export type OmvBtrfsScrubSchedulePlan = {
  schema: "echo.btrfs-scrub-schedule-desired.v1";
  planId: string;
  operation: "none" | "enable" | "disable";
  requiresApproval: boolean;
  current: { schemaVersion: 1; enabled: boolean };
  desired: { schemaVersion: 1; enabled: boolean };
  configured: boolean;
  schedulerInstalled: boolean;
  scrubAction: "scrub";
  scope: "echoManagedHealthyBtrfsRaid1Only";
  schedule: string;
  safety: {
    replicaRepair: true;
    ioLoad: "high";
    degradedFilesystems: "skipped";
    readOnlyFilesystems: "skipped";
    knownDeviceErrors: "skipped";
    activeMaintenance: "skipped";
    force: false;
    cancel: false;
  };
  applied?: boolean;
  verified?: boolean;
};

export type OmvBtrfsReplacementMember = {
  devid: number;
  sizeBytes: number;
  usedBytes: number;
  devicefile: string | null;
  missing: boolean;
};

export type OmvBtrfsReplacementCandidate = {
  filesystem: OmvBtrfsMaintenanceFilesystem;
  missingMember: OmvBtrfsReplacementMember & {
    devicefile: null;
    missing: true;
  };
  survivingMember: OmvBtrfsReplacementMember &
    OmvBtrfsRaid1Candidate & {
      missing: false;
      replaceTarget: false;
      writeable: true;
      errorStats: Record<string, number>;
      errorCount: 0;
    };
  minimumReplacementBytes: number;
  replacementDevices: OmvBtrfsRaid1Candidate[];
};

export type OmvBtrfsReplaceDesiredState = {
  schema: "echo.omv.btrfs-replace-desired.v1";
  filesystemUuid: string;
  missingDevid: number;
  replacementDevice: string;
  dataPreserved: true;
};

export type OmvBtrfsReplaceStatus = {
  kind: "deviceReplace";
  state: "idle" | "inProgress" | "completed" | "failed";
  progressPercent: number | null;
  errors: number | null;
};

export type OmvBtrfsReplacePlan = {
  schema: "echo.omv.btrfs-replace-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "replaceMissingMember";
  requiresApproval: true;
  desired: OmvBtrfsReplaceDesiredState;
  filesystem: OmvBtrfsMaintenanceFilesystem;
  missingMember: OmvBtrfsReplacementCandidate["missingMember"];
  survivingMember: OmvBtrfsReplacementCandidate["survivingMember"];
  replacement: OmvBtrfsRaid1Candidate;
  minimumReplacementBytes: number;
  before: OmvBtrfsReplaceStatus;
  applied?: boolean;
  verified?: boolean;
  dataPreserved?: true;
  maintenanceState?:
    | "replacing"
    | "acceptedOrCompleted"
    | "completedWithErrors";
  replacementStatus?: OmvBtrfsReplaceStatus;
};

export type OmvMdRaid1ReplacementMember = {
  devicefile: string;
  slot: number | null;
  states: string[];
  sizeBytes?: number;
  serial?: string | null;
  wwn?: string | null;
};

export type OmvMdRaid1ReplacementCandidate = {
  array: {
    name: string;
    devicefile: string;
    uuid: string;
  };
  survivingMember: OmvMdRaid1ReplacementMember & { sizeBytes: number };
  failedMember: OmvMdRaid1ReplacementMember | null;
  missingSlot: 0 | 1;
  minimumReplacementBytes: number;
  replacementDevices: OmvMdRaid1Candidate[];
};

export type OmvMdRaid1ReplaceDesiredState = {
  schema: "echo.omv.mdraid1-replace-desired.v1";
  name: string;
  arrayUuid: string;
  replacementDevice: string;
  dataPreserved: true;
};

export type OmvMdRaid1ReplacePlan = {
  schema: "echo.omv.mdraid1-replace-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "replaceFailedMember";
  requiresApproval: true;
  desired: OmvMdRaid1ReplaceDesiredState;
  array: OmvMdRaid1ReplacementCandidate["array"];
  survivingMember: OmvMdRaid1ReplacementCandidate["survivingMember"];
  failedMember: OmvMdRaid1ReplacementCandidate["failedMember"];
  missingSlot: 0 | 1;
  replacement: OmvMdRaid1Candidate;
  minimumReplacementBytes: number;
  applied?: boolean;
  verified?: boolean;
  dataPreserved?: true;
  maintenanceState?: "recovering" | "acceptedOrCompleted";
};

export type OmvExt4VolumeDesiredState = {
  schema: "echo.omv.ext4-volume-desired.v1";
  arrayUuid: string;
  name: string;
  dataLossConfirmed: true;
};

export type OmvExt4VolumePlan = {
  schema: "echo.omv.ext4-volume-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "createAndMount";
  requiresApproval: true;
  desired: OmvExt4VolumeDesiredState;
  array: OmvManagedMdRaid1;
  mountpoint: string;
  safety: {
    destructive: true;
    dataLossConfirmed: true;
    source: "healthyBlankEchoManagedMdRaid1Only";
    filesystem: "ext4Only";
    mountRoot: string;
    persistentIdentity: "filesystemUuid";
    force: false;
  };
  applied?: boolean;
  verified?: boolean;
  filesystem?: {
    uuid: string;
    label: string;
    type: "ext4";
    devicefile: string;
    mountpoint: string;
    readOnly: false;
  };
};

export type OmvZfsPool = {
  name: string;
  poolGuid: string;
  health: "ONLINE" | string;
  sizeBytes: number;
  rootMountpoint: string;
  datasetCount: number;
  mountedCount: number;
  safeToExport: true;
};

export type OmvZfsImportCandidate = {
  name: string;
  poolGuid: string;
  state: "ONLINE" | string;
  layout: "mirror" | "raidz1" | "raidz2" | "raidz3" | "stripe";
  configHash: string;
  safeToImport: true;
};

export type OmvZfsMirrorReplacementCandidate = {
  pool: {
    name: string;
    poolGuid: string;
    health: "DEGRADED" | "ONLINE" | string;
    sizeBytes: number;
  };
  layout: "twoDiskMirror";
  replaceableMember: {
    slot: number;
    vdevGuid: string;
    state: "DEGRADED" | "FAULTED" | "OFFLINE" | "REMOVED" | "UNAVAIL";
  };
  minimumReplacementBytes: number;
  replacementDevices: OmvZfsMirrorCandidate[];
};

export type OmvZfsMirrorReplaceDesiredState = {
  schema: "echo.omv.zfs-mirror-replace-desired.v1";
  name: string;
  poolGuid: string;
  oldVdevGuid: string;
  replacementDevice: string;
  dataPreserved: true;
};

export type OmvZfsMirrorReplacePlan = {
  schema: "echo.omv.zfs-mirror-replace-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "replace";
  requiresApproval: true;
  desired: OmvZfsMirrorReplaceDesiredState;
  pool: OmvZfsMirrorReplacementCandidate["pool"];
  failedMember: OmvZfsMirrorReplacementCandidate["replaceableMember"];
  replacement: OmvZfsMirrorCandidate;
  minimumReplacementBytes: number;
  safety: {
    data: "preservedDuringResilver";
    scope: "singleTwoDiskMirrorOnly";
    target: "failedLeafVdevGuid";
    replacement: "wholeBlankNonRemovableWithPersistentIdentity";
    minimumSize: "onlineSiblingDeviceSize";
    force: false;
    sequentialReconstruction: false;
    wait: false;
    activeMaintenance: "mustBeAbsent";
    rollback: "noneAfterReplacementAccepted";
  };
  applied?: boolean;
  verified?: boolean;
  dataPreserved?: true;
  maintenanceState?: "resilvering" | "acceptedOrCompleted";
};

export type OmvZfsPoolExportDesiredState = {
  schema: "echo.omv.zfs-pool-export-desired.v1";
  name: string;
  poolGuid: string;
  dataPreserved: true;
};

export type OmvZfsPoolImportDesiredState = {
  schema: "echo.omv.zfs-pool-import-desired.v1";
  name: string;
  poolGuid: string;
  mountPolicy: "echoDataRootOnly";
};

export type OmvZfsPoolExportPlan = {
  schema: "echo.omv.zfs-pool-export-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "export";
  requiresApproval: true;
  desired: OmvZfsPoolExportDesiredState;
  pool: {
    name: string;
    poolGuid: string;
    health: "ONLINE" | string;
    sizeBytes: number;
    availability?: "exported";
  };
  datasetCount: number;
  mountedCount: number;
  safety: {
    data: "preserved";
    force: false;
    poolState: "onlineOnly";
    mounts: "echoDataRootOnly";
    dependentShares: "mustBeDetached";
    activeMaintenance: "mustBeAbsent";
    rollback: "notAttemptedAfterConfirmedExport";
  };
  applied?: boolean;
  verified?: boolean;
  dataPreserved?: true;
};

export type OmvZfsPoolImportPlan = {
  schema: "echo.omv.zfs-pool-import-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "import";
  requiresApproval: true;
  desired: OmvZfsPoolImportDesiredState;
  candidate: OmvZfsImportCandidate;
  safety: {
    data: "preserved";
    identity: "guidBound";
    force: false;
    recoveryFlags: false;
    destroyedPools: false;
    inspection: "readOnlyNoMountBeforeWritableImport";
    mounts: "echoDataRootOnly";
    encryption: "notYetSupported";
    rollback: "exportOnFailure";
  };
  applied?: boolean;
  verified?: boolean;
  dataPreserved?: true;
  pool?: {
    name: string;
    poolGuid: string;
    health: "ONLINE" | string;
    sizeBytes: number;
    availability: "imported";
    datasetCount: number;
    mountedCount: number;
  };
};

export type OmvZfsScan = {
  kind: "none" | "scrub" | "resilver" | "unknown";
  state: "idle" | "inProgress" | "completed" | "unknown";
  progressPercent: number | null;
  errors: number | null;
  summaryHash: string;
};

export type OmvZfsMaintenancePool = {
  pool: {
    name: string;
    poolGuid: string;
    health: "ONLINE" | string;
    sizeBytes: number;
  };
  rootMountpoint: string;
  scan: OmvZfsScan;
  canStartScrub: boolean;
};

export type OmvZfsScrubDesiredState = {
  schema: "echo.omv.zfs-scrub-desired.v1";
  name: string;
  poolGuid: string;
  operation: "start";
};

export type OmvZfsScrubPlan = {
  schema: "echo.omv.zfs-scrub-plan.v1";
  planId: string;
  baseRevision: string;
  operation: "start";
  requiresApproval: true;
  desired: OmvZfsScrubDesiredState;
  pool: OmvZfsMaintenancePool["pool"];
  before: OmvZfsScan;
  safety: {
    data: "checksummedAndRepairableReplicasMayBeRepaired";
    poolState: "onlineOnly";
    mounts: "echoDataRootOnly";
    activeMaintenance: "mustBeAbsent";
    ioLoad: "high";
    wait: false;
    pause: false;
    stop: false;
    rollback: "noneAfterScrubAccepted";
  };
  applied?: boolean;
  verified?: boolean;
  maintenanceState?: "scrubbing" | "completed";
  scan?: OmvZfsScan;
};
