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

let registeredWorkbenchHeaderBanner: WorkbenchHeaderBannerComponent | null =
  null;
const registeredToolEventObservers =
  new Set<RealtimeToolEventObserverComponent>();
let registeredHubStandaloneAppsSection: HubStandaloneAppsSectionComponent | null =
  null;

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
