import { useEffect, useRef, type ReactNode } from "react";
import { ExternalLinkIcon, RefreshCwIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * Shared layout for local engine account panels (CodeBuddy, AGY, DSH, …).
 *
 * Left column: authorization status, actions and notices.
 * Right column: official docs / credits links.
 * Every engine passes its own copy and actions, so the panels stay visually
 * and behaviourally identical without duplicating markup.
 */

export interface EngineAccountLink {
  href: string;
  label: string;
}

export interface EngineAccountPanelProps {
  description: ReactNode;
  title: string;
  /** Primary state line, announced via `role="status"`. */
  statusText: ReactNode;
  /** Secondary explanation under the status line. */
  detailText?: ReactNode;
  /** Engine-specific inputs rendered between the status and the actions. */
  children?: ReactNode;
  actions: ReactNode;
  notices?: ReactNode;
  footer?: ReactNode;
  aside: {
    title: string;
    description: ReactNode;
    primaryLink: EngineAccountLink;
    secondaryLink?: EngineAccountLink;
  };
}

export function EngineAccountPanel({
  description,
  title,
  statusText,
  detailText,
  children,
  actions,
  notices,
  footer,
  aside,
}: EngineAccountPanelProps) {
  return (
    <div className="space-y-4">
      <p className="text-xs leading-5 text-muted-foreground">{description}</p>
      <div className="grid gap-4 sm:grid-cols-2">
        <section className="space-y-2.5">
          <h4 className="text-sm font-medium">{title}</h4>
          <p role="status" className="text-xs text-muted-foreground">
            {statusText}
          </p>
          {detailText ? (
            <p className="text-xs leading-5 text-muted-foreground">
              {detailText}
            </p>
          ) : null}
          {children}
          <div className="flex flex-wrap gap-2 pt-1">{actions}</div>
          {notices}
          {footer ? (
            <p className="text-xs text-muted-foreground">{footer}</p>
          ) : null}
        </section>
        <section className="space-y-2 border-t border-border-subtle pt-3 sm:border-l sm:border-t-0 sm:pl-4 sm:pt-0">
          <h4 className="text-sm font-medium">{aside.title}</h4>
          <p className="text-xs leading-5 text-muted-foreground">
            {aside.description}
          </p>
          <Button asChild size="sm" variant="outline">
            <a
              href={aside.primaryLink.href}
              target="_blank"
              rel="noopener noreferrer"
            >
              <ExternalLinkIcon className="size-3.5" />
              {aside.primaryLink.label}
            </a>
          </Button>
          {aside.secondaryLink ? (
            <a
              className="block text-xs text-muted-foreground underline underline-offset-4"
              href={aside.secondaryLink.href}
              target="_blank"
              rel="noopener noreferrer"
            >
              {aside.secondaryLink.label}
            </a>
          ) : null}
        </section>
      </div>
    </div>
  );
}

export function EngineAccountNotice({
  tone = "info",
  children,
}: {
  tone?: "info" | "error";
  children: ReactNode;
}) {
  return (
    <p
      role={tone === "error" ? "alert" : "status"}
      className={cn(
        "text-xs leading-5",
        tone === "error" ? "text-destructive" : "text-muted-foreground",
      )}
    >
      {children}
    </p>
  );
}

export function EngineRefreshButton({
  label,
  disabled,
  onClick,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Button size="sm" variant="outline" disabled={disabled} onClick={onClick}>
      <RefreshCwIcon className="size-3.5" />
      {label}
    </Button>
  );
}

/**
 * Poll while a login ceremony is in flight: on an interval, and whenever the
 * window regains focus/visibility (the user usually returns from a browser or
 * terminal). Stops after `timeoutMs` and calls `onTimeout`.
 */
export function useEngineLoginWatch({
  active,
  onTick,
  intervalMs = 4_000,
  timeoutMs,
  onTimeout,
}: {
  active: boolean;
  onTick: () => void;
  intervalMs?: number;
  timeoutMs?: number;
  onTimeout?: () => void;
}) {
  const tickRef = useRef(onTick);
  const timeoutRef = useRef(onTimeout);
  tickRef.current = onTick;
  timeoutRef.current = onTimeout;

  useEffect(() => {
    if (!active) return;
    let last = 0;
    const trigger = () => {
      if (document.visibilityState === "hidden") return;
      const now = Date.now();
      if (now - last < 500) return;
      last = now;
      tickRef.current();
    };
    const intervalId = window.setInterval(trigger, intervalMs);
    const timeoutId =
      timeoutMs !== undefined
        ? window.setTimeout(() => timeoutRef.current?.(), timeoutMs)
        : undefined;
    const onVisibility = () => {
      if (document.visibilityState === "visible") trigger();
    };
    window.addEventListener("focus", trigger);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearInterval(intervalId);
      if (timeoutId !== undefined) window.clearTimeout(timeoutId);
      window.removeEventListener("focus", trigger);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [active, intervalMs, timeoutMs]);
}

export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}
