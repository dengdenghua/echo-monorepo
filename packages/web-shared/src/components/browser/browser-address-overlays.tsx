import type { RefObject } from "react";
import {
  ClockIcon,
  ExternalLinkIcon,
  SearchIcon,
  ShieldCheckIcon,
  StarIcon,
  Trash2Icon,
} from "lucide-react";

import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";

export interface AddressSuggestionItem {
  url: string;
  title?: string;
  favicon?: string;
  source: "bookmark" | "history" | "search";
}

export function SiteInfoPopover({
  open,
  onToggle,
  siteInfoBtnRef,
  siteInfoPanelRef,
  siteOrigin,
  activeUrl,
  siteDataStatus,
  onClearCurrentSite,
  onOpenExternal,
}: {
  open: boolean;
  onToggle: () => void;
  siteInfoBtnRef: RefObject<HTMLButtonElement | null>;
  siteInfoPanelRef: RefObject<HTMLDivElement | null>;
  siteOrigin: string | null;
  activeUrl?: string;
  siteDataStatus: string | null;
  onClearCurrentSite: () => void;
  onOpenExternal: () => void;
}) {
  const { t } = useI18n();
  const ub = t.browser.urlBar;

  return (
    <div className="relative">
      <button
        ref={siteInfoBtnRef}
        onClick={onToggle}
        className={cn(
          "grid size-7 place-items-center rounded-md transition-colors",
          open
            ? "bg-primary/10 text-primary"
            : "text-muted-foreground hover:bg-foreground/5 hover:text-foreground",
        )}
        title={ub.siteInfo}
        aria-label={ub.siteInfo}
      >
        <ShieldCheckIcon className="size-3.5" />
      </button>
      {open && (
        <div
          ref={siteInfoPanelRef}
          className="absolute right-0 top-full z-50 mt-2 w-[320px] max-w-[calc(100vw-1rem)] rounded-xl bg-popover p-3 text-popover-foreground shadow-lg"
        >
          <div className="flex items-start gap-2.5">
            <div className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
              <ShieldCheckIcon className="size-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">{ub.siteInfo}</div>
              <div className="mt-0.5 truncate text-xs text-muted-foreground">
                {siteOrigin || activeUrl}
              </div>
            </div>
          </div>
          <div className="mt-3 rounded-lg bg-muted/50 px-3 py-2 text-xs leading-5 text-muted-foreground">
            {ub.siteInfoDesc}
          </div>
          {siteDataStatus && (
            <div className="mt-2 rounded-lg border border-border-default px-3 py-2 text-xs text-muted-foreground">
              {siteDataStatus}
            </div>
          )}
          <div className="mt-3 flex items-center gap-2">
            <button
              onClick={onClearCurrentSite}
              className="flex h-8 flex-1 items-center justify-center gap-1.5 border border-border-default bg-background text-xs font-medium text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2Icon className="size-3.5" />
              {ub.clearData}
            </button>
            <button
              onClick={onOpenExternal}
              className="flex h-8 flex-1 items-center justify-center gap-1.5 bg-primary text-xs font-medium text-primary-foreground transition-colors hover:bg-primary/90"
            >
              <ExternalLinkIcon className="size-3.5" />
              {ub.openExternally}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function AddressSuggestionsList({
  suggestions,
  suggestionIndex,
  searchEngineName,
  onHoverIndex,
  onPick,
  onSubmit,
  draft,
}: {
  suggestions: readonly AddressSuggestionItem[];
  suggestionIndex: number;
  searchEngineName: string;
  onHoverIndex: (index: number) => void;
  onPick: (url: string) => void;
  onSubmit: () => void;
  draft: string;
}) {
  const { t } = useI18n();
  const ub = t.browser.urlBar;

  return (
    <div className="absolute left-0 right-0 top-full z-40 mt-2 overflow-hidden rounded-xl bg-popover py-1.5 text-popover-foreground shadow-lg">
      {suggestions.map((item, index) => {
        const active = index === suggestionIndex;
        const Icon =
          item.source === "bookmark"
            ? StarIcon
            : item.source === "search"
              ? SearchIcon
              : ClockIcon;
        return (
          <button
            key={`${item.source}-${item.url}`}
            onMouseEnter={() => onHoverIndex(index)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(item.url)}
            className={cn(
              "flex w-full items-center gap-2 px-3 py-2 text-left transition-colors",
              active ? "bg-primary/10" : "hover:bg-muted/70",
            )}
          >
            {item.favicon ? (
              <img
                src={item.favicon}
                alt=""
                className="size-4 shrink-0 rounded-sm"
                onError={(e) => (e.currentTarget.style.display = "none")}
              />
            ) : (
              <Icon className="size-4 shrink-0 text-muted-foreground" />
            )}
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-medium">
                {item.title || item.url}
              </div>
              {item.source === "search" ? null : (
                <div className="truncate text-mini text-muted-foreground">
                  {item.url}
                </div>
              )}
            </div>
            <div className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-micro text-muted-foreground">
              {item.source === "bookmark"
                ? ub.bookmarkLabel
                : item.source === "search"
                  ? searchEngineName
                  : ub.historyLabel}
            </div>
          </button>
        );
      })}
      <button
        onMouseDown={(e) => e.preventDefault()}
        onClick={onSubmit}
        className="mt-1 flex w-full items-center gap-2 border-t border-border-default px-3 py-2 text-left text-xs text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
      >
        <SearchIcon className="size-4" />
        {ub.searchOrOpen(draft.trim())}
      </button>
    </div>
  );
}
