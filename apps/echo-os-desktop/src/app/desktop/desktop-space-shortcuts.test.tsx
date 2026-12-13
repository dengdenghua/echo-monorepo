import { act, fireEvent, renderHook } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as AgentWorkspace from "@/appliance/agent-workspace";
import { computeWindowPresetGeometry, WINDOW_TILE_EVENT } from "@/appliance/app-window";
import { useDesktopWindowActions } from "./use-desktop-window-actions";
import { useDesktopShortcuts } from "./use-desktop-shortcuts";

vi.mock("@/appliance/agent-workspace", async (importOriginal) => ({
  ...await importOriginal<typeof AgentWorkspace>(),
  loadAgentWorkspaceConfig: vi.fn(),
}));
vi.mock("@/appliance/desktop-audio-feedback", () => ({ playSystemSound: vi.fn() }));
vi.mock("@/appliance/embedded-agent-workspace", () => ({ EmbeddedAgentWorkspace: () => null }));

const desktop = {
  actor: "local",
  desktopMode: "workspace" as const,
  setDesktopMode: vi.fn(),
  setFocusMode: vi.fn(),
  authLoading: false,
  authError: null,
  authStatusEnabled: false,
  isAuthenticated: false,
  trashCount: 0,
};

function mountDesktop() {
  const { result } = renderHook(() => {
    const actions = useDesktopWindowActions(desktop);
    const shortcuts = useDesktopShortcuts({
      ...actions,
      desktopMode: desktop.desktopMode,
      spotlightOpen: false,
      setOverlay: vi.fn(),
      closeTransient: vi.fn(),
      openSpotlight: vi.fn(),
      toggleFocusMode: vi.fn(),
      lockScreen: vi.fn(),
      onSwitchSpaceByIndex(index) {
        const target = actions.desktopSpaces.spaces[index];
        if (target) actions.desktopSpaces.switchSpace(target.id);
      },
    });
    return { ...actions, ...shortcuts };
  }, { wrapper: MemoryRouter });
  return result;
}

const closeFocused = () => fireEvent.keyDown(window, { altKey: true, code: "KeyW", key: "w" });
const switchTo = (index: number) =>
  fireEvent.keyDown(window, { ctrlKey: true, shiftKey: true, code: `Digit${index}` });
const app = (id: string) => ({ id, title: id, url: "/" + id });

describe("desktop keyboard focus across spaces", () => {
  beforeEach(() => window.localStorage.clear());

  it("never closes, minimizes or tiles the previous desktop from an empty space", () => {
    const state = mountDesktop();
    act(() => state.current.setFileManagerOpen(true));
    act(() => { state.current.desktopSpaces.createSpace(); });
    switchTo(1);
    expect(state.current.focusedWin).toBe("system:files");
    switchTo(2);
    expect(state.current.focusedWin).toBeNull();
    expect(state.current.hasForegroundWindow).toBe(false);
    const tile = vi.fn();
    window.addEventListener(WINDOW_TILE_EVENT, tile);
    try {
      fireEvent.keyDown(window, { altKey: true, key: "ArrowLeft" });
      fireEvent.keyDown(window, { altKey: true, key: "ArrowDown" });
      closeFocused();
      expect(tile).not.toHaveBeenCalled();
      expect(state.current.minimized.size).toBe(0);
      expect(state.current.fileManagerOpen).toBe(true);
      switchTo(1);
      closeFocused();
      expect(state.current.fileManagerOpen).toBe(false);
    } finally {
      window.removeEventListener(WINDOW_TILE_EVENT, tile);
    }
  });

  it("closes the top visible window and skips minimized windows in that space", () => {
    const state = mountDesktop();
    act(() => {
      state.current.openWindow(app("a"));
      state.current.openWindow(app("b"));
      state.current.openWindow(app("c"));
      state.current.minimizeWindow("b");
    });
    act(() => { state.current.desktopSpaces.createSpace(); });
    act(() => state.current.openWindow(app("d")));
    switchTo(1);
    expect(state.current.focusedWin).toBe("c");
    closeFocused();
    expect(state.current.focusedWin).toBe("a");
    closeFocused();
    expect(state.current.focusedWin).toBeNull();
    closeFocused();
    expect(state.current.windows.map((win) => win.id)).toEqual(["b", "d"]);
    switchTo(2);
    expect(state.current.focusedWin).toBe("d");
  });

  it("keeps a split pair inside its space after moving the front window", () => {
    const state = mountDesktop();
    act(() => {
      state.current.openWindow(app("left"), computeWindowPresetGeometry("left"));
      state.current.openWindow(app("right"), computeWindowPresetGeometry("right"));
    });
    expect(state.current.pairedSplitWindows).not.toBeNull();
    act(() => { state.current.desktopSpaces.createSpace(); });
    expect(state.current.pairedSplitWindows).toBeNull();
    const second = state.current.desktopSpaces.activeSpaceId;
    switchTo(1);
    act(() => state.current.desktopSpaces.moveWindowToSpace("right", second));
    expect(state.current.pairedSplitWindows).toBeNull();
    expect(state.current.focusedWin).toBe("left");
    fireEvent.keyDown(window, { altKey: true, code: "Tab" });
    fireEvent.keyUp(window, { key: "Alt" });
    expect(state.current.desktopSpaces.activeSpaceId).toBe(second);
    expect(state.current.focusedWin).toBe("right");
  });
});
