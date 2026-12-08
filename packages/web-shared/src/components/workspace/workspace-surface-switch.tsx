import { GlobeIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { Link, useLocation } from "react-router-dom";

import { EchoOrbGlyph } from "@/components/brand/echo-brand-mark";
import { useI18n } from "@/core/i18n/hooks";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";
import {
  BROWSER_WORKSPACE_ROUTE,
  workspaceAgentReturnRoute,
} from "@/core/workspace/sidebar-routing";
import { cn } from "@/lib/utils";
import { useEchoDesktopWindowChrome } from "./embedded-window-bridge";

type WorkspaceSurfaceMode = "agent" | "browser";

// Each route owns a header instance; retain the previous position across remounts.
let lastSurface: WorkspaceSurfaceMode | null = null;
const sliderPosition = (surface: WorkspaceSurfaceMode) =>
  surface === "agent"
    ? { transform: "translateX(0)", width: "48px" }
    : { transform: "translateX(50px)", width: "48px" };

export const LAST_AGENT_WORKSPACE_ROUTE_KEY = "echo:last-agent-workspace-route";

export function WorkspaceSurfaceSwitch({
  active,
}: {
  active: WorkspaceSurfaceMode;
}) {
  const { t } = useI18n();
  const location = useLocation();
  const inDesktopWindow = useEchoDesktopWindowChrome();
  const inWorkbenchPresentation =
    new URLSearchParams(location.search).get("presentation") === "workbench";
  const slider = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const previous = lastSurface;
    lastSurface = active;
    if (
      !previous ||
      previous === active ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      !slider.current?.animate
    )
      return;
    const animation = slider.current.animate(
      [sliderPosition(previous), sliderPosition(active)],
      { duration: 180, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
    );
    return () => animation.cancel();
  }, [active]);
  let rememberedAgentRoute: string | null = null;
  try {
    if (typeof window !== "undefined") {
      rememberedAgentRoute = window.sessionStorage.getItem(
        LAST_AGENT_WORKSPACE_ROUTE_KEY,
      );
    }
  } catch {
    // Storage may be disabled by the host; the primary route remains usable.
  }
  const agentReturnRoute = workspaceAgentReturnRoute(
    location.pathname,
    location.search,
    rememberedAgentRoute,
  );

  useEffect(() => {
    if (active !== "agent") return;
    try {
      if (typeof window !== "undefined") {
        window.sessionStorage.setItem(
          LAST_AGENT_WORKSPACE_ROUTE_KEY,
          agentReturnRoute,
        );
      }
    } catch {
      // A privacy-restricted host can still use the switch's default route.
    }
  }, [active, agentReturnRoute]);

  const items = [
    {
      to: preserveWorkbenchPresentation(agentReturnRoute, location.search),
      label: t.desktop.header.brand,
      value: "agent" as const,
    },
    {
      to: inWorkbenchPresentation
        ? "/workspace/browser?presentation=workbench"
        : BROWSER_WORKSPACE_ROUTE,
      label: inDesktopWindow
        ? `${t.sidebar.navBrowserSurface}（新窗口）`
        : t.sidebar.navBrowserSurface,
      value: "browser" as const,
    },
  ];
  const radiusVar = "var(--appearance-radius-control)";

  return (
    <div
      className={cn(
        "relative isolate grid h-7 w-[104px] shrink-0 grid-cols-2 items-center gap-0.5 bg-foreground/[0.05] p-[3px] dark:bg-foreground/[0.07]",
        "group-data-[collapsible=icon]:hidden",
      )}
      style={{ borderRadius: radiusVar }}
      role="tablist"
      aria-label="Workspace surface"
    >
      <span
        ref={slider}
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-[3px] left-[3px] bg-background shadow-[0_1px_3px_rgb(0_0_0/0.08)] dark:bg-foreground/[0.14] dark:shadow-[0_1px_3px_rgb(0_0_0/0.16)]"
        style={{
          borderRadius: `max(4px, calc(${radiusVar} - 3px))`,
          ...sliderPosition(active),
        }}
      />
      {items.map((item) => {
        const isActive = item.value === active;
        return (
          <Link
            key={item.to}
            to={item.to}
            aria-current={isActive ? "page" : undefined}
            aria-label={item.label}
            title={item.label}
            role="tab"
            aria-selected={isActive}
            className={cn(
              "relative z-10 flex h-[22px] min-w-0 items-center justify-center gap-1.5 px-1 text-xs leading-none after:absolute after:inset-x-0 after:-inset-y-[3px] after:content-['']",
              "transition-colors duration-150 motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
              isActive
                ? "font-medium text-foreground"
                : "font-medium text-foreground/60 hover:bg-foreground/[0.04] hover:text-foreground",
            )}
            style={{ borderRadius: `max(4px, calc(${radiusVar} - 3px))` }}
          >
            {item.value === "browser" && (
              <GlobeIcon
                className="size-4 shrink-0"
                strokeWidth={1.75}
                aria-hidden="true"
              />
            )}
            {/* The product name ("ECHO AI") does not fit half of this
                pill; the ECHO mark stands in, the name stays the label. */}
            {item.value === "agent" && (
              <EchoOrbGlyph className="size-4 shrink-0" />
            )}
          </Link>
        );
      })}
    </div>
  );
}
