import {
  ChevronDownIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  ShieldQuestionIcon,
  ClipboardListIcon,
} from "lucide-react";

import { useConfirmDialog } from "@/components/ui/confirm-dialog";
import type { PermissionMode } from "@/core/permissions";
import { useI18n } from "@/core/i18n/hooks";
import { permissionScopeCopy } from "@/core/i18n/locales/permission-scope";
import { isolatedExecutionCopy } from "@/core/i18n/locales/isolated-execution";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

const MODE_ICONS = {
  autoSandbox: ShieldCheckIcon,
  default: ShieldQuestionIcon,
  acceptEdits: ShieldCheckIcon,
  bypassPermissions: ShieldAlertIcon,
  plan: ClipboardListIcon,
};

const PERMISSION_OPTIONS: PermissionMode[] = [
  "autoSandbox",
  "default",
  "acceptEdits",
  "bypassPermissions",
];

interface PermissionIndicatorProps {
  mode: PermissionMode;
  onModeChange: (mode: PermissionMode) => void;
  disabled?: boolean;
  className?: string;
  compact?: boolean;
  activeTask?: boolean;
}

const PERMISSION_TRIGGER_TONE =
  "border-transparent bg-transparent text-muted-foreground hover:border-border-default hover:bg-muted/55 hover:text-foreground";

export function PermissionIndicator({
  mode,
  onModeChange,
  disabled = false,
  className,
  compact = false,
  activeTask = false,
}: PermissionIndicatorProps) {
  const { t, locale } = useI18n();
  const { confirm, confirmDialog } = useConfirmDialog();
  const scope = permissionScopeCopy(locale);
  const labels: Record<PermissionMode, { label: string; description: string }> =
    {
      autoSandbox: isolatedExecutionCopy(locale),
      default: {
        label: t.chatInputBox.permissionModeDefault,
        description: t.chatInputBox.permissionModeDefaultDesc,
      },
      acceptEdits: {
        label: t.chatInputBox.permissionModeAcceptEdits,
        description: t.chatInputBox.permissionModeAcceptEditsDesc,
      },
      bypassPermissions: {
        label: t.chatInputBox.permissionModeBypass,
        description: t.chatInputBox.permissionModeBypassDesc,
      },
      plan: {
        label: t.chatInputBox.permissionModePlan,
        description: t.chatInputBox.permissionModePlanDesc,
      },
    };
  const current = labels[mode] ?? labels.default;
  const CurrentIcon = MODE_ICONS[mode];
  const isBypassMode = mode === "bypassPermissions";
  const controlLabel = activeTask
    ? scope.label
    : t.chatInputBox.permissionModeLabel;
  const options = PERMISSION_OPTIONS;

  const handleModeChange = async (value: string) => {
    const nextMode = value as PermissionMode;
    if (nextMode === "bypassPermissions") {
      const accepted = await confirm({
        title: t.chatInputBox.permissionModeBypassConfirmTitle,
        description: `${t.chatInputBox.permissionModeBypassConfirmDesc}${activeTask ? ` ${scope.hint}` : ""}`,
        confirmLabel: t.chatInputBox.permissionModeBypassConfirmAction,
        destructive: false,
      });
      if (!accepted) return;
    }
    if (nextMode !== mode) onModeChange(nextMode);
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            data-testid="permission-mode-trigger"
            className={cn(
              "flex items-center gap-1.5 text-ui font-medium transition-colors duration-base disabled:cursor-not-allowed disabled:opacity-50",
              isBypassMode
                ? "h-[42px] rounded-lg border border-warning/35 bg-warning/10 px-2 text-warning hover:bg-warning/15 sm:h-8"
                : compact
                  ? "h-[42px] rounded-lg px-1.5 text-muted-foreground hover:bg-muted/55 hover:text-foreground sm:h-8"
                  : cn(
                      "h-[42px] min-w-[42px] justify-center rounded-lg px-2.5 sm:h-8 sm:min-w-0",
                      PERMISSION_TRIGGER_TONE,
                    ),
              className,
            )}
            title={`${controlLabel}: ${current.description}${activeTask ? ` ${scope.hint}` : ""}`}
            aria-label={`${controlLabel}: ${current.label}`}
          >
            <CurrentIcon
              aria-hidden="true"
              className={cn(
                "size-3.5 shrink-0",
                isBypassMode ? "text-warning" : "opacity-75",
              )}
            />
            {/* Phones keep the composer toolbar on one row: the icon carries the
                mode (named for screen readers), except the full-access warning. */}
            <span className={cn(!isBypassMode && "max-sm:hidden")}>
              {activeTask ? scope.prefix : ""}
              {current.label}
            </span>
            <ChevronDownIcon
              className={cn(
                "size-3 opacity-35",
                !isBypassMode && "max-sm:hidden",
              )}
            />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          data-testid="permission-mode-menu"
          side="top"
          align="start"
          className="w-80 max-w-[calc(100vw-2rem)]"
        >
          <DropdownMenuLabel className="text-ui text-muted-foreground">
            {controlLabel}
          </DropdownMenuLabel>
          {activeTask && (
            <p
              data-testid="permission-scope-hint"
              className="px-2 pb-2 text-xs leading-5 text-muted-foreground"
            >
              {scope.hint}
            </p>
          )}
          <DropdownMenuRadioGroup value={mode} onValueChange={handleModeChange}>
            {options.map((option) => {
              const OptionIcon = MODE_ICONS[option];
              const item = labels[option];
              return (
                <DropdownMenuRadioItem
                  key={option}
                  data-testid={`permission-mode-option-${option}`}
                  value={option}
                  className={cn(
                    "items-start gap-2 py-2.5 text-left",
                    option === "bypassPermissions" &&
                      "text-warning focus:bg-warning/10 focus:text-warning dark:focus:text-warning",
                  )}
                  aria-label={`${item.label}: ${item.description}`}
                >
                  <OptionIcon
                    aria-hidden="true"
                    className="mt-0.5 size-4 shrink-0"
                  />
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5 text-ui font-medium leading-5">
                      {item.label}
                    </span>
                    <span className="block text-ui leading-5 text-muted-foreground">
                      {item.description}
                    </span>
                  </span>
                </DropdownMenuRadioItem>
              );
            })}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {confirmDialog}
    </>
  );
}
