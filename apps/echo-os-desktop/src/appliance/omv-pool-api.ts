import { approvalHeader } from "@/appliance/approval";
import { postJson, readJson } from "./omv-http";
import type {
  OmvBtrfsMaintenance,
  OmvBtrfsRaid1Candidate,
  OmvBtrfsRaid1DesiredState,
  OmvBtrfsRaid1Plan,
  OmvBtrfsReplaceDesiredState,
  OmvBtrfsReplacePlan,
  OmvBtrfsReplacementCandidate,
  OmvBtrfsScrubDesiredState,
  OmvBtrfsScrubPlan,
  OmvBtrfsScrubSchedule,
  OmvBtrfsScrubScheduleDesiredState,
  OmvBtrfsScrubSchedulePlan,
  OmvExt4VolumeDesiredState,
  OmvExt4VolumePlan,
  OmvManagedMdRaid1,
  OmvMdRaid1Candidate,
  OmvMdRaid1DesiredState,
  OmvMdRaid1Plan,
  OmvMdRaid1ReplaceDesiredState,
  OmvMdRaid1ReplacePlan,
  OmvMdRaid1ReplacementCandidate,
  OmvZfsImportCandidate,
  OmvZfsMaintenancePool,
  OmvZfsMirrorCandidate,
  OmvZfsMirrorDesiredState,
  OmvZfsMirrorPlan,
  OmvZfsMirrorReplaceDesiredState,
  OmvZfsMirrorReplacePlan,
  OmvZfsMirrorReplacementCandidate,
  OmvZfsPool,
  OmvZfsPoolExportDesiredState,
  OmvZfsPoolExportPlan,
  OmvZfsPoolImportDesiredState,
  OmvZfsPoolImportPlan,
  OmvZfsScrubDesiredState,
  OmvZfsScrubPlan,
} from "./omv-pool-types";

export async function fetchOmvZfsMirrorCandidates(): Promise<
  OmvZfsMirrorCandidate[]
> {
  const result = await readJson<{ devices: OmvZfsMirrorCandidate[] }>(
    "/api/appliance/omv/pools/zfs-mirror/candidates",
    "无法读取 ZFS 镜像候选磁盘",
  );
  return result.devices;
}

export function planOmvZfsMirror(
  desired: OmvZfsMirrorDesiredState,
): Promise<OmvZfsMirrorPlan> {
  return postJson(
    "/api/appliance/omv/pools/zfs-mirror/plan",
    desired,
    "无法生成 ZFS 镜像创建预览",
  );
}

