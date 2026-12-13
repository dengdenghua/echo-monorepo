import {
  BookOpenIcon,
  BotIcon,
  BracesIcon,
  DatabaseIcon,
  FileIcon,
  FolderIcon,
  GitBranchIcon,
  GlobeIcon,
  HardDriveIcon,
  HistoryIcon,
  Loader2Icon,
  PackageIcon,
  PuzzleIcon,
  TerminalIcon,
  UserIcon,
  ZapIcon,
} from "lucide-react";
import { useEffect, useRef } from "react";

import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";
import type { MentionCategory, MentionItem } from "./mention-autocomplete";

const CATEGORY_ICONS: Record<string, React.ElementType> = {
  file: FileIcon,
  symbol: BracesIcon,
  folder: FolderIcon,
  "git-branch": GitBranchIcon,
  "git-commit": GitBranchIcon,
  book: BookOpenIcon,
  globe: GlobeIcon,
  terminal: TerminalIcon,
  braces: BracesIcon,
  agent: BotIcon,
  user: UserIcon,
  plugin: PuzzleIcon,
  skill: ZapIcon,
  pack: PackageIcon,
  database: DatabaseIcon,
  session: HistoryIcon,
  drive: HardDriveIcon,
};

// ECHO: categories are told apart by icon and label, never by colour, and
// state colours (warning, breach, nano…) stay reserved for states.
const MENTION_ICON_CLASS = "text-muted-foreground";

interface MentionAutocompletePopupProps {
  items: MentionItem[];
  selectedIndex: number;
  isLoading?: boolean;
  mentionQuery?: string;
  onSelect?: (item: MentionItem) => void;
  className?: string;
}

export function MentionAutocompletePopup({
  items,
  selectedIndex,
  isLoading,
  mentionQuery,
  onSelect,
  className,
}: MentionAutocompletePopupProps) {
  const { t } = useI18n();
  const listRef = useRef<HTMLDivElement>(null);

  // Scroll selected item into view
  useEffect(() => {
    if (!listRef.current) return;
    const selected = listRef.current.querySelector(
      `[data-mention-index="${selectedIndex}"]`,
    );
    if (selected) {
      selected.scrollIntoView({ block: "nearest" });
    }
  }, [selectedIndex]);

  if (!isLoading && items.length === 0 && !mentionQuery) {
    return null;
  }

  return (
    <div
      className={cn(
        "bg-popover text-popover-foreground absolute bottom-full left-0 z-50 mb-1 w-80 max-w-full overflow-hidden rounded-lg border shadow-[var(--shadow-md)]",
        className,
      )}
    >
      {/* Header */}
      <div className="border-b px-3 py-1.5">
        <div className="text-muted-foreground flex items-center gap-1.5 text-xs font-medium uppercase">
          <span>@</span>
          <span>{t.mentions.mentions}</span>
          {mentionQuery && (
            <>
              <span className="text-muted-foreground">|</span>
              <span className="truncate text-foreground normal-case tracking-normal font-normal">
                {mentionQuery}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Items */}
      <div ref={listRef} className="max-h-72 overflow-y-auto p-1">
        {isLoading && items.length === 0 ? (
          <div className="text-muted-foreground flex items-center justify-center gap-2 py-4 text-xs">
            <Loader2Icon className="size-3.5 animate-spin" />
            <span>{t.mentions.searching}</span>
          </div>
        ) : items.length === 0 ? (
          <div className="text-muted-foreground py-4 text-center text-xs">
            {t.mentions.noResults}
          </div>
        ) : (
          items.map((item, index) => {
            const IconComponent =
              CATEGORY_ICONS[item.icon] ||
              CATEGORY_ICONS[item.type] ||
              FileIcon;
            const colorClass = MENTION_ICON_CLASS;
            const isSelected = index === selectedIndex;

            return (
              <button
                key={`${item.type}-${item.value}-${index}`}
                type="button"
                data-mention-index={index}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors",
                  isSelected
                    ? "bg-accent text-accent-foreground"
                    : "hover:bg-accent/50",
                )}
                onClick={() => onSelect?.(item)}
              >
                <div
                  className={cn(
                    "flex size-6 shrink-0 items-center justify-center overflow-hidden rounded",
                    isSelected ? "bg-accent-foreground/10" : "bg-muted",
                  )}
                >
                  {item.avatarUrl ? (
                    <img
                      src={item.avatarUrl}
                      alt={item.label}
                      className="size-full object-cover"
                    />
                  ) : (
                    <IconComponent className={cn("size-3.5", colorClass)} />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium text-sm leading-tight">
                    {item.label}
                  </div>
                  {item.description && (
                    <div className="text-muted-foreground truncate text-xs leading-tight">
                      {item.type === "pack"
                        ? t.mentions.skillPack(
                            item.description.replace(/^Bundled skills:\s*/, ""),
                          )
                        : item.description}
                    </div>
                  )}
                </div>
                {item.value.endsWith(":") && (
                  <div className="text-muted-foreground text-xs">&rsaquo;</div>
                )}
              </button>
            );
          })
        )}
      </div>

      {/* Footer hint */}
      <div className="border-t px-3 py-1">
        <div className="text-muted-foreground flex items-center gap-3 text-xs">
          <span>
            <kbd className="bg-muted rounded px-1 font-mono text-xs">
              &uarr;&darr;
            </kbd>{" "}
            {t.mentions.navigate}
          </span>
          <span>
            <kbd className="bg-muted rounded px-1 font-mono text-xs">Tab</kbd>{" "}
            {t.mentions.select}
          </span>
          <span>
            <kbd className="bg-muted rounded px-1 font-mono text-xs">Esc</kbd>{" "}
            {t.mentions.close}
          </span>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// Mention Badge (inline chip for rendered mentions in messages)
// ============================================================================

interface MentionBadgeProps {
  type: MentionCategory;
  reference: string;
  className?: string;
}

export function MentionBadge({
  type,
  reference,
  className,
}: MentionBadgeProps) {
  const IconComponent =
    CATEGORY_ICONS[type] || FileIcon;
  const colorClass = MENTION_ICON_CLASS;

  return (
    <span
      className={cn(
        "bg-accent/60 text-accent-foreground inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 text-xs font-medium",
        className,
      )}
    >
      <IconComponent className={cn("size-3", colorClass)} />
      <span className="max-w-[200px] truncate">{reference}</span>
    </span>
  );
}
