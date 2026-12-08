import { lazy, Suspense } from "react";
import type { DesktopWindow } from "@/appliance/app-window";
import type { WindowGeometry } from "@/appliance/use-desktop-windows";
import {
  resolveAgentAppUrl,
  type RelayContextToWorkbenchPayload,
} from "@/appliance/agent-workspace";

export const PhoneMirrorApp = lazy(() =>
  import("@/appliance/phone-mirror-app").then((m) => ({
    default: m.PhoneMirrorApp,
  })),
);

export const LocalDatabaseApp = lazy(() =>
  import("@/appliance/local-database-app").then((m) => ({
    default: m.LocalDatabaseApp,
  })),
);

export function buildPhoneMirrorWindow({
  id,
  title,
  deviceId,
  onClose,
  onRelayToWorkbench,
  onOpenDeviceLink,
}: {
  id: string;
  title: string;
  deviceId?: string;
  onClose: () => void;
  onRelayToWorkbench: (payload: RelayContextToWorkbenchPayload) => void;
  onOpenDeviceLink: () => void;
}): DesktopWindow {
  return {
    id,
    title,
    url: "/phone-mirror",
    integratedChrome: true,
    content: (
      <Suspense fallback={null}>
        <PhoneMirrorApp
          deviceId={deviceId}
          onClose={onClose}
          onRelayToWorkbench={onRelayToWorkbench}
          onOpenDeviceLink={onOpenDeviceLink}
        />
      </Suspense>
    ),
  };
}

export function buildLocalDatabaseWindow({
  route,
  title,
  onOpenWorkbench,
}: {
  route: string;
  title: string;
  onOpenWorkbench: (
    route: string,
    options?: { state?: unknown; title?: string; geometry?: WindowGeometry },
  ) => void;
}): DesktopWindow {
  return {
    id: `agent-app:${route}`,
    title,
    url: resolveAgentAppUrl(route),
    content: (
      <Suspense fallback={null}>
        <LocalDatabaseApp
          initialRoute={route}
          onOpenWorkbench={onOpenWorkbench}
        />
      </Suspense>
    ),
  };
}
