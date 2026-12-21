import { useEffect, useLayoutEffect, useState, type RefObject } from "react";
import type { SearchIcon } from "lucide-react";

export type MacIcon = typeof SearchIcon;

export type MacAppIconState = "default" | "active" | "thinking" | "complete";

export type MacShellApp = {
  id: string;
  name: string;
  subtitle?: string;
  icon: MacIcon;
  gradient: string;
  iconUrl?: string;
  running?: boolean;
  iconState?: MacAppIconState;
  muted?: boolean;
  onOpen: () => void;
};

export type MacSystemAction = "logout" | "suspend" | "restart" | "shutdown";

export function appStatusDescription(app: MacShellApp) {
  if (app.iconState === "thinking") return "正在处理";
  if (app.iconState === "complete") return "已完成";
  return app.running || app.iconState === "active" ? "正在运行" : undefined;
}

export type MacSystemCapabilities = {
  lock: boolean;
  logout: boolean;
  suspend: boolean;
  restart: boolean;
  shutdown: boolean;
};

export type MacLiquidGlassStyle = "crystal" | "softlight";
export type MacLiquidGlassIntensity = "weak" | "balanced" | "strong";

export type OfficeLayoutPreset =
  "coding" | "research" | "org-collab" | "phone-collab" | "focus";

export function isMacOsPlatform(): boolean {
  return (
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad|iPod/i.test(navigator.userAgent)
  );
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** Keep a dismissed menu inert until its CSS exit finishes. Reopening
 * cancels the pending unmount, even when the user changes menus quickly. */
export function useMenuPresence<T extends string>(
  active: T | null,
  panel: RefObject<HTMLDivElement | null>,
) {
  const [last, setLast] = useState(active);
  useLayoutEffect(() => {
    if (active !== null) {
      setLast(active);
      return;
    }
    const exit = panel.current
      ?.getAnimations?.()
      .find(
        (animation) =>
          "animationName" in animation &&
          animation.animationName === "echo-menu-out",
      );
    if (!exit) {
      setLast(null);
      return;
    }
    let cancelled = false;
    const finish = () => {
      if (!cancelled) setLast(null);
    };
    void exit.finished.then(finish, finish);
    return () => {
      cancelled = true;
    };
  }, [active, panel]);
  return active ?? last;
}

/**
 * Modal shell dialogs mark themselves aria-modal, which makes the desktop's
 * global Escape handlers stand down; the dialog then owns Escape itself.
 */
export function useEscapeToClose(active: boolean, onClose: () => void) {
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [active, onClose]);
}
