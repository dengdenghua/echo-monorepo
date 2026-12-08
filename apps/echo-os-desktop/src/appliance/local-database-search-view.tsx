import { useEffect, useState } from "react";
import { FileSearchIcon, MessageSquarePlusIcon } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { quoteDatabaseFiles } from "@/core/composer-file-inbox";
import {
  nasResourceId,
  nasResourceSelectionKey,
  type NASManifest,
  type NASSearchHit,
} from "@/core/storage/api";
import { basename } from "@/lib/path-utils";
import { cn } from "@/lib/utils";
import { QuickFileActions, ToolbarSearch } from "./local-database-shared";

export function SearchResultsView({
  hits,
  query,
  setQuery,
  runSearch,
  isSearching,
  manifest,
  message,
  libraryLabel,
  onBack,
}: {
  hits: NASSearchHit[];
  query: string;
  setQuery: (value: string) => void;
  runSearch: () => void;
  isSearching: boolean;
  manifest: NASManifest | null;
  message?: string | null;
  libraryLabel: string;
  onBack: () => void;
}) {
  const [, setLibraryParams] = useSearchParams();
  const hasHits = hits.length > 0;
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  useEffect(() => setSelectedPaths(new Set()), [hits]);
  const quoteSelected = () => {
    const selectedHits = hits.filter((hit) =>
      selectedPaths.has(nasResourceSelectionKey(hit)),
    );
    if (selectedHits.length === 0) return;
    quoteDatabaseFiles(
      selectedHits.map((hit) => hit.path),
      null,
      selectedHits.map((hit) => nasResourceId(hit)),
    );
  };
  return (
    <>
      <div className="flex shrink-0 flex-col gap-2 border-b border-border bg-muted/50 px-3 py-2 lg:h-[60px] lg:flex-row lg:items-center lg:justify-between lg:gap-3 lg:px-4 lg:py-0">
        <div className="flex min-w-0 items-center gap-3">
          <Button
            size="sm"
            variant="ghost"
            className="h-8 shrink-0 rounded-lg bg-card px-2 shadow-[var(--shadow-xs)] ring-1 ring-border"
            onClick={onBack}
          >
            返回{libraryLabel}
          </Button>
          <div className="min-w-0">
            <div className="text-sm font-semibold">
              {hasHits ? "搜索结果" : "检索状态"}
            </div>
            <div className="mt-0.5 truncate text-xs text-muted-foreground">
              {hasHits
                ? `“${query}” · 本机索引命中 ${hits.length} 条，引用前不会进入任务上下文`
                : `“${query}” · 本机资料官未返回命中`}
            </div>
          </div>
        </div>
        <div className="flex min-w-0 items-center gap-2">
          <ToolbarSearch
            label="继续搜索："
            query={query}
            setQuery={setQuery}
            runSearch={runSearch}
            isSearching={isSearching}
            manifest={manifest}
          />
          <Button
            size="sm"
            className="h-9 shrink-0 rounded-lg bg-black px-3 text-white hover:bg-black/85"
            disabled={selectedPaths.size === 0}
            onClick={quoteSelected}
          >
            <MessageSquarePlusIcon className="size-4" />
            引用选中{selectedPaths.size > 0 ? ` (${selectedPaths.size})` : ""}
          </Button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto bg-muted/50 p-5">
        {hasHits ? (
          <div className="overflow-hidden rounded-lg bg-card shadow-[var(--shadow-xs)] ring-1 ring-border">
            {hits.map((hit, index) => (
              <div
                key={hit.chunk_id}
                className="flex w-full items-center gap-3 border-b border-border/40 px-4 py-3 text-left last:border-b-0 hover:bg-muted"
              >
                <button
                  type="button"
                  aria-label={`选择 ${hit.title || basename(hit.path)}`}
                  aria-pressed={selectedPaths.has(nasResourceSelectionKey(hit))}
                  onClick={() =>
                    setSelectedPaths((current) => {
                      const next = new Set(current);
                      const selectionKey = nasResourceSelectionKey(hit);
                      if (next.has(selectionKey)) next.delete(selectionKey);
                      else next.add(selectionKey);
                      return next;
                    })
                  }
                  className={cn(
                    "grid size-5 shrink-0 place-items-center rounded border text-[11px] transition-colors",
                    selectedPaths.has(nasResourceSelectionKey(hit))
                      ? "border-foreground bg-foreground text-background"
                      : "border-border bg-card hover:border-foreground/50",
                  )}
                >
                  {selectedPaths.has(nasResourceSelectionKey(hit)) ? "✓" : ""}
                </button>
                <FileSearchIcon className="size-5 shrink-0 text-primary" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">
                    {hit.title || basename(hit.path)}
                  </div>
                  <div className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
                    {hit.snippet}
                  </div>
                  <div className="mt-1 truncate text-xs text-muted-foreground/75">
                    {hit.path}
                  </div>
                </div>
                <Badge variant="outline" className="rounded-full border-border">
                  #{index + 1}
                </Badge>
                <QuickFileActions
                  item={{
                    name: hit.title || basename(hit.path),
                    path: hit.path,
                    resourceId: nasResourceId(hit),
                  }}
                />
              </div>
            ))}
          </div>
        ) : (
          <div className="flex min-h-[340px] flex-col items-center justify-center rounded-lg bg-card px-6 text-center shadow-[var(--shadow-xs)] ring-1 ring-border">
            <div className="grid size-14 place-items-center rounded-lg bg-warning/5 text-warning">
              <FileSearchIcon className="size-6" />
            </div>
            <div className="mt-4 text-base font-semibold">
              {message?.includes("not attached")
                ? "本机检索引擎尚未接入"
                : "没有找到匹配资料"}
            </div>
            <p className="mt-2 max-w-md text-sm leading-6 text-muted-foreground">
              {message ??
                "换一个关键词，或先在“授权目录”里添加文件夹并运行索引。"}
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                className="rounded-lg bg-muted"
                onClick={() => {
                  setLibraryParams((previous) => {
                    const next = new URLSearchParams(previous);
                    next.set("library", "sources");
                    return next;
                  });
                }}
              >
                查看授权目录
              </Button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
