import { useEffect } from "react";
import { useLocation } from "react-router-dom";

import { useI18n } from "@/core/i18n/hooks";
import { WORKBENCH_BUILTIN_APPS } from "@/core/workbench/apps";
import { ORG_COPY } from "@/core/organizations/copy";

/** Conversation and public share views own their dynamic titles. */
export function RouteTitle() {
  const { pathname, search } = useLocation();
  const { t, locale } = useI18n();
  useEffect(() => {
    if (
      pathname.startsWith("/workspace/realtime/") ||
      pathname.startsWith("/share/")
    )
      return;
    const workbench = WORKBENCH_BUILTIN_APPS.find((app) => {
      const route = app.workspaceRoute.split("?")[0]!;
      return pathname === route || pathname.startsWith(`${route}/`);
    });
    const title =
      workbench?.name ??
      (pathname === "/workspace/organizations"
        ? ORG_COPY[locale].title
        : undefined) ??
      (pathname === "/workspace/devices" ? "设备互联" : undefined) ??
      (pathname.startsWith("/workspace/agents") ? "HUB" : undefined) ??
      (pathname === "/workspace/web-app"
        ? new URLSearchParams(search).get("title")
        : undefined);
    const hostBrand =
      typeof document !== "undefined"
        ? document.documentElement.dataset.echoBrand?.trim()
        : "";
    const appName = hostBrand || t.pages.appName;
    document.title = title ? `${title} - ${appName}` : appName;
  }, [pathname, search, t.pages.appName, locale]);
  return null;
}
