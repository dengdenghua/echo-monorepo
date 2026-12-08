import type { LinkedDevice } from "@/appliance/device-link";
import type {
  DeviceSyncDevice,
  DeviceSyncScope,
} from "@/appliance/device-sync";

export type DeviceLinkSection = "devices" | "pair" | "sync" | "remote";

export type PendingAction =
  | { kind: "enable" }
  | { kind: "disable" }
  | { kind: "pair" }
  | {
      kind: "sync";
      device: DeviceSyncDevice;
      scope: DeviceSyncScope;
      enabled: boolean;
    }
  | { kind: "revoke"; device: LinkedDevice };

export function timeLabel(value: number | null): string {
  if (!value) return "尚无记录";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value * 1_000));
}

export function deviceName(device: LinkedDevice): string {
  return [device.brand, device.model].filter(Boolean).join(" ") || device.id;
}

export function bytesLabel(value: number): string {
  if (!value) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const order = Math.min(
    Math.floor(Math.log(value) / Math.log(1024)),
    units.length - 1,
  );
  return `${(value / 1024 ** order).toFixed(order > 1 ? 1 : 0)} ${units[order]}`;
}
