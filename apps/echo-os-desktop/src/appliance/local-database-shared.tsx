import {
  ExternalLinkIcon,
  EyeIcon,
  MessageSquarePlusIcon,
  RefreshCwIcon,
  SearchIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { quoteDatabaseFiles } from "@/core/composer-file-inbox";
import { useI18n } from "@/core/i18n/hooks";
import type { NASManifest } from "@/core/storage/api";
import { cn } from "@/lib/utils";
import { toneClass } from "./local-database-helpers";
import type { FileItem } from "./local-database-types";

export function ToolbarSearch({
  label,
  query,
  setQuery,
  runSearch,
  isSearching,
  manifest,
}: {
  label: string;
  query: string;
  setQuery: (value: string) => void;
  runSearch: () => void;
  isSearching: boolean;
  manifest: NASManifest | null;
}) {
  const { t } = useI18n();
  const copy = t.storage;
  return (
    <div className="flex min-w-0 max-w-full flex-1 items-center gap-1 rounded-md border border-border bg-card px-2 shadow-[var(--shadow-xs)] sm:min-w-[360px]">
      <div className="flex min-w-0 flex-1 items-center">
        <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
        <span className="ml-2 hidden shrink-0 text-xs text-muted-foreground 2xl:inline">
          {label}
        </span>
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") runSearch();
          }}
          placeholder={copy.toolbar.searchPlaceholder}
          className="h-8 min-w-44 border-0 bg-transparent px-1 text-sm shadow-none placeholder:text-xs focus-visible:ring-0"
        />
      </div>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        aria-label={copy.toolbar.searchAria}
        className="h-7 shrink-0 rounded-md px-2"
        onClick={runSearch}
        disabled={isSearching || !manifest}
      >
        {isSearching ? (
          <RefreshCwIcon className="size-3.5 animate-spin" />
        ) : (
          <SearchIcon className="size-3.5" />
        )}
      </Button>
    </div>
  );
}

export function FileCard({
  item,
  onPreview,
}: {
  item: FileItem;
  onPreview?: () => void;
}) {
  const Icon = item.icon;
  return (
    <div className="group flex min-h-20 items-center gap-3 rounded-lg border border-border bg-card p-3 text-left shadow-[var(--shadow-xs)] transition-colors hover:border-border hover:bg-muted/30">
      <div
        className={cn(
          "flex size-11 shrink-0 items-center justify-center rounded-lg",
          toneClass(item.tone),
        )}
      >
        <Icon className="size-5" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-medium">{item.name}</div>
        <div className="mt-1 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <span className="truncate">{item.path}</span>
          <span className="shrink-0">·</span>
          <span className="shrink-0">{item.updated}</span>
        </div>
      </div>
      <div className="hidden shrink-0 text-right text-xs text-muted-foreground xl:block">
        <div>{item.kind}</div>
        <div className="mt-1">{item.size}</div>
      </div>
      <QuickFileActions compact item={item} onPreview={onPreview} />
    </div>
  );
}

export function FileManagerRow({
  item,
  onPreview,
}: {
  item: FileItem;
  onPreview: () => void;
}) {
  const Icon = item.icon;
  return (
    <div className="grid w-full grid-cols-[minmax(180px,1fr)_76px_104px] items-center gap-3 border-b border-border/40 px-3 py-3 text-left last:border-b-0 hover:bg-muted lg:grid-cols-[minmax(220px,1fr)_minmax(140px,220px)_76px_104px] xl:grid-cols-[minmax(240px,1fr)_minmax(180px,260px)_92px_120px_104px]">
      <span className="flex min-w-0 items-center gap-3">
        <span
          className={cn(
            "flex size-8 shrink-0 items-center justify-center rounded-lg",
            toneClass(item.tone),
          )}
        >
          <Icon className="size-4" />
        </span>
        <span className="truncate text-sm font-medium">{item.name}</span>
      </span>
      <span className="hidden truncate text-xs text-muted-foreground lg:block">
        {item.path}
      </span>
      <span className="truncate text-xs text-muted-foreground">
        {item.size}
      </span>
      <span className="hidden truncate text-right text-xs text-muted-foreground xl:block">
        {item.updated}
      </span>
      <QuickFileActions item={item} onPreview={onPreview} />
    </div>
  );
}

export function QuickFileActions({
  compact = false,
  item,
  onPreview,
}: {
  compact?: boolean;
  item?: Pick<FileItem, "name" | "path" | "resourceId">;
  onPreview?: () => void;
}) {
  const { t } = useI18n();
  const copy = t.storage;
  const openPath = async (path: string) => {
    if (window.echo?.desktop) {
      const result = await window.echo.desktop.openItem(path);
      if (!result.ok) throw new Error(result.error || "无法打开文件");
      return;
    }
    throw new Error("请在 ECHO OS 桌面端打开本机文件");
  };
  const quoteInTask = () => {
    if (!item) return;
    quoteDatabaseFiles([item.path], null, [item.resourceId]);
  };
  const buttons = [
    {
      label: copy.preview.actionPreview,
      icon: EyeIcon,
      action: () => (onPreview ? onPreview() : item && openPath(item.path)),
    },
    {
      label: copy.preview.actionQuote,
      icon: MessageSquarePlusIcon,
      action: quoteInTask,
    },
    {
      label: copy.preview.actionLocate,
      icon: ExternalLinkIcon,
      action: () =>
        item && openPath(item.path.replace(/[\\/][^\\/]+$/, "") || item.path),
    },
  ];
  return (
    <span
      className={cn(
        "flex shrink-0 items-center justify-end gap-1",
        compact && "gap-0.5",
      )}
    >
      {buttons.map((action) => {
        const Icon = action.icon;
        return (
          <button
            key={action.label}
            type="button"
            title={action.label}
            aria-label={action.label}
            disabled={!item}
            onClick={() => {
              Promise.resolve(action.action()).catch((error) =>
                toast.error(
                  error instanceof Error ? error.message : "操作失败",
                ),
              );
            }}
            className={cn(
              "grid place-items-center rounded-md text-muted-foreground transition-colors hover:bg-black/[0.06] hover:text-foreground",
              compact ? "size-7" : "size-8",
            )}
          >
            <Icon className={compact ? "size-3.5" : "size-4"} />
          </button>
        );
      })}
    </span>
  );
}
