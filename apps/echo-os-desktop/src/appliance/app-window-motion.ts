import { useCallback, useEffect, useRef, type MutableRefObject } from "react";
import {
  calculateLiquidGlassMotion,
  emitLiquidGlassMotion,
  type LiquidGlassMotionSample,
} from "@/appliance/liquid-glass-motion";
import type { Rect } from "./app-window-geometry";
import type { WindowGeometry } from "./use-desktop-windows";

export function useWindowMotion({
  windowRef,
  rectRef,
  maximizedRef,
  onGeometryChangeRef,
  dragRef,
  setRect,
}: {
  windowRef: MutableRefObject<HTMLDivElement | null>;
  rectRef: MutableRefObject<Rect>;
  maximizedRef: MutableRefObject<boolean>;
  onGeometryChangeRef: MutableRefObject<
    ((geometry: WindowGeometry) => void) | undefined
  >;
  dragRef: MutableRefObject<{
    mode: "move" | "resize";
    startX: number;
    startY: number;
    orig: Rect;
  } | null>;
  setRect: React.Dispatch<React.SetStateAction<Rect>>;
}) {
  const rectFrame = useRef<number | null>(null);
  const pendingRect = useRef<Rect | null>(null);
  const motionPoint = useRef({ x: 0, y: 0, time: 0 });
  const lastMotion = useRef<LiquidGlassMotionSample>({
    x: 0,
    y: 0,
    energy: 0,
    settleMs: 0,
  });

  const queueRect = useCallback(
    (next: Rect) => {
      pendingRect.current = next;
      if (rectFrame.current !== null) return;
      rectFrame.current = window.requestAnimationFrame(() => {
        if (pendingRect.current) setRect(pendingRect.current);
        pendingRect.current = null;
        rectFrame.current = null;
      });
    },
    [setRect],
  );

  const beginWindowMotion = useCallback(
    (x: number, y: number, mode: "move" | "resize", time: number) => {
      motionPoint.current = { x, y, time };
      const element = windowRef.current;
      if (!element) return;
      element.dataset.windowDragging = mode;
      element.style.setProperty("--window-tilt-x", "0deg");
      element.style.setProperty("--window-tilt-y", "0deg");
    },
    [windowRef],
  );

  const updateWindowMotion = useCallback(
    (x: number, y: number, mode: "move" | "resize", time: number) => {
      const previous = motionPoint.current;
      const motion = calculateLiquidGlassMotion(
        x - previous.x,
        y - previous.y,
        time - previous.time,
      );
      motionPoint.current = { x, y, time };
      lastMotion.current = motion;
      const element = windowRef.current;
      if (element) {
        const tiltScale = mode === "move" ? 0.62 : 0;
        element.style.setProperty(
          "--window-tilt-x",
          `${(-motion.y * tiltScale).toFixed(3)}deg`,
        );
        element.style.setProperty(
          "--window-tilt-y",
          `${(motion.x * tiltScale).toFixed(3)}deg`,
        );
        element.style.setProperty(
          "--liquid-motion-x",
          `${(motion.x * 5.5).toFixed(2)}px`,
        );
        element.style.setProperty(
          "--liquid-motion-y",
          `${(motion.y * 4.5).toFixed(2)}px`,
        );
        element.style.setProperty(
          "--liquid-motion-energy",
          motion.energy.toFixed(3),
        );
      }
      if (motion.energy > 0) {
        emitLiquidGlassMotion({
          source: mode === "move" ? "window-move" : "window-resize",
          ...motion,
          layout: true,
        });
      }
    },
    [windowRef],
  );

  const settleWindowMotion = useCallback(() => {
    if (rectFrame.current !== null) {
      window.cancelAnimationFrame(rectFrame.current);
      rectFrame.current = null;
    }
    let currentRect = rectRef.current;
    if (pendingRect.current) {
      currentRect = pendingRect.current;
      setRect(pendingRect.current);
      pendingRect.current = null;
    }
    const element = windowRef.current;
    if (element) {
      delete element.dataset.windowDragging;
      element.style.setProperty("--window-tilt-x", "0deg");
      element.style.setProperty("--window-tilt-y", "0deg");
      element.style.setProperty("--liquid-motion-x", "0px");
      element.style.setProperty("--liquid-motion-y", "0px");
      element.style.setProperty("--liquid-motion-energy", "0");
    }
    const motion = lastMotion.current;
    emitLiquidGlassMotion({
      source:
        dragRef.current?.mode === "resize" ? "window-resize" : "window-move",
      ...motion,
      settleMs: Math.max(180, motion.settleMs),
      layout: true,
    });
    lastMotion.current = { x: 0, y: 0, energy: 0, settleMs: 0 };
    onGeometryChangeRef.current?.({
      ...currentRect,
      maximized: maximizedRef.current,
    });
  }, [dragRef, maximizedRef, onGeometryChangeRef, rectRef, setRect, windowRef]);

  useEffect(
    () => () => {
      if (rectFrame.current !== null) {
        window.cancelAnimationFrame(rectFrame.current);
      }
    },
    [],
  );

  return {
    queueRect,
    beginWindowMotion,
    updateWindowMotion,
    settleWindowMotion,
  };
}
