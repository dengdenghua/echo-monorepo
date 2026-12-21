import {
  CheckIcon,
  ChevronDownIcon,
  CrosshairIcon,
  MessageSquareIcon,
  MonitorIcon,
  XIcon,
} from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";

export interface DesktopModeControlProps {
  activeSurface: "computer" | "guide" | null;
  onSelectSurface: (surface: "computer" | "guide" | null) => void;
  disabled?: boolean;
}

interface DesktopModeOption {
  id: "computer" | "guide" | null;
  testId: string;
  titleZh: string;
  titleEn: string;
  descZh: string;
  descEn: string;
  Icon: typeof MessageSquareIcon;
}

const DESKTOP_MODE_OPTIONS: readonly DesktopModeOption[] = [
  {
    id: null,
    testId: "desktop-mode-option-chat",
    titleZh: "普通对话",
    titleEn: "Chat only",
    descZh: "常规问答与文件处理，不操作桌面",
    descEn: "Standard chat and files, no desktop control",
    Icon: MessageSquareIcon,
  },
  {
    id: "guide",
    testId: "desktop-mode-option-guide",
    titleZh: "同屏指引",
    titleEn: "Screen guide",
    descZh: "只看屏幕并画框提示，不操作键鼠",
    descEn: "Highlight on screen only, never clicks or types",
    Icon: CrosshairIcon,
  },
  {
    id: "computer",
    testId: "desktop-mode-option-computer",
    titleZh: "同屏共驾",
    titleEn: "Desktop co-pilot",
    descZh: "允许直接操作桌面，随时喊停或 Esc×2 接管",
    descEn: "Control desktop windows with instant voice or Esc×2 stop",
    Icon: MonitorIcon,
  },
] as const;

/**
 * Self-explanatory desktop screen mode selector replacing the bare cycling icon.
 * Shows an explicit labeled pill when inactive or active, with a 1-click clear
 * button whenever a desktop surface mode is enabled.
 */
export function DesktopModeControl({
  activeSurface,
  onSelectSurface,
  disabled,
}: DesktopModeControlProps) {
  const { locale } = useI18n();
  const isZh = locale.toLowerCase().startsWith("zh");

  const label =
    activeSurface === "guide"
      ? isZh
        ? "同屏指引"
        : "Screen Guide"
      : activeSurface === "computer"
        ? isZh
          ? "同屏共驾"
          : "Co-Pilot"
        : isZh
          ? "同屏"
          : "Screen";

  const TriggerIcon =
    activeSurface === "guide" ? CrosshairIcon : MonitorIcon;

  return (
    <div
      className={cn(
        "inline-flex shrink-0 items-center rounded-full transition-colors",
        activeSurface === "guide"
          ? "border border-primary/25 bg-primary/12 text-primary"
          : activeSurface === "computer"
            ? "border border-emerald-500/30 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
            : "border border-transparent",
      )}
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            data-testid="composer-copilot-toggle"
            disabled={disabled}
            aria-pressed={activeSurface !== null}
            aria-label={
              activeSurface === "guide"
                ? isZh
                  ? "同屏指引（仅画框）"
                  : "Screen Guide (highlight only)"
                : activeSurface === "computer"
                  ? isZh
                    ? "同屏共驾"
                    : "Desktop Co-Pilot"
                  : isZh
                    ? "选择同屏模式"
                    : "Choose screen mode"
            }
            title={
              isZh
                ? "切换普通对话 / 同屏指引 / 同屏共驾"
                : "Switch between Chat / Screen Guide / Co-Pilot"
            }
            className={cn(
              "inline-flex h-8 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-40 sm:h-7",
              activeSurface === "guide"
                ? "text-primary hover:bg-primary/18"
                : activeSurface === "computer"
                  ? "text-emerald-700 hover:bg-emerald-500/18 dark:text-emerald-300"
                  : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
              activeSurface !== null && "pr-1.5",
            )}
          >
            <TriggerIcon className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="whitespace-nowrap">{label}</span>
            {activeSurface === "computer" ? (
              <span
                className="size-1.5 shrink-0 rounded-full bg-emerald-500"
                aria-hidden="true"
              />
            ) : null}
            <ChevronDownIcon
              className="size-3 shrink-0 opacity-70"
              aria-hidden="true"
            />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" side="top" className="w-64 p-1.5">
          {DESKTOP_MODE_OPTIONS.map((option) => {
            const selected = activeSurface === option.id;
            const Icon = option.Icon;
            return (
              <DropdownMenuItem
                key={option.testId}
                data-testid={option.testId}
                onSelect={() => onSelectSurface(option.id)}
                className={cn(
                  "flex items-start gap-2.5 rounded-lg px-2.5 py-2",
                  selected && "bg-muted/80",
                )}
              >
                <Icon
                  className={cn(
                    "mt-0.5 size-4 shrink-0",
                    selected ? "text-foreground" : "text-muted-foreground",
                  )}
                  aria-hidden="true"
                />
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-foreground">
                    {isZh ? option.titleZh : option.titleEn}
                  </div>
                  <div className="mt-0.5 text-[11px] leading-snug text-muted-foreground">
                    {isZh ? option.descZh : option.descEn}
                  </div>
                </div>
                {selected ? (
                  <CheckIcon
                    className="mt-0.5 size-3.5 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                ) : null}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>

      {activeSurface !== null ? (
        <button
          type="button"
          data-testid="composer-copilot-clear"
          disabled={disabled}
          onClick={() => onSelectSurface(null)}
          aria-label={isZh ? "退出同屏模式" : "Exit screen mode"}
          title={isZh ? "切回普通对话" : "Back to normal chat"}
          className={cn(
            "mr-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/30 disabled:cursor-not-allowed disabled:opacity-40 sm:size-5",
            activeSurface === "guide"
              ? "text-primary/80 hover:bg-primary/20 hover:text-primary"
              : "text-emerald-700/80 hover:bg-emerald-500/20 hover:text-emerald-800 dark:text-emerald-300/80 dark:hover:text-emerald-200",
          )}
        >
          <XIcon className="size-3" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