export function applyOmvZfsMirror(
  desired: OmvZfsMirrorDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvZfsMirrorPlan> {
  return postJson(
    "/api/appliance/omv/pools/zfs-mirror/apply",
    { desired, planId },
    "无法创建 ZFS 镜像存储池",
    approvalHeader(approvalToken),
  );
}

export async function fetchOmvMdRaid1Candidates(): Promise<
  OmvMdRaid1Candidate[]
> {
  const result = await readJson<{ devices: OmvMdRaid1Candidate[] }>(
    "/api/appliance/omv/arrays/mdraid1/candidates",
    "无法读取 Linux RAID1 候选磁盘",
  );
  return result.devices;
}

export function planOmvMdRaid1(
  desired: OmvMdRaid1DesiredState,
): Promise<OmvMdRaid1Plan> {
  return postJson(
    "/api/appliance/omv/arrays/mdraid1/plan",
    desired,
    "无法生成 Linux RAID1 创建预览",
  );
}

export function applyOmvMdRaid1(
  desired: OmvMdRaid1DesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvMdRaid1Plan> {
  return postJson(
    "/api/appliance/omv/arrays/mdraid1/apply",
    { desired, planId },
    "无法创建 Linux RAID1 阵列",
    approvalHeader(approvalToken),
  );
}

export async function fetchOmvBtrfsRaid1Candidates(): Promise<
  OmvBtrfsRaid1Candidate[]
> {
  const result = await readJson<{ devices: OmvBtrfsRaid1Candidate[] }>(
    "/api/appliance/omv/volumes/btrfs-raid1/candidates",
    "无法读取 Btrfs RAID1 候选磁盘",
  );
  return result.devices;
}

export function planOmvBtrfsRaid1(
  desired: OmvBtrfsRaid1DesiredState,
): Promise<OmvBtrfsRaid1Plan> {
  return postJson(
    "/api/appliance/omv/volumes/btrfs-raid1/plan",
    desired,
    "无法生成 Btrfs RAID1 创建预览",
  );
}

export function applyOmvBtrfsRaid1(
  desired: OmvBtrfsRaid1DesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvBtrfsRaid1Plan> {
  return postJson(
    "/api/appliance/omv/volumes/btrfs-raid1/apply",
    { desired, planId },
    "无法创建 Btrfs RAID1 卷",
    approvalHeader(approvalToken),
  );
}

export async function fetchOmvBtrfsMaintenance(): Promise<
  OmvBtrfsMaintenance[]
> {
  const result = await readJson<{ filesystems: OmvBtrfsMaintenance[] }>(
    "/api/appliance/omv/volumes/btrfs-raid1/maintenance",
    "无法读取 Btrfs scrub 状态",
  );
  return result.filesystems;
}

export function planOmvBtrfsScrub(
  desired: OmvBtrfsScrubDesiredState,
): Promise<OmvBtrfsScrubPlan> {
  return postJson(
    "/api/appliance/omv/volumes/btrfs-raid1/scrub/plan",
    desired,
    "无法生成 Btrfs scrub 预览",
  );
}

export function applyOmvBtrfsScrub(
  desired: OmvBtrfsScrubDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvBtrfsScrubPlan> {
  return postJson(
    "/api/appliance/omv/volumes/btrfs-raid1/scrub/apply",
    { desired, planId },
    "无法启动 Btrfs scrub",
    approvalHeader(approvalToken),
  );
}

export function fetchOmvBtrfsScrubSchedule(): Promise<OmvBtrfsScrubSchedule> {
  return readJson(
    "/api/appliance/omv/volumes/btrfs-raid1/scrub/schedule",
    "无法读取 Btrfs scrub 定时策略",
  );
}

export function planOmvBtrfsScrubSchedule(
  desired: OmvBtrfsScrubScheduleDesiredState,
): Promise<OmvBtrfsScrubSchedulePlan> {
  return postJson(
    "/api/appliance/omv/volumes/btrfs-raid1/scrub/schedule/plan",
    desired,
    "无法生成 Btrfs scrub 定时策略预览",
  );
}

export function applyOmvBtrfsScrubSchedule(
  desired: OmvBtrfsScrubScheduleDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvBtrfsScrubSchedulePlan> {
  return postJson(
    "/api/appliance/omv/volumes/btrfs-raid1/scrub/schedule/apply",
    { desired, planId },
    "无法更新 Btrfs scrub 定时策略",
    approvalHeader(approvalToken),
  );
}

export async function fetchOmvBtrfsReplacementCandidates(): Promise<
  OmvBtrfsReplacementCandidate[]
> {
  const result = await readJson<{
    replacements: OmvBtrfsReplacementCandidate[];
  }>(
    "/api/appliance/omv/volumes/btrfs-raid1/replacement-candidates",
    "无法读取 Btrfs RAID1 换盘候选",
  );
  return result.replacements;
}

export function planOmvBtrfsReplace(
  desired: OmvBtrfsReplaceDesiredState,
): Promise<OmvBtrfsReplacePlan> {
  return postJson(
    "/api/appliance/omv/volumes/btrfs-raid1/replace/plan",
    desired,
    "无法生成 Btrfs RAID1 换盘预览",
  );
}

export function applyOmvBtrfsReplace(
  desired: OmvBtrfsReplaceDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvBtrfsReplacePlan> {
  return postJson(
    "/api/appliance/omv/volumes/btrfs-raid1/replace/apply",
    { desired, planId },
    "无法启动 Btrfs RAID1 换盘",
    approvalHeader(approvalToken),
  );
}

export async function fetchOmvMdRaid1ReplacementCandidates(): Promise<
  OmvMdRaid1ReplacementCandidate[]
> {
  const result = await readJson<{
    replacements: OmvMdRaid1ReplacementCandidate[];
  }>(
    "/api/appliance/omv/arrays/mdraid1/replacement-candidates",
    "无法读取 Linux RAID1 换盘候选",
  );
  return result.replacements;
}

export function planOmvMdRaid1Replace(
  desired: OmvMdRaid1ReplaceDesiredState,
): Promise<OmvMdRaid1ReplacePlan> {
  return postJson(
    "/api/appliance/omv/arrays/mdraid1/replace/plan",
    desired,
    "无法生成 Linux RAID1 换盘预览",
  );
}

export function applyOmvMdRaid1Replace(
  desired: OmvMdRaid1ReplaceDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvMdRaid1ReplacePlan> {
  return postJson(
    "/api/appliance/omv/arrays/mdraid1/replace/apply",
    { desired, planId },
    "无法启动 Linux RAID1 换盘重建",
    approvalHeader(approvalToken),
  );
}

export async function fetchOmvExt4VolumeCandidates(): Promise<
  OmvManagedMdRaid1[]
> {
  const result = await readJson<{
    arrays: OmvManagedMdRaid1[];
  }>("/api/appliance/omv/volumes/ext4/candidates", "无法读取 EXT4 候选阵列");
  return result.arrays;
}

export function planOmvExt4Volume(
  desired: OmvExt4VolumeDesiredState,
): Promise<OmvExt4VolumePlan> {
  return postJson(
    "/api/appliance/omv/volumes/ext4/plan",
    desired,
    "无法生成 EXT4 卷创建预览",
  );
}

export function applyOmvExt4Volume(
  desired: OmvExt4VolumeDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvExt4VolumePlan> {
  return postJson(
    "/api/appliance/omv/volumes/ext4/apply",
    { desired, planId },
    "无法创建并挂载 EXT4 卷",
    approvalHeader(approvalToken),
  );
}

export async function fetchOmvZfsPools(): Promise<OmvZfsPool[]> {
  const result = await readJson<{ pools: OmvZfsPool[] }>(
    "/api/appliance/omv/pools/zfs",
    "无法读取可安全导出的 ZFS 存储池",
  );
  return result.pools;
}

export async function fetchOmvZfsMirrorReplacementCandidates(): Promise<
  OmvZfsMirrorReplacementCandidate[]
> {
  const result = await readJson<{
    replacements: OmvZfsMirrorReplacementCandidate[];
  }>(
    "/api/appliance/omv/pools/zfs-mirror/replacement-candidates",
    "无法读取 ZFS 镜像换盘候选",
  );
  return result.replacements;
}

export function planOmvZfsMirrorReplace(
  desired: OmvZfsMirrorReplaceDesiredState,
): Promise<OmvZfsMirrorReplacePlan> {
  return postJson(
    "/api/appliance/omv/pools/zfs-mirror/replace/plan",
    desired,
    "无法生成 ZFS 镜像换盘预览",
  );
}

export function applyOmvZfsMirrorReplace(
  desired: OmvZfsMirrorReplaceDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvZfsMirrorReplacePlan> {
  return postJson(
    "/api/appliance/omv/pools/zfs-mirror/replace/apply",
    { desired, planId },
    "无法启动 ZFS 镜像换盘",
    approvalHeader(approvalToken),
  );
}

export async function fetchOmvZfsImportCandidates(): Promise<
  OmvZfsImportCandidate[]
> {
  const result = await readJson<{ pools: OmvZfsImportCandidate[] }>(
    "/api/appliance/omv/pools/zfs/import-candidates",
    "无法读取可安全导入的 ZFS 存储池",
  );
  return result.pools;
}

export function planOmvZfsPoolExport(
  desired: OmvZfsPoolExportDesiredState,
): Promise<OmvZfsPoolExportPlan> {
  return postJson(
    "/api/appliance/omv/pools/zfs/export/plan",
    desired,
    "无法生成 ZFS 存储池导出预览",
  );
}

export function applyOmvZfsPoolExport(
  desired: OmvZfsPoolExportDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvZfsPoolExportPlan> {
  return postJson(
    "/api/appliance/omv/pools/zfs/export/apply",
    { desired, planId },
    "无法安全导出 ZFS 存储池",
    approvalHeader(approvalToken),
  );
}

export function planOmvZfsPoolImport(
  desired: OmvZfsPoolImportDesiredState,
): Promise<OmvZfsPoolImportPlan> {
  return postJson(
    "/api/appliance/omv/pools/zfs/import/plan",
    desired,
    "无法生成 ZFS 存储池导入预览",
  );
}

export function applyOmvZfsPoolImport(
  desired: OmvZfsPoolImportDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvZfsPoolImportPlan> {
  return postJson(
    "/api/appliance/omv/pools/zfs/import/apply",
    { desired, planId },
    "无法安全导入 ZFS 存储池",
    approvalHeader(approvalToken),
  );
}

export async function fetchOmvZfsMaintenance(): Promise<
  OmvZfsMaintenancePool[]
> {
  const result = await readJson<{ pools: OmvZfsMaintenancePool[] }>(
    "/api/appliance/omv/pools/zfs/maintenance",
    "无法读取 ZFS 校验与重建状态",
  );
  return result.pools;
}

export function planOmvZfsScrub(
  desired: OmvZfsScrubDesiredState,
): Promise<OmvZfsScrubPlan> {
  return postJson(
    "/api/appliance/omv/pools/zfs/scrub/plan",
    desired,
    "无法生成 ZFS 校验预览",
  );
}

export function applyOmvZfsScrub(
  desired: OmvZfsScrubDesiredState,
  planId: string,
  approvalToken: string,
): Promise<OmvZfsScrubPlan> {
  return postJson(
    "/api/appliance/omv/pools/zfs/scrub/apply",
    { desired, planId },
    "无法启动 ZFS 校验",
    approvalHeader(approvalToken),
  );
}
