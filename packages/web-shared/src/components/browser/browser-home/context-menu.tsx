/** Desktop right-click context menu extracted from ``browser-home.tsx``. */

import {
  Edit3,
  LayoutGridIcon,
  Maximize2,
  Minimize2,
  Plus,
  SettingsIcon,
  Trash2,
  type LucideIcon,
} from "lucide-react";

import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";

import type { ContextMenuState } from "./catalog";

function MenuItem({
  icon: Icon,
  label,
  active,
  danger,
  shortcut,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  danger?: boolean;
  shortcut?: string;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "w-full flex items-center gap-3 px-4 py-2 text-sm transition-colors",
        active
          ? "bg-accent text-accent-foreground"
          : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
        danger && "text-destructive hover:bg-destructive/10",
      )}
    >
      <Icon className="w-4 h-4 flex-shrink-0" />
      <span className="flex-1 text-left">{label}</span>
      {shortcut && (
        <span className="text-xs text-muted-foreground">{shortcut}</span>
      )}
    </button>
  );
}

export function ContextMenu({
  state,
  onClose,
  onEdit,
  onDelete,
  onResize,
  onEditHome,
  onAddWidget,
  onAddIcon,
  onOpenSettings,
  currentSize,
}: {
  state: ContextMenuState;
  onClose: () => void;
  onEdit: (id: string) => void;
  onDelete: (id: string) => void;
  onResize: (id: string, size: string) => void;
  onEditHome: () => void;
  onAddWidget: () => void;
  onAddIcon: () => void;
  onOpenSettings: () => void;
  currentSize?: string;
}) {
  const { t } = useI18n();
  const wt = t.browser.webviewTab;

  if (!state.visible) return null;

  const isIcon = state.targetType === "icon";
  const isWidget = state.targetType === "widget";
  const isFolder = state.targetType === "folder";

  return (
    <>
      <div
        className="fixed inset-0 z-40"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        className="fixed z-50 bg-popover text-popover-foreground border border-border-subtle rounded-lg py-2 min-w-[160px] shadow-[var(--shadow-md)]"
        style={{ left: state.x, top: state.y }}
      >
        {isIcon && (
          <>
            <MenuItem
              icon={Edit3}
              label={wt.ctxEditIcon}
              onClick={() => {
                onEdit(state.targetId!);
                onClose();
              }}
            />
            <MenuItem
              icon={Trash2}
              label={wt.ctxDelete}
              danger
              onClick={() => {
                onDelete(state.targetId!);
                onClose();
              }}
            />
          </>
        )}
        {isWidget && (
          <>
            <MenuItem
              icon={Edit3}
              label={wt.ctxEditWidget}
              onClick={() => {
                onEdit(state.targetId!);
                onClose();
              }}
            />
            <MenuItem
              icon={Trash2}
              label={wt.ctxDelete}
              danger
              onClick={() => {
                onDelete(state.targetId!);
                onClose();
              }}
            />
            <div className="h-px bg-muted my-2" />
            <MenuItem
              icon={Minimize2}
              label={wt.ctxSizeSmall}
              active={currentSize === "small"}
              onClick={() => {
                onResize(state.targetId!, "small");
                onClose();
              }}
            />
            <MenuItem
              icon={LayoutGridIcon}
              label={wt.ctxSizeMedium}
              active={currentSize === "medium"}
              onClick={() => {
                onResize(state.targetId!, "medium");
                onClose();
              }}
            />
            <MenuItem
              icon={Maximize2}
              label={wt.ctxSizeLarge}
              active={currentSize === "large"}
              onClick={() => {
                onResize(state.targetId!, "large");
                onClose();
              }}
            />
          </>
        )}
        {isFolder && (
          <>
            <MenuItem
              icon={Edit3}
              label={wt.ctxEditFolder}
              onClick={() => {
                onEdit(state.targetId!);
                onClose();
              }}
            />
            <MenuItem
              icon={Trash2}
              label={wt.ctxDelete}
              danger
              onClick={() => {
                onDelete(state.targetId!);
                onClose();
              }}
            />
          </>
        )}
        {state.targetType === "background" && (
          <>
            <MenuItem
              icon={LayoutGridIcon}
              label={wt.ctxEditHome}
              onClick={() => {
                onEditHome();
                onClose();
              }}
            />
            <MenuItem
              icon={Plus}
              label={wt.ctxAddWidget}
              onClick={() => {
                onAddWidget();
                onClose();
              }}
            />
            <MenuItem
              icon={Plus}
              label={wt.ctxAddIcon}
              onClick={() => {
                onAddIcon();
                onClose();
              }}
            />
            <div className="h-px bg-muted my-2" />
            <MenuItem
              icon={SettingsIcon}
              label={wt.ctxSettings}
              onClick={() => {
                onOpenSettings();
                onClose();
              }}
            />
          </>
        )}
      </div>
    </>
  );
}
