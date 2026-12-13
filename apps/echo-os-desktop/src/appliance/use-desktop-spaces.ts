import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { actorScopedStorageKey } from "@/core/auth/scoped-storage";

export interface DesktopSpace {
  id: string;
  name: string;
}

export const DEFAULT_SPACE_ID = "space-1";
export const MAX_DESKTOP_SPACES = 6;

const STORAGE_PREFIX = "echo-desktop-spaces";

interface PersistedDesktopSpacesState {
  version: 1;
  activeSpaceId: string;
  spaces: DesktopSpace[];
  windowSpaceMap: Record<string, string>;
}

const DEFAULT_PERSISTED_STATE: PersistedDesktopSpacesState = {
  version: 1,
  activeSpaceId: DEFAULT_SPACE_ID,
  spaces: [{ id: DEFAULT_SPACE_ID, name: "桌面 1" }],
  windowSpaceMap: {},
};

function sanitizeSpacesState(
  raw: Partial<PersistedDesktopSpacesState> | null | undefined,
): PersistedDesktopSpacesState {
  const validSpaces = Array.isArray(raw?.spaces)
    ? raw.spaces
        .filter(
          (item): item is DesktopSpace =>
            Boolean(item) &&
            typeof item.id === "string" &&
            item.id.trim().length > 0 &&
            typeof item.name === "string" &&
            item.name.trim().length > 0,
        )
        .slice(0, MAX_DESKTOP_SPACES)
    : [];
  const spaces =
    validSpaces.length > 0 ? validSpaces : DEFAULT_PERSISTED_STATE.spaces;
  const validIds = new Set(spaces.map((s) => s.id));
  const activeSpaceId =
    raw?.activeSpaceId && validIds.has(raw.activeSpaceId)
      ? raw.activeSpaceId
      : spaces[0]!.id;
  const windowSpaceMap: Record<string, string> = {};
  if (raw?.windowSpaceMap && typeof raw.windowSpaceMap === "object") {
    for (const [winId, spaceId] of Object.entries(raw.windowSpaceMap)) {
      if (typeof spaceId === "string" && validIds.has(spaceId)) {
        windowSpaceMap[winId] = spaceId;
      }
    }
  }
  return {
    version: 1,
    activeSpaceId,
    spaces,
    windowSpaceMap,
  };
}

function readPersistedSpaces(actor: string): PersistedDesktopSpacesState {
  if (typeof window === "undefined") return DEFAULT_PERSISTED_STATE;
  try {
    const raw = window.localStorage.getItem(
      actorScopedStorageKey(STORAGE_PREFIX, actor),
    );
    if (!raw) return DEFAULT_PERSISTED_STATE;
    return sanitizeSpacesState(JSON.parse(raw) as PersistedDesktopSpacesState);
  } catch {
    return DEFAULT_PERSISTED_STATE;
  }
}

