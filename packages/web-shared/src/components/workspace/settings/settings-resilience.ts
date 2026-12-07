import { settingsPagesCopy } from "@/core/i18n/locales/settings-pages";

export function resolvePricingAccountLabel({
  profileName,
  userName,
  userEmail,
  fallback,
}: {
  profileName?: string | null;
  userName?: string | null;
  userEmail?: string | null;
  fallback: string;
}): string | null {
  return (
    profileName?.trim() || userName?.trim() || userEmail?.trim() || fallback
  );
}

export function getMemoryLoadErrorCopy(locale?: string | null): string {
  return settingsPagesCopy(locale || "en-US").resilience.memoryLoadError;
}

export function isSupportedMcpUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      Boolean(url.hostname)
    );
  } catch {
    return false;
  }
}

export type AiModeDevice =
  | string
  | {
      has_local_model?: boolean;
      has_gpu?: boolean;
      ram_gb?: number;
      cpu_count?: number;
      cloud_reachable?: boolean;
      notes?: string[];
    }
  | null
  | undefined;

export function formatAiModeDevice(
  device: AiModeDevice,
  locale?: string | null,
): string {
  if (typeof device === "string") return device.trim();
  if (!device || typeof device !== "object") return "";

  const copy = settingsPagesCopy(locale || "en-US").resilience;
  const parts: string[] = [];
  if (typeof device.ram_gb === "number" && device.ram_gb > 0)
    parts.push(`${device.ram_gb} GB RAM`);
  if (typeof device.cpu_count === "number" && device.cpu_count > 0)
    parts.push(`${device.cpu_count} CPU`);
  if (device.has_gpu) parts.push("GPU");
  if (device.has_local_model) parts.push(copy.deviceLocal);
  if (typeof device.cloud_reachable === "boolean") {
    parts.push(device.cloud_reachable ? copy.deviceCloud : copy.deviceOffline);
  }
  return parts.join(" · ");
}
