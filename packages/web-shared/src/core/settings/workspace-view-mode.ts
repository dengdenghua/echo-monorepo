import { useCallback, useEffect, useState } from "react";

export const WORKSPACE_FOCUS_VIEW_KEY = "echo:workspace-focus-view";
const FOCUS_VIEW_CHANGE_EVENT = "echo:workspace-focus-view-change";

const FOCUS_HIDDEN_ROUTE_PREFIXES = [
  "/workspace/observability",
  "/workspace/architecture",
  "/workspace/diagnostics",
  "/workspace/design",
] as const;

export function isFocusHiddenRoute(path: string): boolean {
  return FOCUS_HIDDEN_ROUTE_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}

export function readWorkspaceFocusView(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(WORKSPACE_FOCUS_VIEW_KEY) === "focus";
  } catch {
    return false;
  }
}

export function writeWorkspaceFocusView(focus: boolean): void {
  if (typeof window === "undefined") return;
  try {
    if (focus) {
      window.localStorage.setItem(WORKSPACE_FOCUS_VIEW_KEY, "focus");
    } else {
      window.localStorage.removeItem(WORKSPACE_FOCUS_VIEW_KEY);
    }
    window.dispatchEvent(new Event(FOCUS_VIEW_CHANGE_EVENT));
  } catch {
    /* ignore */
  }
}

export function useWorkspaceFocusView() {
  const [focusView, setFocusViewState] = useState<boolean>(readWorkspaceFocusView);

  useEffect(() => {
    const sync = () => setFocusViewState(readWorkspaceFocusView());
    window.addEventListener(FOCUS_VIEW_CHANGE_EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(FOCUS_VIEW_CHANGE_EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const setFocusView = useCallback((next: boolean) => {
    writeWorkspaceFocusView(next);
    setFocusViewState(next);
  }, []);

  const toggleFocusView = useCallback(() => {
    setFocusView(!readWorkspaceFocusView());
  }, [setFocusView]);

  return { focusView, setFocusView, toggleFocusView } as const;
}
