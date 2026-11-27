import { PanelLeftCloseIcon, PanelLeftOpenIcon } from "lucide-react";

import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";

/** Shared secondary-sidebar collapse/expand button matching the chat sidebar. */
export function SidebarCollapseButton({
  open,
  onToggle,
  sectionLabel,
  compact = true,
  className,
  testId,
}: {
  open: boolean;
  onToggle: () => void;
  sectionLabel?: string;
  compact?: boolean;
  className?: string;
  testId?: string;
}) {
  const { t } = useI18n();
  const Icon = open ? PanelLeftCloseIcon : PanelLeftOpenIcon;
  const label = sectionLabel
    ? open
      ? t.sidebar.collapseSection(sectionLabel)
      : t.sidebar.expandSection(sectionLabel)
    : open
      ? t.sidebar.collapseSidebar
      : t.sidebar.expandSidebar;

  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onToggle}
      title={label}
      aria-label={label}
      aria-expanded={open}
      className={cn(
        "inline-flex shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        compact ? "size-8" : "size-9",
        className,
      )}
    >
      <Icon className="size-4" aria-hidden="true" />
    </button>
  );
}
