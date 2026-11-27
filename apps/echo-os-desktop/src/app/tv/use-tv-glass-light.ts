import { useEffect, type RefObject } from "react";

export const LIQUID_GLASS_PANEL_SELECTOR =
  ".tv-settings, .tv-conversation, .tv-remote-pair-modal, .tv-confirm, .tv-keyboard, .tv-organize-panel, .tv-store-detail, .tv-cinema-detail-dialog, .tv-cinema-sidebar, .tv-header-end";

function clampPercent(value: number): string {
  const clamped = value < 0 ? 0 : value > 100 ? 100 : value;
  return `${clamped.toFixed(1)}%`;
}

/**
 * Tracks D-Pad focus and pointer movement inside Liquid Glass containers to
 * update `--tv-lg-spot-x` / `--tv-lg-spot-y` without triggering React re-renders.
 */
export function useTVGlassLight(
  shellRef: RefObject<HTMLElement | null>,
  reduceMotion = false,
): void {
  useEffect(() => {
    const shell = shellRef.current;
    if (!shell || typeof window === "undefined") return;
    if (
      reduceMotion ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches
    ) {
      return;
    }

    let rafId = 0;
    let pendingPanel: HTMLElement | null = null;
    let pendingX = 0;
    let pendingY = 0;

    const applySpot = (panel: HTMLElement, xPct: number, yPct: number) => {
      panel.style.setProperty("--tv-lg-spot-x", clampPercent(xPct));
      panel.style.setProperty("--tv-lg-spot-y", clampPercent(yPct));
    };

    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const panel = target.closest<HTMLElement>(LIQUID_GLASS_PANEL_SELECTOR);
      if (!panel) return;
      const panelRect = panel.getBoundingClientRect();
      if (panelRect.width <= 0 || panelRect.height <= 0) return;
      const targetRect = target.getBoundingClientRect();
      const cx =
        ((targetRect.left + targetRect.width * 0.5 - panelRect.left) /
          panelRect.width) *
        100;
      const cy =
        ((targetRect.top + targetRect.height * 0.5 - panelRect.top) /
          panelRect.height) *
        100;
      applySpot(panel, cx, cy);
    };

    const onPointerMove = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      const panel = target.closest<HTMLElement>(LIQUID_GLASS_PANEL_SELECTOR);
      if (!panel) return;
      pendingPanel = panel;
      pendingX = event.clientX;
      pendingY = event.clientY;
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        const activePanel = pendingPanel;
        if (!activePanel) return;
        const rect = activePanel.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        applySpot(
          activePanel,
          ((pendingX - rect.left) / rect.width) * 100,
          ((pendingY - rect.top) / rect.height) * 100,
        );
      });
    };

    shell.addEventListener("focusin", onFocusIn);
    shell.addEventListener("pointermove", onPointerMove, { passive: true });

    return () => {
      shell.removeEventListener("focusin", onFocusIn);
      shell.removeEventListener("pointermove", onPointerMove);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [shellRef, reduceMotion]);
}
