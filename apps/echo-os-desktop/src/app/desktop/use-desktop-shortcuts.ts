import { useCallback, useEffect, useState, type MutableRefObject } from "react";
import type { DesktopWindow } from "@/appliance/app-window";
import { dispatchWindowTile } from "@/appliance/app-window";
import type { WindowGeometry } from "@/appliance/use-desktop-windows";
import type { DesktopMode } from "@/appliance/intent-desktop-surface";
import type { DesktopOverlayKey } from "@/appliance/use-desktop-overlays";
import {
  systemAppForWindow,
  type SystemAppId,
} from "@/appliance/system-app-window";
import type { WindowSwitcherItem } from "@/appliance/window-switcher-hud";
import { playSystemSound } from "@/appliance/desktop-audio-feedback";

export function useDesktopShortcuts({
  desktopMode,
  windows,
  minimized,
  focusedWin,
  geometries,
  spotlightOpen,
  setOverlay,
  closeTransient,
  openSpotlight,
  toggleFocusMode,
  lockScreen,
  restoreWindow,
  minimizeWindow,
  closeWindow,
  closeSystemAppRef,
  buildWindowSwitcherItems,
}: {
  desktopMode: DesktopMode;
  windows: readonly DesktopWindow[];
  minimized: ReadonlySet<string>;
  focusedWin: string | null;
  geometries: Record<string, WindowGeometry> | undefined;
  spotlightOpen: boolean;
  setOverlay: (name: DesktopOverlayKey, value: boolean) => void;
  closeTransient: () => void;
  openSpotlight: () => void;
  toggleFocusMode: () => void;
  lockScreen: () => Promise<void> | void;
  restoreWindow: (id: string) => void;
  minimizeWindow: (id: string) => void;
  closeWindow: (id: string) => void;
  closeSystemAppRef: MutableRefObject<(app: SystemAppId) => void>;
  buildWindowSwitcherItems: () => WindowSwitcherItem[];
}) {
  const [missionControlOpen, setMissionControlOpen] = useState(false);
  const [switcherState, setSwitcherState] = useState<{
    open: boolean;
    items: WindowSwitcherItem[];
    selectedIndex: number;
  }>({
    open: false,
    items: [],
    selectedIndex: 0,
  });

  // 触控板多指捏合 (Pinch) 与两指滚动快速唤起调度中心
  const handleDesktopWheel = useCallback(
    (e: React.WheelEvent<HTMLElement>) => {
      if ((e.target as HTMLElement).closest("[data-desktop-interactive]"))
        return;
      if (e.ctrlKey) {
        if (e.deltaY < -12 && !missionControlOpen) {
          setMissionControlOpen(true);
          playSystemSound("whoosh");
        } else if (e.deltaY > 12 && missionControlOpen) {
          setMissionControlOpen(false);
          playSystemSound("whoosh");
        }
      }
    },
    [missionControlOpen],
  );

  useEffect(() => {
    const onCommandPalette = () => {
      if (spotlightOpen) {
        setOverlay("spotlight", false);
      } else {
        openSpotlight();
      }
    };
    window.addEventListener("echo:command-palette", onCommandPalette);
    return () =>
      window.removeEventListener("echo:command-palette", onCommandPalette);
  }, [openSpotlight, setOverlay, spotlightOpen]);

  useEffect(() => {
    if (!switcherState.open) return;
    const commitSwitcher = () => {
      const selected = switcherState.items[switcherState.selectedIndex];
      setSwitcherState({ open: false, items: [], selectedIndex: 0 });
      if (selected) {
        restoreWindow(selected.id);
        playSystemSound("snap");
      }
    };
    const onKeyUp = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Alt") {
        commitSwitcher();
      }
    };
    const onBlur = () => {
      setSwitcherState({ open: false, items: [], selectedIndex: 0 });
    };
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [restoreWindow, switcherState]);

  useEffect(() => {
    const onSystemShortcut = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (switcherState.open) {
        const len = switcherState.items.length;
        if (
          event.code === "Tab" ||
          event.key === "ArrowRight" ||
          event.key === "ArrowLeft"
        ) {
          event.preventDefault();
          if (len === 0) return;
          const step = event.shiftKey || event.key === "ArrowLeft" ? -1 : 1;
          setSwitcherState((prev) => ({
            ...prev,
            selectedIndex:
              (prev.selectedIndex + step + prev.items.length) %
              prev.items.length,
          }));
          return;
        }
        if (event.key === "Enter") {
          event.preventDefault();
          const selected = switcherState.items[switcherState.selectedIndex];
          setSwitcherState({ open: false, items: [], selectedIndex: 0 });
          if (selected) {
            restoreWindow(selected.id);
            playSystemSound("snap");
          }
          return;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          setSwitcherState({ open: false, items: [], selectedIndex: 0 });
          return;
        }
      }
      if (
        document.querySelector(
          '[role="dialog"][data-state="open"], [aria-modal="true"]',
        )
      )
        return;
      const targetEl = event.target as HTMLElement | null;
      const isEditableTarget = Boolean(
        targetEl &&
          (targetEl.tagName === "INPUT" ||
            targetEl.tagName === "TEXTAREA" ||
            targetEl.tagName === "SELECT" ||
            targetEl.isContentEditable),
      );
      if (
        (event.ctrlKey || event.metaKey) &&
        event.altKey &&
        !event.shiftKey &&
        !isEditableTarget &&
        desktopMode === "workspace" &&
        focusedWin
      ) {
        const quadMap: Record<string, Parameters<typeof dispatchWindowTile>[1]> = {
          ArrowLeft: "left",
          ArrowRight: "right",
          ArrowUp: "top",
          ArrowDown: "bottom",
          KeyU: "top-left",
          KeyI: "top-right",
          KeyJ: "bottom-left",
          KeyK: "bottom-right",
          KeyC: "center",
          Enter: "maximize",
        };
        const mode = quadMap[event.code] ?? quadMap[event.key];
        if (mode) {
          event.preventDefault();
          dispatchWindowTile(focusedWin, mode);
          playSystemSound("snap");
          return;
        }
      }
      if (
        event.altKey &&
        event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        event.code === "KeyF"
      ) {
        event.preventDefault();
        toggleFocusMode();
        return;
      }
      if (
        event.altKey &&
        event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !isEditableTarget &&
        focusedWin
      ) {
        const shiftTileMap: Record<
          string,
          Parameters<typeof dispatchWindowTile>[1]
        > = {
          ArrowLeft: "left",
          ArrowRight: "right",
          ArrowUp: "maximize",
          ArrowDown: "center",
        };
        const mode = shiftTileMap[event.code] ?? shiftTileMap[event.key];
        if (mode) {
          event.preventDefault();
          dispatchWindowTile(focusedWin, mode);
          playSystemSound("snap");
          return;
        }
      }
      if (
        event.altKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        event.code === "Tab" &&
        windows.length > 0
      ) {
        event.preventDefault();
        const items = buildWindowSwitcherItems();
        if (items.length > 0) {
          const initialIndex =
            items.length > 1 ? (event.shiftKey ? items.length - 1 : 1) : 0;
          setSwitcherState({
            open: true,
            items,
            selectedIndex: initialIndex,
          });
        }
        return;
      }
      if (
        event.altKey &&
        !event.shiftKey &&
        !event.ctrlKey &&
        !event.metaKey &&
        !isEditableTarget &&
        desktopMode === "workspace" &&
        focusedWin
      ) {
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          dispatchWindowTile(focusedWin, "left");
          playSystemSound("snap");
          return;
        }
        if (event.key === "ArrowRight") {
          event.preventDefault();
          dispatchWindowTile(focusedWin, "right");
          playSystemSound("snap");
          return;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          dispatchWindowTile(focusedWin, "maximize");
          playSystemSound("snap");
          return;
        }
        if (event.key === "ArrowDown") {
          event.preventDefault();
          if (geometries?.[focusedWin]?.maximized) {
            dispatchWindowTile(focusedWin, "restore");
            playSystemSound("snap");
          } else {
            minimizeWindow(focusedWin);
            playSystemSound("whoosh");
          }
          return;
        }
        if (event.code === "KeyW") {
          event.preventDefault();
          const sys = systemAppForWindow(focusedWin);
          if (sys) closeSystemAppRef.current(sys);
          else closeWindow(focusedWin);
          playSystemSound("toggle");
          return;
        }
      }
      if ((event.metaKey || event.ctrlKey) && event.code === "Space") {
        event.preventDefault();
        if (spotlightOpen) setOverlay("spotlight", false);
        else openSpotlight();
        return;
      }
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.code === "KeyK"
      ) {
        event.preventDefault();
        if (spotlightOpen) {
          setOverlay("spotlight", false);
          return;
        }
        const hasCoveringWindow =
          desktopMode === "workspace" &&
          windows.some((win) => !minimized.has(win.id));
        const intentInput = document.querySelector<HTMLElement>(
          '[data-testid="desktop-intent-input"]',
        );
        if (
          !hasCoveringWindow &&
          intentInput &&
          document.activeElement !== intentInput
        ) {
          intentInput.focus();
          return;
        }
        openSpotlight();
        return;
      }
      if (
        event.ctrlKey &&
        (event.metaKey || event.altKey) &&
        event.code === "KeyQ"
      ) {
        event.preventDefault();
        void lockScreen();
        return;
      }
      if (event.key === "F3" || (event.ctrlKey && event.key === "ArrowUp")) {
        event.preventDefault();
        setMissionControlOpen((prev) => !prev);
        return;
      }
      if (event.key !== "Escape") return;
      setMissionControlOpen(false);
      closeTransient();
    };
    window.addEventListener("keydown", onSystemShortcut);
    return () => window.removeEventListener("keydown", onSystemShortcut);
  }, [
    buildWindowSwitcherItems,
    closeSystemAppRef,
    closeTransient,
    closeWindow,
    desktopMode,
    focusedWin,
    geometries,
    lockScreen,
    minimizeWindow,
    minimized,
    openSpotlight,
    restoreWindow,
    setOverlay,
    spotlightOpen,
    switcherState,
    toggleFocusMode,
    windows,
  ]);

  return {
    missionControlOpen,
    setMissionControlOpen,
    switcherState,
    setSwitcherState,
    handleDesktopWheel,
  };
}
