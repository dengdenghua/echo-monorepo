import type { ComponentType } from "react";

import type { LiveToolEvent } from "@/components/workspace/live-tool-timeline";

export type WorkbenchHeaderBannerComponent = ComponentType<{
  threadId: string;
}>;

export type RealtimeToolEventObserverComponent = ComponentType<{
  events: readonly LiveToolEvent[];
}>;

export type HubStandaloneAppsSectionComponent = ComponentType<{
  searchQuery: string;
}>;

export type WorkspaceNotificationHostComponent = ComponentType;

export type WorkbenchStatusBarComponent = ComponentType<{
  embeddedInWindow: boolean;
  activeAgentId: string;
  currentSearch: string;
  variant?: "bar" | "toolbar";
}>;

let registeredWorkbenchHeaderBanner: WorkbenchHeaderBannerComponent | null =
  null;
const registeredToolEventObservers =
  new Set<RealtimeToolEventObserverComponent>();
let registeredHubStandaloneAppsSection: HubStandaloneAppsSectionComponent | null =
  null;
let registeredWorkspaceNotificationHost: WorkspaceNotificationHostComponent | null =
  null;
let registeredWorkbenchStatusBar: WorkbenchStatusBarComponent | null = null;
let registeredWorkspaceDesktopHref: string | null = null;

/**
 * Registers an optional host banner rendered below the shared workbench tab bar.
 * Keeps OS-specific banners (for example TaskApprovalBanner) decoupled from `@echo/web-shared`.
 */
export function registerWorkbenchHeaderBanner(
  component: WorkbenchHeaderBannerComponent | null,
): void {
  registeredWorkbenchHeaderBanner = component;
}

export function getWorkbenchHeaderBanner(): WorkbenchHeaderBannerComponent | null {
  return registeredWorkbenchHeaderBanner;
}

/**
 * Registers a headless observer component mounted on the shared realtime thread
 * page with `lastTurnToolEvents`. Keeps OS-specific side-effects (such as photo
 * desktop search windows) decoupled from `@echo/web-shared`.
 */
export function registerRealtimeToolEventObserver(
  component: RealtimeToolEventObserverComponent,
): void {
  registeredToolEventObservers.add(component);
}

export function getRealtimeToolEventObservers(): RealtimeToolEventObserverComponent[] {
  return Array.from(registeredToolEventObservers);
}

/**
 * Registers an optional host-owned standalone apps directory inside HUB's 应用 tab.
 * Keeps Echo OS appliance catalog panels decoupled from `@echo/web-shared`.
 */
export function registerHubStandaloneAppsSection(
  component: HubStandaloneAppsSectionComponent | null,
): void {
  registeredHubStandaloneAppsSection = component;
}

export function getHubStandaloneAppsSection(): HubStandaloneAppsSectionComponent | null {
  return registeredHubStandaloneAppsSection;
}

/**
 * Registers an optional global workspace notification host (e.g. NAS/appliance alerts).
 */
export function registerWorkspaceNotificationHost(
  component: WorkspaceNotificationHostComponent | null,
): void {
  registeredWorkspaceNotificationHost = component;
}

export function getWorkspaceNotificationHost(): WorkspaceNotificationHostComponent | null {
  return registeredWorkspaceNotificationHost;
}

/**
 * Registers an optional host status bar mounted inside the workbench shell.
 */
export function registerWorkbenchStatusBar(
  component: WorkbenchStatusBarComponent | null,
): void {
  registeredWorkbenchStatusBar = component;
}

export function getWorkbenchStatusBar(): WorkbenchStatusBarComponent | null {
  return registeredWorkbenchStatusBar;
}

/**
 * Registers an optional link back to the host desktop surface.
 */
export function registerWorkspaceDesktopHref(href: string | null): void {
  registeredWorkspaceDesktopHref = href;
}

export function getWorkspaceDesktopHref(): string | null {
  return registeredWorkspaceDesktopHref;
}
