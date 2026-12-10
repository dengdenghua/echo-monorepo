import { isRecord } from "@/core/utils/guards";
export const COMPANION_PORTAL_CHANNEL = "echo:companion-portal";
export const COMPANION_PORTAL_HOST_CLOSED_EVENT =
  "echo:companion-portal-host-closed";

export const PORTAL_TARGET_ATTR = "data-companion-portal-target";
export const PORTAL_LABEL_ATTR = "data-companion-portal-label";
export const PORTAL_FRAME_ATTR = "data-companion-portal-frame";
export const PORTAL_HOVER_ATTR = "data-companion-portal-hover";

export type CompanionPortalPhase = "idle" | "portal-out" | "portal-in";

export interface CompanionPortalRemote {
  targetId: string;
  label: string;
}

export interface CompanionPortalEntryPoint {
  nx: number;
  ny: number;
}

export type CompanionPortalMessage =
  | {
      channel: typeof COMPANION_PORTAL_CHANNEL;
      type: "portal:enter";
      targetId: string;
      transferId: string;
      entryPoint?: CompanionPortalEntryPoint;
      mood?: string;
      label?: string;
    }
  | {
      channel: typeof COMPANION_PORTAL_CHANNEL;
      type: "portal:entered";
      targetId: string;
      transferId: string;
    }
  | {
      channel: typeof COMPANION_PORTAL_CHANNEL;
      type: "portal:recall";
      targetId: string;
      transferId: string;
    }
  | {
      channel: typeof COMPANION_PORTAL_CHANNEL;
      type: "portal:exited";
      targetId: string;
      transferId: string;
    };

export interface PortalTargetInfo {
  targetId: string;
  label: string;
  element: HTMLElement;
  frame: HTMLIFrameElement;
}

export interface PortalDropMatch extends PortalTargetInfo {
  nx: number;
  ny: number;
}

const VALID_PORTAL_TYPES: ReadonlySet<string> = new Set<
  CompanionPortalMessage["type"]
>(["portal:enter", "portal:entered", "portal:recall", "portal:exited"]);

function clampNormalized(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function hasEmbeddedParam(raw: string): boolean {
  if (!raw) return false;
  const queryStart = raw.indexOf("?");
  const queryText = queryStart >= 0 ? raw.slice(queryStart + 1) : raw;
  const params = new URLSearchParams(queryText);
  return params.get("tv_preview") === "1" || params.get("embedded") === "1";
}

export function isEmbeddedCompanionFrame(
  search?: string,
  hash?: string,
): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (window.self !== window.top) return true;
  } catch {
    return true;
  }
  const effectiveSearch = search ?? window.location?.search ?? "";
  const effectiveHash = hash ?? window.location?.hash ?? "";
  return hasEmbeddedParam(effectiveSearch) || hasEmbeddedParam(effectiveHash);
}

export function isTrustedPortalOrigin(
  eventOrigin: string,
  ownOriginOverride?: string,
): boolean {
  if (typeof window === "undefined" && ownOriginOverride === undefined) {
    return false;
  }
  const ownOrigin = ownOriginOverride ?? window.location?.origin ?? "";
  if (!ownOrigin || ownOrigin === "null") {
    return !eventOrigin || eventOrigin === "null";
  }
  return eventOrigin === ownOrigin;
}

export function portalTargetOrigin(): string {
  if (typeof window === "undefined") return "*";
  const ownOrigin = window.location?.origin ?? "";
  return ownOrigin && ownOrigin !== "null" ? ownOrigin : "*";
}

export function isCompanionPortalMessage(
  data: unknown,
): data is CompanionPortalMessage {
  if (!isRecord(data)) return false;
  const obj = data;
  if (obj.channel !== COMPANION_PORTAL_CHANNEL) return false;
  if (typeof obj.type !== "string" || !VALID_PORTAL_TYPES.has(obj.type)) {
    return false;
  }
  if (typeof obj.targetId !== "string" || !obj.targetId) return false;
  if (typeof obj.transferId !== "string" || !obj.transferId) return false;
  return true;
}

export function isPortalElementVisible(el: HTMLElement): boolean {
  if (typeof window === "undefined" || !el.isConnected) return false;
  if (el.closest("[hidden]")) return false;
  if (typeof window.getComputedStyle === "function") {
    const style = window.getComputedStyle(el);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.opacity === "0"
    ) {
      return false;
    }
  }
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

export function listPortalTargets(): PortalTargetInfo[] {
  if (typeof document === "undefined") return [];
  const targets: PortalTargetInfo[] = [];
  const elements = document.querySelectorAll<HTMLElement>(
    `[${PORTAL_TARGET_ATTR}]`,
  );
  for (const element of elements) {
    const targetId = element.getAttribute(PORTAL_TARGET_ATTR)?.trim() || "";
    if (!targetId || !isPortalElementVisible(element)) continue;
    const frame =
      element.querySelector<HTMLIFrameElement>(
        `iframe[${PORTAL_FRAME_ATTR}="${targetId}"]`,
      ) ||
      element.querySelector<HTMLIFrameElement>(`iframe[${PORTAL_FRAME_ATTR}]`);
    if (!frame) continue;
    const label = element.getAttribute(PORTAL_LABEL_ATTR)?.trim() || "工作模式";
    targets.push({ targetId, label, element, frame });
  }
  return targets;
}

export function findPortalDropTarget(
  clientX: number,
  clientY: number,
  marginPx = 28,
): PortalDropMatch | null {
  for (const target of listPortalTargets()) {
    const rect = target.element.getBoundingClientRect();
    if (
      clientX >= rect.left - marginPx &&
      clientX <= rect.right + marginPx &&
      clientY >= rect.top - marginPx &&
      clientY <= rect.bottom + marginPx
    ) {
      const nx = clampNormalized(
        (clientX - rect.left) / Math.max(1, rect.width),
        0.14,
        0.86,
      );
      const ny = clampNormalized(
        (clientY - rect.top) / Math.max(1, rect.height),
        0.18,
        0.82,
      );
      return { ...target, nx, ny };
    }
  }
  return null;
}

export function setPortalHoverTarget(activeElement: HTMLElement | null): void {
  if (typeof document === "undefined") return;
  const hovered = document.querySelectorAll<HTMLElement>(
    `[${PORTAL_HOVER_ATTR}]`,
  );
  for (const el of hovered) {
    if (el !== activeElement) {
      el.removeAttribute(PORTAL_HOVER_ATTR);
    }
  }
  if (activeElement) {
    activeElement.setAttribute(PORTAL_HOVER_ATTR, "true");
  }
}

export function postPortalMessage(
  targetWindow: Window | null | undefined,
  message: CompanionPortalMessage,
): boolean {
  if (!targetWindow || typeof targetWindow.postMessage !== "function")
    return false;
  try {
    targetWindow.postMessage(message, portalTargetOrigin());
    return true;
  } catch {
    return false;
  }
}
