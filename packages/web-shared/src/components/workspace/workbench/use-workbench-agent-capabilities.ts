import { useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";

import {
  BROWSER_OPEN_URL_REQUEST_EVENT,
  BROWSER_OPEN_URL_REQUEST_KEY,
  type BrowserOpenUrlRequest,
} from "@/components/browser/browser-store";
import { registerPageAgentCapability } from "@/core/page-agent-bridge";
import { isString } from "@/core/utils/guards";
import { swallow } from "@/core/utils/log";
import {
  WORKBENCH_BUILTIN_APPS,
  workspaceWebAppRoute,
} from "@/core/workbench/apps";
import { normalizeWebTabUrl } from "@/core/workspace/desktop-tabs";
import { BROWSER_WORKSPACE_ROUTE } from "@/core/workspace/sidebar-routing";
import { WORKBENCH_HOME_ROUTE } from "@/core/workspace/workbench-application";

import { isSafeWorkbenchRoute } from "./workbench-actions";

function resolveTargetRoute(target: string): string | null {
  const trimmed = target.trim();
  if (!trimmed) return null;
  if (trimmed === "home" || trimmed === "workbench") {
    return WORKBENCH_HOME_ROUTE;
  }
  const builtin = WORKBENCH_BUILTIN_APPS.find(
    (app) => app.id === trimmed || app.workspaceRoute === trimmed,
  );
  if (builtin) return builtin.workspaceRoute;
  if (isSafeWorkbenchRoute(trimmed)) return trimmed;
  return null;
}

export function useWorkbenchAgentCapabilities(): void {
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  useEffect(() => {
    const cleanups: Array<() => void> = [];

    cleanups.push(
      registerPageAgentCapability({
        id: "workbench.navigate",
        label: "切换工作台应用或页面",
        description:
          "跳转到指定工作台应用或内部页面，input.target 支持 home/mail/projects/paper-trading/design/narrative/evolution/intelligence/community 或 /workspace/... 路径",
        risk: "low",
        riskReasons: [],
        requiresConfirmation: false,
        inputSchema: { target: "string" },
        run: (input) => {
          const rawTarget =
            isString(input?.target)
              ? input.target
              : isString(input?.route)
                ? input.route
                : "";
          const destination = resolveTargetRoute(rawTarget);
          if (!destination) {
            return {
              ok: false,
              error: "无效或不允许的工作台目标路由",
            };
          }
          void navigateRef.current(destination);
          return { ok: true, navigatedTo: destination };
        },
      }),
    );

    cleanups.push(
      registerPageAgentCapability({
        id: "workbench.openWebApp",
        label: "在工作台内打开网页应用",
        description: "在工作台嵌入式网页浏览器视图打开指定 http(s) 网址",
        risk: "low",
        riskReasons: [],
        requiresConfirmation: false,
        inputSchema: { url: "string", title: "string?" },
        run: (input) => {
          const rawUrl = isString(input?.url) ? input.url : "";
          const normalized = normalizeWebTabUrl(rawUrl);
          if (!normalized) {
            return { ok: false, error: "请输入有效的 http(s) 网址" };
          }
          const rawTitle = isString(input?.title) ? input.title.trim() : "";
          let fallbackTitle = normalized;
          try {
            fallbackTitle = new URL(normalized).hostname || normalized;
          } catch {
            // keep normalized string
          }
          const route = workspaceWebAppRoute({
            url: normalized,
            name: rawTitle || fallbackTitle,
          });
          void navigateRef.current(route);
          return { ok: true, route, url: normalized };
        },
      }),
    );

    cleanups.push(
      registerPageAgentCapability({
        id: "workbench.openInBrowser",
        label: "转到 AI 浏览器打开网址",
        description: "将指定 http(s) 网址发送到 ECHO AI 浏览器标签页并切换过去",
        risk: "medium",
        riskReasons: ["navigate-external"],
        requiresConfirmation: false,
        inputSchema: { url: "string", title: "string?" },
        run: (input) => {
          const rawUrl = isString(input?.url) ? input.url : "";
          const normalized = normalizeWebTabUrl(rawUrl);
          if (!normalized) {
            return { ok: false, error: "请输入有效的 http(s) 网址" };
          }
          const title = isString(input?.title) ? input.title.trim() : "";
          const payload: BrowserOpenUrlRequest = {
            url: normalized,
            ...(title ? { title } : {}),
            device: "desktop",
          };
          try {
            window.localStorage.setItem(
              BROWSER_OPEN_URL_REQUEST_KEY,
              JSON.stringify(payload),
            );
          } catch (error) {
            swallow(error, "storage");
          }
          window.dispatchEvent(
            new CustomEvent<BrowserOpenUrlRequest>(
              BROWSER_OPEN_URL_REQUEST_EVENT,
              { detail: payload },
            ),
          );
          void navigateRef.current(BROWSER_WORKSPACE_ROUTE);
          return { ok: true, url: normalized, browserRoute: BROWSER_WORKSPACE_ROUTE };
        },
      }),
    );

    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, []);
}
