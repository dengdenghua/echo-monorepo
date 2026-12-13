import { FolderIcon, CpuIcon, ListChecksIcon, ShieldCheckIcon } from "lucide-react";
import { describe, expect, it, vi } from "vitest";
import type { MacShellApp } from "@/appliance/macos-shell";
import {
  CORE_DOCK_APP_ROUTES,
  DESKTOP_APPS,
  OPERATOR_ONLY_APP_ROUTES,
  buildOrderedDesktopShellApps,
  filterVisibleDesktopApps,
  shouldOpenDesktopAppDirectly,
  shouldShowActivityMonitorApp,
  shouldShowDecisionInboxApp,
} from "./page";

function stubSystemApp(id: string, name: string): MacShellApp {
  return {
    id,
    name,
    icon:
      id === "system:files"
        ? FolderIcon
        : id === "system:tasks"
          ? ListChecksIcon
          : id === "system:decision-inbox"
            ? ShieldCheckIcon
            : CpuIcon,
    gradient: "linear-gradient(#fff, #000)",
    onOpen: vi.fn(),
  };
}

describe("Work Desktop app lineup, permissions, and presentation contracts", () => {
  it("merges Device Collaboration, keeps Knowledge windowed, and adds TV Mode", () => {
    const routes = DESKTOP_APPS.map((app) => app.route);
    expect(routes).not.toContain("/phone-mirror");
    expect(routes).toContain("/device-link");
    expect(routes).toContain("/tv");

    const deviceCollab = DESKTOP_APPS.find((app) => app.route === "/device-link");
    expect(deviceCollab?.name).toBe("设备协同");

    const knowledge = DESKTOP_APPS.find(
      (app) => app.route === "/workspace/knowledge",
    );
    expect(knowledge?.windowed).toBe(true);

    const tvMode = DESKTOP_APPS.find((app) => app.route === "/tv");
    expect(tvMode?.name).toBe("娱乐模式");
  });

  it("unifies CORE_DOCK_APP_ROUTES from DESKTOP_APPS dock flags including ECHO Hub", () => {
    expect([...CORE_DOCK_APP_ROUTES]).toEqual([
      "/workspace/realtime/new",
      "/browser",
      "/photos",
      "/hub",
    ]);
  });

  it("exposes System Settings to family members while gating operator-only tools", () => {
    expect(OPERATOR_ONLY_APP_ROUTES.has("/workspace")).toBe(false);
    expect(OPERATOR_ONLY_APP_ROUTES.has("/phone-mirror")).toBe(true);

    const memberRoutes = filterVisibleDesktopApps(false, null).map(
      (app) => app.route,
    );
    expect(memberRoutes).toContain("/workspace");
    expect(memberRoutes).toContain("/tv");
    expect(memberRoutes).toContain("/workspace/knowledge");
    expect(memberRoutes).not.toContain("/device-link");
    expect(memberRoutes).not.toContain("/storage-center");
    expect(memberRoutes).not.toContain("/workspace/observability");

    const operatorRoutes = filterVisibleDesktopApps(true, null).map(
      (app) => app.route,
    );
    expect(operatorRoutes).toContain("/device-link");
    expect(operatorRoutes).toContain("/storage-center");
    expect(operatorRoutes).toContain("/workspace/observability");
    expect(operatorRoutes).toContain("/workspace");
  });

  it("hides Activity Monitor in browser mode and Decision Inbox when no approvals wait", () => {
    expect(shouldShowActivityMonitorApp(false, false)).toBe(false);
    expect(shouldShowActivityMonitorApp(false, true)).toBe(true);
    expect(shouldShowActivityMonitorApp(true, false)).toBe(true);

    expect(shouldShowDecisionInboxApp(0, false)).toBe(false);
    expect(shouldShowDecisionInboxApp(0, true)).toBe(true);
    expect(shouldShowDecisionInboxApp(2, false)).toBe(true);
  });

  it("opens standalone-capable workbench apps directly unless ask is requested", () => {
    expect(shouldOpenDesktopAppDirectly("/workspace/storage?surface=company")).toBe(
      true,
    );
    expect(shouldOpenDesktopAppDirectly("/workspace/mail")).toBe(true);
    expect(shouldOpenDesktopAppDirectly("/workspace/mail", { ask: true })).toBe(
      false,
    );
    expect(shouldOpenDesktopAppDirectly("/photos")).toBe(true);
  });

  it("orders Launchpad into clear frequency tiers and unifies 本地数据库 naming", () => {
    const visibleApps = filterVisibleDesktopApps(true, null);
    const localDb = visibleApps.find((app) =>
      app.route.startsWith("/workspace/storage"),
    );
    expect(localDb?.name).toBe("本地数据库");

    const desktopShellApps: MacShellApp[] = visibleApps.map((app) => ({
      id: `echo:${app.route}`,
      name: app.name,
      subtitle: app.subtitle,
      icon: app.icon,
      gradient: app.color,
      onOpen: vi.fn(),
    }));

    const orderedNoSignals = buildOrderedDesktopShellApps({
      desktopShellApps,
      filesApp: stubSystemApp("system:files", "文件"),
      tasksApp: stubSystemApp("system:tasks", "任务空间"),
      decisionInboxApp: stubSystemApp("system:decision-inbox", "审批收件箱"),
      activityMonitorApp: stubSystemApp(
        "system:activity-monitor",
        "活动监视器",
      ),
      showDecisionInbox: false,
      showActivityMonitor: false,
    });

    expect(orderedNoSignals.map((app) => app.name)).toEqual([
      "工作台",
      "AI 浏览器",
      "文件",
      "照片",
      "娱乐模式",
      "知识库",
      "组织与云盘",
      "ECHO Hub",
      "本地数据库",
      "邮箱",
      "广场",
      "任务空间",
      "设备协同",
      "存储中心",
      "终端日志",
      "系统设置",
    ]);

    const orderedWithSignals = buildOrderedDesktopShellApps({
      desktopShellApps,
      filesApp: stubSystemApp("system:files", "文件"),
      tasksApp: stubSystemApp("system:tasks", "任务空间"),
      decisionInboxApp: stubSystemApp("system:decision-inbox", "审批收件箱"),
      activityMonitorApp: stubSystemApp(
        "system:activity-monitor",
        "活动监视器",
      ),
      showDecisionInbox: true,
      showActivityMonitor: true,
    });

    expect(orderedWithSignals.map((app) => app.name)).toEqual([
      "工作台",
      "AI 浏览器",
      "文件",
      "照片",
      "娱乐模式",
      "知识库",
      "组织与云盘",
      "ECHO Hub",
      "本地数据库",
      "邮箱",
      "广场",
      "任务空间",
      "审批收件箱",
      "设备协同",
      "存储中心",
      "终端日志",
      "活动监视器",
      "系统设置",
    ]);
  });
});