export function useDesktopSpaces(actor: string) {
  const [state, setState] = useState<PersistedDesktopSpacesState>(() =>
    readPersistedSpaces(actor),
  );
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    const loaded = readPersistedSpaces(actor);
    stateRef.current = loaded;
    setState(loaded);
  }, [actor]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(
        actorScopedStorageKey(STORAGE_PREFIX, actor),
        JSON.stringify(state),
      );
    } catch {
      // 存储受限时忽略持久化错误
    }
  }, [actor, state]);

  const activeSpace = useMemo(
    () =>
      state.spaces.find((s) => s.id === state.activeSpaceId) ??
      state.spaces[0]!,
    [state.activeSpaceId, state.spaces],
  );

  const switchSpace = useCallback((spaceId: string) => {
    setState((prev) => {
      if (prev.activeSpaceId === spaceId) return prev;
      if (!prev.spaces.some((s) => s.id === spaceId)) return prev;
      return { ...prev, activeSpaceId: spaceId };
    });
  }, []);

  const createSpace = useCallback((name?: string): DesktopSpace | null => {
    const cur = stateRef.current;
    if (cur.spaces.length >= MAX_DESKTOP_SPACES) return null;
    let nextIdx = cur.spaces.length + 1;
    const existingIds = new Set(cur.spaces.map((s) => s.id));
    while (existingIds.has(`space-${nextIdx}`)) {
      nextIdx += 1;
    }
    const nextSpace: DesktopSpace = {
      id: `space-${nextIdx}`,
      name: name?.trim() || `桌面 ${nextIdx}`,
    };
    const nextState: PersistedDesktopSpacesState = {
      ...cur,
      spaces: [...cur.spaces, nextSpace],
      activeSpaceId: nextSpace.id,
    };
    stateRef.current = nextState;
    setState(nextState);
    return nextSpace;
  }, []);

  const renameSpace = useCallback((spaceId: string, name: string) => {
    const clean = name.trim();
    if (!clean) return;
    setState((prev) => ({
      ...prev,
      spaces: prev.spaces.map((s) =>
        s.id === spaceId ? { ...s, name: clean } : s,
      ),
    }));
  }, []);

  const deleteSpace = useCallback((spaceId: string) => {
    setState((prev) => {
      if (prev.spaces.length <= 1) return prev;
      const remaining = prev.spaces.filter((s) => s.id !== spaceId);
      if (remaining.length === prev.spaces.length) return prev;
      const fallbackId = remaining[0]!.id;
      const nextMap: Record<string, string> = {};
      for (const [winId, mapped] of Object.entries(prev.windowSpaceMap)) {
        nextMap[winId] = mapped === spaceId ? fallbackId : mapped;
      }
      return {
        ...prev,
        spaces: remaining,
        activeSpaceId:
          prev.activeSpaceId === spaceId ? fallbackId : prev.activeSpaceId,
        windowSpaceMap: nextMap,
      };
    });
  }, []);

  const assignWindowToSpace = useCallback(
    (windowId: string, spaceId?: string) => {
      setState((prev) => {
        if (prev.windowSpaceMap[windowId]) return prev;
        const target =
          spaceId && prev.spaces.some((s) => s.id === spaceId)
            ? spaceId
            : prev.activeSpaceId;
        return {
          ...prev,
          windowSpaceMap: { ...prev.windowSpaceMap, [windowId]: target },
        };
      });
    },
    [],
  );

  const moveWindowToSpace = useCallback(
    (windowId: string, targetSpaceId: string) => {
      setState((prev) => {
        if (!prev.spaces.some((s) => s.id === targetSpaceId)) return prev;
        if (prev.windowSpaceMap[windowId] === targetSpaceId) return prev;
        return {
          ...prev,
          windowSpaceMap: { ...prev.windowSpaceMap, [windowId]: targetSpaceId },
        };
      });
    },
    [],
  );

  const pruneWindowSpaceMap = useCallback((activeWindowIds: readonly string[]) => {
    const keep = new Set(activeWindowIds);
    setState((prev) => {
      const entries = Object.entries(prev.windowSpaceMap);
      if (entries.every(([winId]) => keep.has(winId))) return prev;
      const nextMap: Record<string, string> = {};
      for (const [winId, sid] of entries) {
        if (keep.has(winId)) nextMap[winId] = sid;
      }
      return { ...prev, windowSpaceMap: nextMap };
    });
  }, []);

  const spaceForWindow = useCallback(
    (windowId: string): string => {
      const mapped = state.windowSpaceMap[windowId];
      if (mapped && state.spaces.some((s) => s.id === mapped)) {
        return mapped;
      }
      return state.spaces[0]!.id;
    },
    [state.spaces, state.windowSpaceMap],
  );

  const windowCountInSpace = useCallback(
    (spaceId: string, windowIds: readonly string[]): number => {
      let count = 0;
      for (const winId of windowIds) {
        if (spaceForWindow(winId) === spaceId) count += 1;
      }
      return count;
    },
    [spaceForWindow],
  );

  return useMemo(
    () => ({
      spaces: state.spaces,
      activeSpaceId: activeSpace.id,
      activeSpace,
      windowSpaceMap: state.windowSpaceMap,
      switchSpace,
      createSpace,
      renameSpace,
      deleteSpace,
      assignWindowToSpace,
      moveWindowToSpace,
      pruneWindowSpaceMap,
      spaceForWindow,
      windowCountInSpace,
    }),
    [
      activeSpace,
      assignWindowToSpace,
      createSpace,
      deleteSpace,
      moveWindowToSpace,
      pruneWindowSpaceMap,
      renameSpace,
      spaceForWindow,
      state.spaces,
      state.windowSpaceMap,
      switchSpace,
      windowCountInSpace,
    ],
  );
}
