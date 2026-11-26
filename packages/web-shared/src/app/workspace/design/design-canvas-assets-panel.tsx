"use client";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArchiveIcon,
  CirclePlayIcon,
  Grid2X2Icon,
  ImageIcon,
  ListIcon,
  PlusIcon,
  Redo2Icon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import {
  toast,
} from "sonner";
import {
  Button,
} from "@/components/ui/button";
import {
  Input,
} from "@/components/ui/input";
import {
  authHeaders,
} from "@/core/auth/api";
import {
  getBackendBaseURL,
} from "@/core/config";
import {
  cn,
} from "@/lib/utils";
import type {
  DesignCanvasDocument,
} from "./canvas-model";
import {
  type ProjectArtifact,
  type DesignLibraryAsset,
  artifactNodeKind,
} from "./design-types";

export function CanvasAssetsPanel({
  personaId,
  projectId,
  document,
  onClose,
  onPick,
}: {
  personaId: string;
  projectId: string | null;
  document: DesignCanvasDocument;
  onClose: () => void;
  onPick: (artifact: ProjectArtifact) => void;
}) {
  const [tab, setTab] = useState<"canvas" | "assets">("canvas");
  const [grid, setGrid] = useState(false);
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [projectArtifacts, setProjectArtifacts] = useState<ProjectArtifact[]>(
    [],
  );
  const [libraryAssets, setLibraryAssets] = useState<DesignLibraryAsset[]>([]);
  const [loading, setLoading] = useState(false);
  const uploadRef = useRef<HTMLInputElement>(null);
  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [libraryResponse, projectResponse] = await Promise.all([
        fetch(
          `${getBackendBaseURL()}/api/design/assets?persona_id=${encodeURIComponent(personaId)}`,
          { headers: authHeaders() },
        ),
        projectId
          ? fetch(
              `${getBackendBaseURL()}/api/projects/${encodeURIComponent(projectId)}`,
              {
                headers: authHeaders(),
              },
            )
          : Promise.resolve(null),
      ]);
      if (libraryResponse.ok) {
        const payload = (await libraryResponse.json()) as {
          items?: DesignLibraryAsset[];
        };
        setLibraryAssets(payload.items ?? []);
      }
      if (projectResponse?.ok) {
        const payload = (await projectResponse.json()) as {
          artifacts?: ProjectArtifact[];
        };
        setProjectArtifacts(payload.artifacts ?? []);
      } else if (!projectId) {
        setProjectArtifacts([]);
      }
    } finally {
      setLoading(false);
    }
  }, [personaId, projectId]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  const canvasAssets = useMemo(() => {
    const byId = new Map<string, ProjectArtifact>();
    for (const artifact of projectArtifacts) byId.set(artifact.id, artifact);
    for (const node of document.nodes) {
      if (!node.asset) continue;
      byId.set(node.asset.id, {
        id: node.asset.id,
        name: node.title,
        kind: node.asset.kind,
        path: node.asset.path,
        url: node.asset.url,
        summary: node.description,
      });
    }
    return [...byId.values()];
  }, [document.nodes, projectArtifacts]);
  const source: ProjectArtifact[] =
    tab === "canvas" ? canvasAssets : libraryAssets;
  const needle = query.trim().toLowerCase();
  const items = source.filter((item) => {
    const kind = artifactNodeKind(item);
    return (
      (typeFilter === "all" || kind === typeFilter) &&
      `${item.name} ${item.summary ?? ""} ${item.path ?? ""} ${item.category ?? ""}`
        .toLowerCase()
        .includes(needle)
    );
  });
  const uploadProjectFiles = async (files: FileList) => {
    if (!projectId) {
      toast.info("当前画布尚未绑定项目");
      return;
    }
    const body = new FormData();
    Array.from(files)
      .slice(0, 12)
      .forEach((file) => body.append("files", file));
    setLoading(true);
    try {
      const response = await fetch(
        `${getBackendBaseURL()}/api/design/projects/${encodeURIComponent(projectId)}/assets`,
        { method: "POST", headers: authHeaders(), body },
      );
      if (!response.ok) throw new Error("project upload failed");
      const payload = (await response.json()) as { items?: ProjectArtifact[] };
      setProjectArtifacts((current) => [
        ...(payload.items ?? []),
        ...current.filter(
          (item) =>
            !(payload.items ?? []).some((added) => added.id === item.id),
        ),
      ]);
      toast.success(`已上传 ${(payload.items ?? []).length} 个项目文件`);
    } catch {
      toast.error("项目文件上传失败");
    } finally {
      setLoading(false);
    }
  };
  return (
    <aside className="flex h-full w-full md:w-[280px] shrink-0 flex-col border-l border-border-subtle bg-background">
      <div className="flex h-11 items-center border-b border-border-subtle px-2">
        <div className="grid flex-1 grid-cols-2 rounded-lg bg-muted/60 p-0.5 text-xs">
          {(["canvas", "assets"] as const).map((item) => (
            <button
              key={item}
              onClick={() => setTab(item)}
              className={cn(
                "rounded-md px-2 py-1.5",
                tab === item && "bg-background font-semibold shadow-sm",
              )}
            >
              {item === "canvas" ? "画布" : "资产"}
            </button>
          ))}
        </div>
        <button
          onClick={onClose}
          className="ml-2 grid size-7 place-items-center rounded-lg hover:bg-muted"
          aria-label="关闭项目资产"
        >
          <XIcon className="size-3.5" />
        </button>
      </div>
      <div className="flex items-center gap-1 border-b border-border-subtle px-2 py-2">
        <button
          onClick={() => setGrid(false)}
          className={cn(
            "grid size-7 place-items-center rounded-md",
            !grid && "bg-muted",
          )}
          title="树形视图"
        >
          <ListIcon className="size-3.5" />
        </button>
        <button
          onClick={() => setGrid(true)}
          className={cn(
            "grid size-7 place-items-center rounded-md",
            grid && "bg-muted",
          )}
          title="网格视图"
        >
          <Grid2X2Icon className="size-3.5" />
        </button>
        <span className="flex-1" />
        <button
          onClick={() => void refresh()}
          className="grid size-7 place-items-center rounded-md hover:bg-muted"
          title="刷新文件列表"
        >
          <Redo2Icon className={cn("size-3.5", loading && "animate-spin")} />
        </button>
      </div>
      <div className="space-y-2 px-2 py-2">
        <div className="relative">
          <SearchIcon className="absolute left-2.5 top-1/2 size-3 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索文件"
            className="h-8 rounded-lg pl-8 text-xs"
          />
        </div>
        <div className="grid grid-cols-3 gap-1">
          <select
            value={typeFilter}
            onChange={(event) => setTypeFilter(event.target.value)}
            className="h-7 rounded-md border border-border-default bg-background px-1.5 text-micro"
          >
            <option value="all">类型</option>
            <option value="image">图片</option>
            <option value="video">视频</option>
            <option value="audio">音频</option>
            <option value="file">文件</option>
          </select>
          <button className="h-7 rounded-md border border-border-default text-micro text-muted-foreground">
            标签
          </button>
          <button className="h-7 rounded-md border border-border-default text-micro text-muted-foreground">
            时间
          </button>
        </div>
      </div>
      <div
        className={cn(
          "min-h-0 flex-1 overflow-y-auto px-2 pb-2",
          grid ? "grid auto-rows-max grid-cols-2 gap-2" : "space-y-0.5",
        )}
      >
        {items.map((item) => {
          const kind = artifactNodeKind(item);
          return (
            <button
              key={item.id}
              onClick={() => onPick(item)}
              className={cn(
                "group text-left hover:bg-muted",
                grid
                  ? "overflow-hidden rounded-lg border border-border-subtle"
                  : "flex w-full items-center gap-2 rounded-md px-2 py-1.5",
              )}
              title="在画布中定位"
            >
              <div
                className={cn(
                  "grid shrink-0 place-items-center bg-muted",
                  grid ? "h-16 w-full" : "size-6 rounded",
                )}
              >
                {kind === "image" ? (
                  <ImageIcon className="size-3.5" />
                ) : kind === "video" ? (
                  <CirclePlayIcon className="size-3.5" />
                ) : (
                  <ArchiveIcon className="size-3.5" />
                )}
              </div>
              <span className={cn("min-w-0", grid && "block p-2")}>
                <span className="block truncate text-xs font-medium">
                  {item.name}
                </span>
                <span className="block truncate text-micro text-muted-foreground">
                  {item.category || item.kind || "文件"}
                </span>
              </span>
            </button>
          );
        })}
        {!loading && items.length === 0 ? (
          <div className="col-span-2 px-3 py-12 text-center text-xs text-muted-foreground">
            {query
              ? "没有匹配文件"
              : tab === "canvas"
                ? "画布还没有项目文件"
                : "资产库为空"}
          </div>
        ) : null}
      </div>
      {tab === "canvas" ? (
        <div className="border-t border-border-subtle p-2">
          <input
            ref={uploadRef}
            type="file"
            multiple
            hidden
            onChange={(event) => {
              if (event.target.files?.length)
                void uploadProjectFiles(event.target.files);
              event.target.value = "";
            }}
          />
          <Button
            variant="ghost"
            size="sm"
            className="h-8 w-full justify-center text-xs"
            onClick={() => uploadRef.current?.click()}
            disabled={!projectId}
          >
            <PlusIcon className="mr-1 size-3.5" />
            上传文件
          </Button>
        </div>
      ) : null}
    </aside>
  );
}
