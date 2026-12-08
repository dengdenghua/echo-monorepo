import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { preserveWorkbenchPresentation } from "@/core/router/desktop-workspace-route";
import {
  ChevronRightIcon,
  DatabaseIcon,
  FileTextIcon,
  FolderIcon,
  NetworkIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { useI18n } from "@/core/i18n/hooks";
import { knowledgeWorkspaceCopy } from "@/core/i18n/locales/knowledge-workspace";
import {
  isNASUnavailableError,
  listNASDirectory,
  NASRequestTimeoutError,
  type NASManifest,
} from "@/core/storage/api";
import { serviceErrorMessage } from "@/core/utils/service-error";
import { cn } from "@/lib/utils";

import { ToolbarSearch } from "./storage-file-ui";
import { formatBytes, type DiskItem } from "./storage-helpers";

export function LocalDiskView({
  query,
  setQuery,
  runSearch,
  isSearching,
  manifest,
  storageEnabled = true,
  pluginInactiveReason = null,
}: {
  query: string;
  setQuery: (value: string) => void;
  runSearch: () => void;
  isSearching: boolean;
  manifest: NASManifest | null;
  storageEnabled?: boolean;
  pluginInactiveReason?: "uninstalled" | "disabled" | null;
}) {
  const [pathStack, setPathStack] = useState<Array<{ name: string; path: string }>>([]);
  const currentPath = pathStack[pathStack.length - 1]?.path ?? "";
  const [entries, setEntries] = useState<DiskItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [browseRevision, setBrowseRevision] = useState(0);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const lastBrowseFailedRef = useRef(false);
  const { t, locale } = useI18n();
  const { search } = useLocation();
  const wsCopy = knowledgeWorkspaceCopy(locale).storage;
  const directoryUnavailable = t.storage.service.directoryUnavailable;
  const manifestOnline = Boolean(manifest);
  const prevManifestOnlineRef = useRef(manifestOnline);

  useEffect(() => {
    const becameOnline = manifestOnline && !prevManifestOnlineRef.current;
    prevManifestOnlineRef.current = manifestOnline;
    if (becameOnline && lastBrowseFailedRef.current) {
      setRetryNonce((prev) => prev + 1);
    }
  }, [manifestOnline]);

  useEffect(() => {
    if (!storageEnabled || pluginInactiveReason) {
      setEntries([]);
      setBrowseError(null);
      setIsLoading(false);
      lastBrowseFailedRef.current = false;
      return;
    }
    let cancelled = false;
    const load = async () => {
      setIsLoading(true);
      setBrowseError(null);
      lastBrowseFailedRef.current = false;
      try {
        const body = await listNASDirectory(currentPath);
        if (cancelled) return;
        setEntries(
          body.map((entry) => ({
            name: entry.name,
            path: entry.path,
            type: entry.type === "dir" ? "文件夹" : "文件",
            size: entry.type === "dir" ? "—" : formatBytes(entry.size ?? 0),
            icon: entry.type === "dir" ? FolderIcon : FileTextIcon,
            isDirectory: entry.type === "dir",
          })),
        );
      } catch (error) {
        if (!cancelled) {
          lastBrowseFailedRef.current = true;
          setBrowseError(
            error instanceof NASRequestTimeoutError
              ? wsCopy.directoryTimeout
              : isNASUnavailableError(error)
                ? directoryUnavailable
                : serviceErrorMessage(error),
          );
          setEntries([]);
        }
      } finally {
        if (!cancelled) setIsLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [
    currentPath,
    browseRevision,
    retryNonce,
    directoryUnavailable,
    pluginInactiveReason,
    storageEnabled,
    wsCopy.directoryTimeout,
  ]);

  if (pluginInactiveReason) {
    const title =
      pluginInactiveReason === "uninstalled"
        ? wsCopy.uninstalledTitle
        : wsCopy.disabledTitle;
    const body =
      pluginInactiveReason === "uninstalled"
        ? wsCopy.uninstalledBody
        : wsCopy.disabledBody;
    return (
      <div
        data-testid="knowledge-inactive-onboarding"
        className="flex min-h-0 flex-1 flex-col items-center justify-center bg-card px-6 py-12 text-center"
      >
        <div className="grid size-12 place-items-center rounded-xl bg-muted text-muted-foreground">
          <DatabaseIcon className="size-6" />
        </div>
        <h2 className="mt-4 text-base font-semibold text-foreground">
          {title}
        </h2>
        <p className="mt-2 max-w-md text-sm leading-6 text-muted-foreground">
          {body}
        </p>
        <div className="mt-5">
          <Button asChild size="sm" variant="outline">
            <Link to={preserveWorkbenchPresentation("/workspace/knowledge", search)}>
              <NetworkIcon className="size-3.5" />
              {wsCopy.openKnowledgeGraph}
            </Link>
          </Button>
        </div>
      </div>
    );
  }

  const pathParts = pathStack.map((segment) => segment.name);
  const goUp = () => {
    if (pathStack.length > 0) setPathStack((prev) => prev.slice(0, -1));
  };

  return (
    <>
      <div className="flex shrink-0 flex-col gap-2 border-b border-border bg-muted px-3 py-2 lg:h-12 lg:flex-row lg:items-center lg:justify-between lg:gap-3 lg:px-3 lg:py-0">
        <div className="flex min-w-0 flex-wrap items-center text-sm">
          <button
            type="button"
            onClick={() => setPathStack([])}
            className={cn(
              "rounded px-1.5 py-1 transition-colors",
              pathParts.length === 0
                ? "font-semibold text-foreground"
                : "text-muted-foreground hover:bg-background/60 hover:text-foreground",
            )}
          >
            {wsCopy.rootFolder}
          </button>
          {pathParts.map((item, index, items) => (
            <span key={`${index}-${item}`} className="flex min-w-0 items-center">
              <ChevronRightIcon className="mx-0.5 size-3 text-muted-foreground" />
              <button
                type="button"
                onClick={() => setPathStack((prev) => prev.slice(0, index + 1))}
                className={cn(
                  "max-w-32 truncate rounded px-1.5 py-1",
                  index === items.length - 1
                    ? "font-semibold text-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {item}
              </button>
            </span>
          ))}
          <button
            type="button"
            onClick={goUp}
            disabled={pathParts.length === 0}
            className="ml-1 rounded px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted disabled:opacity-30"
          >
            返回上一级
          </button>
          <span className="ml-1 text-xs text-muted-foreground">
            ·{" "}
            {isLoading
              ? "正在读取"
              : browseError
                ? "未读取"
                : `${entries.length} 项`}
          </span>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <ToolbarSearch
            label="在当前位置中搜索："
            query={query}
            setQuery={setQuery}
            runSearch={runSearch}
            isSearching={isSearching}
            manifest={manifest}
          />
        </div>
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-card">
          <div className="grid shrink-0 grid-cols-[minmax(0,1fr)_120px_96px_36px] gap-3 border-b border-border bg-muted/30 px-3 py-2 text-xs font-medium text-muted-foreground">
            <span>名称</span>
            <span>类型</span>
            <span>项目</span>
            <span />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {isLoading ? (
              <div className="px-4 py-12 text-center text-sm text-muted-foreground">
                正在读取目录…
              </div>
            ) : entries.length > 0 ? (
              entries.map((item) => (
                <LocalDiskEntryRow
                  key={item.path}
                  item={item}
                  onOpen={
                    item.isDirectory
                      ? () =>
                          setPathStack((prev) => [
                            ...prev,
                            { name: item.name, path: item.path },
                          ])
                      : undefined
                  }
                />
              ))
            ) : (
              <div className="px-4 py-12 text-center text-sm text-muted-foreground">
                {browseError ? "无法读取当前目录" : "当前目录为空"}
              </div>
            )}
          </div>
          <div className="shrink-0 border-t border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            {browseError && (
              <Button
                variant="outline"
                size="sm"
                className="mr-3"
                onClick={() => setBrowseRevision((value) => value + 1)}
              >
                重试读取
              </Button>
            )}
            {browseError ||
              (manifest
                ? "本地路径与索引已连接。"
                : isLoading
                  ? "正在连接目录服务…"
                  : "目录服务尚未连接。")}
          </div>
        </div>
      </div>
    </>
  );
}

function LocalDiskEntryRow({
  item,
  onOpen,
}: {
  item: DiskItem;
  onOpen?: () => void;
}) {
  const Icon = item.icon;
  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={!onOpen}
      className="grid w-full grid-cols-[minmax(0,1fr)_120px_96px_36px] items-center gap-3 border-b border-black/[0.035] px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted disabled:cursor-default disabled:hover:bg-transparent"
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground ring-1 ring-border">
          <Icon className="size-4" />
        </span>
        <span className="min-w-0">
          <span title={item.name} className="block truncate font-medium">
            {item.name}
          </span>
          <span
            title={item.path}
            className="block truncate text-xs text-muted-foreground"
          >
            {item.path}
          </span>
        </span>
      </span>
      <span className="truncate text-xs text-muted-foreground">
        {item.type}
      </span>
      <span className="truncate text-xs text-muted-foreground">
        {item.size}
      </span>
      {onOpen ? (
        <ChevronRightIcon className="ml-auto size-4 text-muted-foreground" />
      ) : (
        <span />
      )}
    </button>
  );
}
