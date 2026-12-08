import { useEffect, useRef, useState } from "react";
import { authHeader } from "@/appliance/auth";
import type { LinkedDevice } from "@/appliance/device-link";

export type OrbitTarget = "desktop" | "tv" | "ai";
export type ContextTab = "phone" | "tv" | "hub";
export type DragSource =
  | { kind: "phone"; device: LinkedDevice }
  | { kind: "clipboard" }
  | { kind: "desktop" };

export type NearbyDiscoveredDevice = {
  id: string;
  name: string;
  address?: string;
};

export type PointerDragState = {
  key: string;
  source: DragSource;
  startX: number;
  startY: number;
  dx: number;
  dy: number;
  originX: number;
  originY: number;
  moved: boolean;
};

export const SUPER_DEVICE_PILL_CLASS =
  "inline-flex items-center gap-1 rounded-xl border border-white/25 bg-white/45 px-2.5 py-1 text-[11px] font-medium text-foreground shadow-sm transition hover:bg-white/75 disabled:opacity-45 dark:border-white/10 dark:bg-white/[0.08] dark:hover:bg-white/[0.15] cursor-pointer";

export function formatDeviceTitle(device: LinkedDevice): string {
  return [device.brand, device.model].filter(Boolean).join(" ") || device.id;
}

export function computeOrbitHint(
  draggingSource: DragSource | null,
  dropTarget: OrbitTarget | null,
  castUrlCandidate: string,
): string {
  if (!draggingSource) {
    return "按住球体向中心或目标球磁吸拖拽 · 点击球体切换下方控制";
  }
  if (draggingSource.kind === "phone") {
    const name = formatDeviceTitle(draggingSource.device);
    if (dropTarget === "desktop") return `松手即可：${name} 与电脑开启协同双栏`;
    if (dropTarget === "tv") return `松手即可：${name} 投屏到客厅电视画中画`;
    if (dropTarget === "ai") return `松手即可：将 ${name} 接入 ECHO AI 协同处理`;
    return `拖动中：将 ${name} 拖向目标光球松手即连`;
  }
  if (draggingSource.kind === "clipboard") {
    if (dropTarget === "tv") return "松手即可：将中转站内容甩上客厅电视";
    if (dropTarget === "ai") return "松手即可：将中转站内容交给 ECHO AI";
    return "拖动中：拖往电视或 ECHO AI 光球";
  }
  if (dropTarget === "tv") {
    return castUrlCandidate
      ? "松手即可：将当前网页链接甩到客厅电视"
      : "松手即可：向客厅电视发送桌面提醒";
  }
  return "拖动中：拖到客厅电视即可一键甩屏";
}

export function useNearbyDiscovery(open: boolean, phones: LinkedDevice[]) {
  const [nearbyDevices, setNearbyDevices] = useState<NearbyDiscoveredDevice[]>(
    [],
  );
  const [discoveryScanning, setDiscoveryScanning] = useState(false);
  const phonesRef = useRef(phones);
  phonesRef.current = phones;

  useEffect(() => {
    if (!open) {
      setDiscoveryScanning(false);
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    let activeAbort: AbortController | null = null;
    const poll = () => {
      if (cancelled) return;
      const abort = new AbortController();
      activeAbort = abort;
      fetch("/api/appliance/device-link/discovery", {
        headers: authHeader(),
        signal: abort.signal,
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (cancelled || !data || abort.signal.aborted) return;
          setDiscoveryScanning(Boolean(data.available || data.scanning));
          if (!Array.isArray(data.devices)) return;
          const pairedIds = new Set(phonesRef.current.map((item) => item.id));
          const discovered = (data.devices as NearbyDiscoveredDevice[])
            .filter((item) => item?.id && !pairedIds.has(item.id))
            .slice(0, 2);
          setNearbyDevices(discovered);
        })
        .catch(() => {
          // Silent fallback when discovery is inactive.
        })
        .finally(() => {
          if (!cancelled) {
            timer = window.setTimeout(poll, 3000);
          }
        });
    };
    poll();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      activeAbort?.abort();
    };
  }, [open]);

  return { nearbyDevices, discoveryScanning };
}
