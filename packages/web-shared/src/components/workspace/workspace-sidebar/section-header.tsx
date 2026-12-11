/** Shared section header, action builders, and thread rename dialog for sidebar sections. */

import {
  ChevronRightIcon,
  FolderPlusIcon,
  MessageSquarePlusIcon,
  type LucideIcon,
} from "lucide-react";
import { Link } from "react-router-dom";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { useI18n } from "@/core/i18n/hooks";
import { isIMEComposing } from "@/lib/ime";
import { cn } from "@/lib/utils";

export interface SectionAction {
  icon: LucideIcon;
  label: string;
  ariaLabel?: string;
  active?: boolean;
  onClick?: () => void;
  href?: string;
  menuItems?: SectionAction[];
}

export function buildProjectSectionActions({
  groupingEnabled,
  newProjectLabel,
  onNewProject,
}: {
  groupingEnabled: boolean;
  newProjectLabel: string;
  onNewProject: () => void;
}): SectionAction[] {
  if (!groupingEnabled) return [];
  return [
    {
      icon: FolderPlusIcon,
      label: newProjectLabel,
      onClick: onNewProject,
    },
  ];
}

export function buildChatsSectionActions({
  sectionLabel,
  actionLabel,
  onNewChat,
}: {
  sectionLabel: string;
  actionLabel: string;
  onNewChat: () => void;
}): SectionAction[] {
  return [
    {
      icon: MessageSquarePlusIcon,
      label: actionLabel,
      ariaLabel: `${sectionLabel} · ${actionLabel}`,
      onClick: onNewChat,
    },
  ];
}

/* Implementation note. */
export function SectionHeader({
  label,
  actions,
  open,
  onToggleOpen,
  badgeCount = 0,
}: {
  label: string;
  actions?: SectionAction[];
  /** If provided, the header becomes a collapse trigger (chevron ▶/▼). */
  open?: boolean;
  onToggleOpen?: () => void;
  badgeCount?: number;
}) {
  const { t } = useI18n();
  const hasToggle =
    typeof open === "boolean" && typeof onToggleOpen === "function";
  return (
    <div className="group/section flex h-8 items-center justify-between gap-1">
      {hasToggle ? (
        <button
          type="button"
          onClick={onToggleOpen}
          title={
            open
              ? t.sidebar.collapseSection(label)
              : t.sidebar.expandSection(label)
          }
          aria-label={
            open
              ? t.sidebar.collapseSection(label)
              : t.sidebar.expandSection(label)
          }
          aria-expanded={open}
          className={cn(
            "flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-lg px-1 text-left text-ui font-medium transition-colors hover:bg-foreground/[0.035] outline-none focus-visible:ring-2 focus-visible:ring-ring/45",
            open
              ? "text-foreground/80"
              : "text-muted-foreground hover:bg-muted/35 hover:text-foreground",
          )}
        >
          {/* Implementation note. */}
          <ChevronRightIcon
            className={cn(
              "size-3 shrink-0 transition-transform duration-fast",
              open && "rotate-90",
            )}
          />
          <span className="truncate">{label}</span>
          {badgeCount > 0 ? (
            <span className="ml-1 inline-flex shrink-0 items-center rounded-full bg-success/15 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-success">
              {badgeCount}
            </span>
          ) : null}
        </button>
      ) : (
        <span className="text-ui font-medium text-muted-foreground">
          {label}
        </span>
      )}
      {actions && actions.length > 0 && (
        <div className="flex items-center gap-0.5">
          {actions.map((a) => {
            const Icon = a.icon;
            const cls = cn(
              "flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/[0.035] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/45",
              a.active && "text-foreground",
            );
            if (a.menuItems) {
              return (
                <DropdownMenu key={a.label}>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      title={a.label}
                      aria-label={a.ariaLabel ?? a.label}
                      onClick={(event) => event.stopPropagation()}
                      className={cls}
                    >
                      <Icon className="size-3.5" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-44">
                    {a.menuItems.map((item) => {
                      const ItemIcon = item.icon;
                      return (
                        <DropdownMenuItem
                          key={item.label}
                          onSelect={() => item.onClick?.()}
                        >
                          <ItemIcon className="mr-2 size-3.5" />
                          {item.label}
                        </DropdownMenuItem>
                      );
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
              );
            }
            if (a.href) {
              return (
                <Link
                  key={a.label}
                  to={a.href}
                  title={a.label}
                  aria-label={a.ariaLabel ?? a.label}
                  className={cls}
                >
                  <Icon className="size-3.5" />
                </Link>
              );
            }
            return (
              <button
                key={a.label}
                type="button"
                title={a.label}
                aria-label={a.ariaLabel ?? a.label}
                onClick={(e) => {
                  e.stopPropagation();
                  a.onClick?.();
                }}
                className={cls}
              >
                <Icon className="size-3.5" />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Shared modal dialog for renaming a sidebar conversation or project thread. */
export function ThreadRenameDialog({
  open,
  value,
  onValueChange,
  onClose,
  onSubmit,
}: {
  open: boolean;
  value: string;
  onValueChange: (value: string) => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  const { t } = useI18n();
  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onClose();
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="w-[min(360px,calc(100vw-2rem))] gap-3 rounded-lg p-4 sm:max-w-[360px]"
      >
        <DialogHeader className="gap-1 text-left">
          <DialogTitle className="text-base">{t.common.rename}</DialogTitle>
        </DialogHeader>
        <Input
          value={value}
          onChange={(e) => onValueChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !isIMEComposing(e)) {
              e.preventDefault();
              onSubmit();
            }
          }}
          autoFocus
          className="h-8 text-sm"
        />
        <DialogFooter className="mt-1 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button type="button" variant="outline" size="sm" onClick={onClose}>
            {t.common.cancel}
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!value.trim()}
            onClick={onSubmit}
          >
            {t.common.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
