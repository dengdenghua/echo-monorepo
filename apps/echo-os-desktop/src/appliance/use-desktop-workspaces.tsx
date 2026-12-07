import { useCallback } from "react";
import { normalizeWorkspaceRoute } from "@/core/router/desktop-workspace-route";
import { threadIdForWorkspaceRoute } from "@/core/router/task-workspace-route";
import { uuid } from "@/core/utils/uuid";
import { resolveAgentAppUrl } from "./agent-workspace";
import { EmbeddedAgentWorkspace } from "./embedded-agent-workspace";
import { useDesktopWindows, type WindowGeometry } from "./use-desktop-windows";
import { WorkspaceArtifactRequestContext } from "./workspace-artifact-request";

/** Every desktop entry uses the same task identity and embedded content host. */
export function useDesktopWorkspaces(onActivate?: () => void) {
  const windows = useDesktopWindows();
  const {
    openWindow: createWindow,
    restoreWindow: restore,
    focusWindow: focus,
    reportWindowRoute,
  } = windows;
  const openWindow = useCallback(
    (...args: Parameters<typeof createWindow>) => {
      onActivate?.();
      return createWindow(...args);
    },
    [createWindow, onActivate],
  );
  const restoreWindow = useCallback(
    (...args: Parameters<typeof restore>) => {
      onActivate?.();
      return restore(...args);
    },
    [restore, onActivate],
  );
  const focusWindow = useCallback(
    (...args: Parameters<typeof focus>) => {
      onActivate?.();
      return focus(...args);
    },
    [focus, onActivate],
  );
  const openWorkspace = useCallback(
    (
      route: string,
      options: { state?: unknown; title?: string; geometry?: WindowGeometry } = {},
    ) => {
      const workspaceRoute = normalizeWorkspaceRoute(route);
      if (!workspaceRoute) return;
      const id = `agent-window:${uuid()}`;
      openWindow(
        {
          id,
          workspaceRoute,
          threadId: threadIdForWorkspaceRoute(workspaceRoute),
          title: options.title ?? "工作台",
          url: resolveAgentAppUrl(workspaceRoute),
          content: (
            <EmbeddedAgentWorkspace
              initialRoute={workspaceRoute}
              initialState={options.state}
              onRouteChange={(location) => {
                reportWindowRoute(id, location, resolveAgentAppUrl(location));
              }}
            />
          ),
          integratedChrome: true,
          chromeHeight: 42,
          preferredSize: { w: 1120, h: 720 },
        },
        options.geometry,
      );
    },
    [openWindow, reportWindowRoute],
  );
  return {
    ...windows,
    openWindow,
    restoreWindow,
    focusWindow,
    // 只包装内建内容；第三方应用窗口没有 content，必须保持 undefined 才会渲染 iframe。
    windows: windows.windows.map((window) =>
      window.content === undefined
        ? window
        : {
            ...window,
            content: (
              <WorkspaceArtifactRequestContext.Provider
                value={window.artifactRequest}
              >
                {window.content}
              </WorkspaceArtifactRequestContext.Provider>
            ),
          },
    ),
    openWorkspace,
  };
}
