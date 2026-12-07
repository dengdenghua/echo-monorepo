import type { OmvSharePrivilege, OmvStatus } from "@/appliance/omv";

export const GIB_BYTES = 1024 ** 3;
export const MAX_SAFE_QUOTA_GIB = Math.floor(Number.MAX_SAFE_INTEGER / GIB_BYTES);
export const PORTABLE_SHARE_NAME = /^(?!\.)(?!.*\.$)[A-Za-z0-9._-]{1,64}$/;
export const ACCOUNT_NAME = /^[a-z][a-z0-9_-]{0,31}$/;
export const RESERVED_ACCOUNT_NAMES = new Set([
  "adm",
  "admin",
  "daemon",
  "docker",
  "echo",
  "echo-omv",
  "nobody",
  "openmediavault",
  "root",
  "ssh",
  "sudo",
  "users",
  "www-data",
]);

export function sharingUnavailableGuidance(status: OmvStatus | null) {
  const probe = status?.probeEvidence?.find(
    (entry) => !["ok", "not-applicable"].includes(entry.state),
  );
  if (probe?.source === "block-devices") {
    return probe.state === "empty"
      ? "未发现可用物理磁盘。请先在“存储健康”确认磁盘连接或虚拟机磁盘映射，再刷新此页。"
      : "未能完成磁盘枚举。请先在“存储健康”检查设备读取权限和磁盘映射，再刷新此页。";
  }
  if (probe?.source === "filesystems") {
    return "未能读取可写卷。请先在“存储健康”检查卷挂载状态和读取权限，再刷新此页。";
  }
  return "当前主机尚未提供共享管理所需的 Linux 存储能力。请先在“存储健康”完成磁盘与卷检查，再刷新此页。";
}

export function validFamilyAccountName(value: string) {
  return (
    ACCOUNT_NAME.test(value) &&
    !RESERVED_ACCOUNT_NAMES.has(value) &&
    !value.startsWith("echo-")
  );
}

export const permissionLabel: Record<OmvSharePrivilege["permission"], string> = {
  inherit: "未单独设置",
  none: "禁止访问",
  read: "只读",
  readWrite: "读写",
};

export const smbFieldLabel: Record<string, string> = {
  enabled: "启用规则",
  readOnly: "只读访问",
  browseable: "网络中可发现",
  recycleBin: "回收站",
  comment: "备注",
};

export const smbBooleanFields: Array<{
  field: "enabled" | "readOnly" | "browseable" | "recycleBin";
  label: string;
}> = [
  { field: "enabled", label: "启用规则" },
  { field: "readOnly", label: "只读访问" },
  { field: "browseable", label: "网络中可发现" },
  { field: "recycleBin", label: "启用回收站" },
];

export const nfsFieldLabel: Record<string, string> = {
  readOnly: "只读访问",
  comment: "备注",
};

export function planValue(value: boolean | string | number | null) {
  if (value === null) return "未配置";
  if (typeof value === "boolean") return value ? "开启" : "关闭";
  if (typeof value === "number") return quotaLimitLabel(value);
  return value || "空";
}

export function quotaLimitLabel(bytes: number) {
  if (bytes === 0) return "不限制";
  if (bytes % GIB_BYTES === 0) return `${bytes / GIB_BYTES} GiB`;
  return `${bytes.toLocaleString("zh-CN")} 字节`;
}
