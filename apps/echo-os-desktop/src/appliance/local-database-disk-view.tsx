import { useEffect, useState } from "react";
import { ChevronRightIcon, FileTextIcon, FolderIcon } from "lucide-react";
import { useSearchParams } from "react-router-dom";
import { quoteDatabaseFiles } from "@/core/composer-file-inbox";
import {
  isNASConnectivityError,
  listNASDirectory,
  NASRequestTimeoutError,
  nasResourceId,
  parseStorageFileResourceId,
  type NASManifest,
} from "@/core/storage/api";
import {
  directoryBreadcrumbs,
  localFileLocation,
  normalizeLocalPath,
} from "@/core/storage/file-location";
import { cn } from "@/lib/utils";
import { resolveResourceLocation } from "./files";
import { fileItemKey, formatBytes } from "./local-database-helpers";
import { ToolbarSearch } from "./local-database-shared";
import type { DiskItem } from "./local-database-types";

export function LocalDiskView({
  query,
  setQuery,
  runSearch,
  isSearching,
  manifest,
  browseOnlyMessage,
}: {
  query: string;
  setQuery: (value: string) => void;
  runSearch: () => void;
  isSearching: boolean;
  manifest: NASManifest | null;
  browseOnlyMessage?: string;
}) {
  const [locationParams] = useSearchParams();
  const locatedFile = localFileLocation(locationParams.get("file") || "");
  const locatedResourceId = locationParams.get("resource_id")?.trim() || null;
  const locatedDirectory = locatedFile?.directory;
  const resourceOnlyId =
    !locatedFile && locatedResourceId?.startsWith("appliance-file:v1:")
      ? locatedResourceId
      : null;
  // The embedded desktop Storage fallback keeps its resource identity
  // portable. Decode its root-relative locator only when the manifest proves
  // this is the local provider; external Storage paths must never be treated
  // as local filesystem paths by the database view.
  const embeddedStorageLocation =
    !locatedFile &&
    manifest?.role === "embedded" &&
    locatedResourceId?.startsWith("storage-file:v1:")
      ? parseStorageFileResourceId(locatedResourceId)
      : undefined;
  const [resourceLocation, setResourceLocation] = useState<Awaited<
    ReturnType<typeof resolveResourceLocation>
  > | null>(null);
  const [resourceLocationError, setResourceLocationError] = useState<
    string | null
  >(null);
  useEffect(() => {
    if (!resourceOnlyId) {
      setResourceLocation(null);
      setResourceLocationError(null);
      return;
    }
    let cancelled = false;
    setResourceLocation(null);
    setResourceLocationError(null);
    void resolveResourceLocation(resourceOnlyId).then(
      (location) => {
        if (!cancelled) setResourceLocation(location);
      },
      (error: unknown) => {
        if (!cancelled)
          setResourceLocationError(
            error instanceof Error ? error.message : "无法解析文件位置",
          );
      },
    );
    return () => {
      cancelled = true;
    };
  }, [resourceOnlyId]);
  const resourceDirectory =
    resourceLocation?.directory ||
    (embeddedStorageLocation
      ? embeddedStorageLocation.path.replace(/[\\/][^\\/]+$/, "") || "/"
      : null);
  const locationDirectory = locatedDirectory || resourceDirectory;
  const [currentPath, setCurrentPath] = useState(locationDirectory || "/");
  useEffect(() => {
    if (locationDirectory) setCurrentPath(locationDirectory);
  }, [locationDirectory]);
  const [entries, setEntries] = useState<DiskItem[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [browseError, setBrowseError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      setIsLoading(true);
      setBrowseError(null);
      try {
        const body = await listNASDirectory(currentPath);
        if (cancelled) return;
        setEntries(
          body.map((entry) => ({
            name: entry.name,
            path: entry.path,
            resourceId: nasResourceId(entry),
            type: entry.type === "dir" ? "文件夹" : "文件",
            size: entry.type === "dir" ? "—" : formatBytes(entry.size ?? 0),
            icon: entry.type === "dir" ? FolderIcon : FileTextIcon,
            isDirectory: entry.type === "dir",
          })),
        );
      } catch (error) {
        if (!cancelled) {
          setBrowseError(
            error instanceof NASRequestTimeoutError
              ? "本地服务连接超时，请稍后重试。"
              : isNASConnectivityError(error)
                ? "本地服务暂不可用，请稍后重试。"
                : error instanceof Error
                  ? error.message
                  : "目录读取失败",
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
  }, [currentPath]);

  const pathParts = directoryBreadcrumbs(currentPath);
  const goUp = () => {
    if (pathParts.length > 1)
      setCurrentPath(pathParts[pathParts.length - 2]!.path);
  };

  return (
    <>
      <div className="flex shrink-0 flex-col gap-2 border-b border-border bg-muted px-3 py-2 lg:h-12 lg:flex-row lg:items-center lg:justify-between lg:gap-3 lg:px-3 lg:py-0">
        <div className="flex min-w-0 flex-wrap items-center text-sm">
          {pathParts.map((item, index, items) => (
            <span key={item.path} className="flex min-w-0 items-center">
              <button
                type="button"
                onClick={() => setCurrentPath(item.path)}
                className={cn(
                  "max-w-32 truncate rounded px-1.5 py-1",
                  index === items.length - 1
                    ? "font-semibold text-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {item.label}
              </button>
              {index < items.length - 1 && (
                <ChevronRightIcon className="mx-0.5 size-3 text-muted-foreground/60" />
              )}
            </span>
          ))}
          <button
            type="button"
            onClick={goUp}
            disabled={pathParts.length <= 1}
            className="ml-1 rounded px-1.5 py-1 text-xs text-muted-foreground hover:bg-muted disabled:opacity-30"
          >
            返回上一级
          </button>
          <span className="ml-1 text-xs text-muted-foreground">
            · {entries.length} 项
          </span>
          {resourceLocationError && (
            <span role="alert" className="ml-1 text-xs text-destructive">
              · {resourceLocationError}
            </span>
          )}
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
        <main className="min-h-0 min-w-0 flex-1 overflow-hidden bg-card">
          <div className="grid grid-cols-[minmax(0,1fr)_120px_96px_112px] gap-3 border-b border-border bg-muted/30 px-3 py-2 text-xs font-medium text-muted-foreground">
            <span>名称</span>
            <span>类型</span>
            <span>项目</span>
            <span />
          </div>
          <div className="min-h-0 overflow-y-auto">
            {!isLoading &&
              !browseError &&
              entries.length > 0 &&
              locationDirectory === currentPath &&
              !entries.some(
                (item) =>
                  (locatedResourceId &&
                    item.resourceId === locatedResourceId) ||
                  (locatedFile &&
                    normalizeLocalPath(item.path) === locatedFile.path),
              ) && (
                <p
                  role="status"
                  className="px-4 py-3 text-sm text-muted-foreground"
                >
                  未找到目标文件，文件可能已移动或删除。
                </p>
              )}
            {isLoading ? (
              <div className="px-4 py-12 text-center text-sm text-muted-foreground">
                正在读取目录…
              </div>
            ) : entries.length > 0 ? (
              entries.map((item) => (
                <LocalDiskEntryRow
                  key={fileItemKey(item)}
                  item={item}
                  located={
                    (locatedResourceId &&
                      item.resourceId === locatedResourceId) ||
                    normalizeLocalPath(item.path) === locatedFile?.path
                  }
                  quoteLabel={
                    locationParams.get("sourceThread")
                      ? "引用到原任务"
                      : "引用到助手"
                  }
                  onQuote={
                    !item.isDirectory
                      ? () =>
                          quoteDatabaseFiles(
                            [item.path],
                            locationParams.get("sourceThread"),
                            [item.resourceId],
                          )
                      : undefined
                  }
                  onOpen={
                    item.isDirectory
                      ? () => setCurrentPath(item.path)
                      : undefined
                  }
                />
              ))
            ) : (
              <div className="px-4 py-12 text-center text-sm text-muted-foreground">
                {browseError
                  ? "无法读取当前目录"
                  : locationDirectory === currentPath
                    ? "未找到目标文件，文件可能已移动或删除。"
                    : manifest
                      ? "当前目录为空"
                      : "当前目录为空，或 Storage 服务尚未连接"}
              </div>
            )}
          </div>
          <div className="border-t border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            {browseError ||
              (manifest
                ? "本地路径与索引已连接。"
                : browseOnlyMessage
                  ? browseOnlyMessage
                  : "Storage 服务尚未连接，当前目录内容可能不完整。")}
          </div>
        </main>
      </div>
    </>
  );
}

function LocalDiskEntryRow({
  item,
  onOpen,
  located = false,
  onQuote,
  quoteLabel,
}: {
  item: DiskItem;
  onOpen?: () => void;
  located?: boolean;
  onQuote?: () => void;
  quoteLabel?: string;
}) {
  const Icon = item.icon;
  return (
    <div className="relative flex items-center">
      <button
        type="button"
        onClick={onOpen}
        disabled={!onOpen}
        aria-current={located ? "true" : undefined}
        ref={(node) => {
          if (located) node?.scrollIntoView?.({ block: "nearest" });
        }}
        className="grid w-full grid-cols-[minmax(0,1fr)_120px_96px_112px] items-center gap-3 border-b border-black/[0.035] px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted aria-[current=true]:bg-accent"
      >
        <span className="flex min-w-0 items-center gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground ring-1 ring-border">
            <Icon className="size-4" />
          </span>
          <span className="min-w-0">
            <span className="block truncate font-medium">{item.name}</span>
            <span className="block truncate text-xs text-muted-foreground">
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
        {!onQuote && (
          <ChevronRightIcon className="ml-auto size-4 text-muted-foreground" />
        )}
      </button>
      {onQuote && (
        <button
          type="button"
          className="absolute right-3 rounded-md border px-2 py-1 text-xs hover:bg-muted"
          onClick={onQuote}
          aria-label={`${quoteLabel}：${item.name}`}
        >
          {quoteLabel}
        </button>
      )}
    </div>
  );
}
