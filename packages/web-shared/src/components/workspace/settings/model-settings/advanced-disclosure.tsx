import { ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { cn } from "@/lib/utils";

export function AdvancedDisclosure({
  id,
  title,
  description,
  children,
  open,
  onOpenChange,
  icon,
  badge,
  variant = "card",
}: {
  id?: string;
  title: string;
  description: string;
  children: React.ReactNode;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Optional leading glyph; grouped rows read faster with one. */
  icon?: React.ReactNode;
  /** Optional status indicator placed before the chevron in the header row. */
  badge?: React.ReactNode;
  /**
   * "card" stands alone (default). "row" drops the border so several
   * disclosures can share one card with dividers — three identical bordered
   * boxes for three account providers read as three unrelated features.
   */
  variant?: "card" | "row";
}) {
  const [hasOpened, setHasOpened] = useState(Boolean(open));
  return (
    <details
      id={id}
      open={open}
      onToggle={(event) => {
        const expanded = event.currentTarget.open;
        if (expanded) setHasOpened(true);
        onOpenChange?.(expanded);
      }}
      className={cn(
        "group/advanced-item scroll-mt-6",
        variant === "card"
          ? "rounded-lg border border-border bg-background/55 px-4 py-3"
          : "px-4 py-3",
      )}
    >
      <summary
        aria-label={title}
        className="cursor-pointer list-none rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            {icon ? (
              <span className="shrink-0 text-muted-foreground">{icon}</span>
            ) : null}
            <div className="min-w-0">
              <div className="text-sm font-semibold text-foreground">
                {title}
              </div>
              <div className="mt-0.5 text-xs leading-5 text-muted-foreground">
                {description}
              </div>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {badge}
            <ChevronRightIcon className="size-4 text-muted-foreground transition-transform group-open/advanced-item:rotate-90" />
          </div>
        </div>
      </summary>
      {(hasOpened || open) && (
        <div className="mt-4 border-t border-border pt-4">{children}</div>
      )}
    </details>
  );
}
