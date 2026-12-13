import { useEffect } from "react";
import { useLocation } from "react-router-dom";

import { useI18n } from "@/core/i18n/hooks";
import { hubCopy } from "@/core/i18n/locales/hub";
import { knowledgeWorkspaceCopy } from "@/core/i18n/locales/knowledge-workspace";
import { ORG_COPY } from "@/core/organizations/copy";
import { WORKBENCH_BUILTIN_APPS } from "@/core/workbench/apps";
import { desktopCopy } from "@/core/workspace/desktop-navigation";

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
    const isOrgAgentCreation =
      pathname === "/workspace/agents/new" &&
      new URLSearchParams(search).get("return") !== "hud";
    const title =
      (pathname === "/workspace/workbench" ||
      pathname.startsWith("/workspace/workbench/")
        ? desktopCopy(locale).workbench
        : undefined) ??
      workbench?.name ??
      (pathname === "/workspace/knowledge" ||
      pathname.startsWith("/workspace/knowledge/")
        ? knowledgeWorkspaceCopy(locale).knowledge.title
        : undefined) ??
      (pathname === "/workspace/observability" ||
      pathname.startsWith("/workspace/observability/") ||
      pathname === "/workspace/diagnostics"
        ? t.evolutionDashboard.showRuntimeMonitor
        : undefined) ??
      (pathname === "/workspace/intelligence" ||
      pathname.startsWith("/workspace/intelligence/")
        ? t.sidebar.navIntelligence
        : undefined) ??
      (pathname.startsWith("/workspace/organizations") ||
      pathname.startsWith("/workspace/team")
        ? ORG_COPY[locale].title
        : undefined) ??
      (pathname === "/workspace/devices"
        ? desktopCopy(locale).devices
        : undefined) ??
      (isOrgAgentCreation
        ? hubCopy(locale).agents.createMember
        : undefined) ??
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
