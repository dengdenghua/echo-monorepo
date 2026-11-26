"use client";
import {
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ArchiveIcon,
  CirclePlayIcon,
  Grid2X2Icon,
  ImageIcon,
  ListIcon,
  Loader2Icon,
  PlusIcon,
  SearchIcon,
} from "lucide-react";
import {
  toast,
} from "sonner";
import {
  Button,
} from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Input,
} from "@/components/ui/input";
import {
  Textarea,
} from "@/components/ui/textarea";
import {
  authHeaders,
} from "@/core/auth/api";
import {
  getBackendBaseURL,
} from "@/core/config";
import {
  cn,
} from "@/lib/utils";
import {
  type ProjectArtifact,
  type DesignLibraryAsset,
  KIND_STYLE,
  artifactNodeKind,
} from "./design-types";

const ASSET_DISPLAY_BATCH_SIZE = 24;

export function AssetsView({
  personaId,
  projectId,
  onUseArtifact,
}: {
  personaId: string;
  projectId: string | null;
  onUseArtifact: (artifact: ProjectArtifact) => void;
}) {
  const [grid, setGrid] = useState(true);
  const [category, setCategory] = useState("所有类型");
  const [query, setQuery] = useState("");
  const [visibleCount, setVisibleCount] = useState(ASSET_DISPLAY_BATCH_SIZE);
  const [artifacts, setArtifacts] = useState<ProjectArtifact[]>([]);
  const [libraryAssets, setLibraryAssets] = useState<DesignLibraryAsset[]>([]);
  const [artifactsLoading, setArtifactsLoading] = useState(false);
  const [assetDialogOpen, setAssetDialogOpen] = useState(false);
  const [assetSaving, setAssetSaving] = useState(false);
  const [assetPackImporting, setAssetPackImporting] = useState(false);
  const [assetSort, setAssetSort] = useState<"recent" | "name">("recent");
  const [assetFile, setAssetFile] = useState<File | null>(null);
  const [assetName, setAssetName] = useState("");
  const [assetCategory, setAssetCategory] =
    useState<DesignLibraryAsset["category"]>("角色");
  const [assetDescription, setAssetDescription] = useState("");
  const [assetTags, setAssetTags] = useState("");
  const assetInputRef = useRef<HTMLInputElement>(null);
  const assetPackInputRef = useRef<HTMLInputElement>(null);
  const categories = [
    "所有类型",
    "项目产物",
    "角色",
    "场景",
    "风格包",
    "道具",
    "自定义",
  ];
  useEffect(() => {
    const controller = new AbortController();
    void fetch(
      `${getBackendBaseURL()}/api/design/assets?persona_id=${encodeURIComponent(personaId)}`,
      {
        headers: authHeaders(),
        signal: controller.signal,
      },
    )
      .then(async (response) => {
        if (!response.ok)
          throw new Error(`design asset library failed: ${response.status}`);
        return (await response.json()) as { items?: DesignLibraryAsset[] };
      })
      .then((payload) => setLibraryAssets(payload.items ?? []))
      .catch((error: unknown) => {
        if ((error as { name?: string }).name !== "AbortError")
          setLibraryAssets([]);
      });
    return () => controller.abort();
  }, [personaId]);
  useEffect(() => {
    if (!projectId) {
      setArtifacts([]);
      return;
    }
    const controller = new AbortController();
    setArtifactsLoading(true);
    void fetch(
      `${getBackendBaseURL()}/api/projects/${encodeURIComponent(projectId)}`,
      { headers: authHeaders(), signal: controller.signal },
    )
      .then(async (response) => {
        if (!response.ok)
          throw new Error(`project assets failed: ${response.status}`);
        return (await response.json()) as { artifacts?: ProjectArtifact[] };
      })
      .then((payload) => setArtifacts(payload.artifacts ?? []))
      .catch((error: unknown) => {
        if ((error as { name?: string }).name !== "AbortError")
          setArtifacts([]);
      })
      .finally(() => {
        if (!controller.signal.aborted) setArtifactsLoading(false);
      });
    return () => controller.abort();
  }, [projectId]);
  const needle = query.trim().toLowerCase();
  const visibleProjectArtifacts =
    category === "所有类型" || category === "项目产物"
      ? artifacts.filter((artifact) =>
          `${artifact.name} ${artifact.kind ?? ""} ${artifact.summary ?? ""}`
            .toLowerCase()
            .includes(needle),
        )
      : [];
  const visibleLibraryAssets = libraryAssets.filter(
    (asset) =>
      (category === "所有类型" || category === asset.category) &&
      `${asset.name} ${asset.category} ${asset.description ?? ""} ${(asset.tags ?? []).join(" ")}`
        .toLowerCase()
        .includes(needle),
  );
  const visibleArtifacts: ProjectArtifact[] = [
    ...visibleProjectArtifacts,
    ...visibleLibraryAssets.map((asset) => ({
      ...asset,
      summary: asset.description || asset.tags?.join(" · ") || asset.filename,
    })),
  ].sort((left, right) =>
    assetSort === "name" ? left.name.localeCompare(right.name, "zh-CN") : 0,
  );
  const displayedArtifacts = visibleArtifacts.slice(0, visibleCount);
  const hasMoreAssets = displayedArtifacts.length < visibleArtifacts.length;

  useEffect(() => {
    setVisibleCount(ASSET_DISPLAY_BATCH_SIZE);
  }, [assetSort, category, query]);
  const createLibraryAsset = async () => {
    if (!assetFile || !assetName.trim()) return;
    const body = new FormData();
    body.append("file", assetFile);
    body.append("name", assetName.trim());
    body.append("category", assetCategory);
    body.append("description", assetDescription.trim());
    body.append("tags", assetTags.trim());
    body.append("persona_id", personaId);
    setAssetSaving(true);
    try {
      const response = await fetch(`${getBackendBaseURL()}/api/design/assets`, {
        method: "POST",
        headers: authHeaders(),
        body,
      });
      const payload = (await response.json()) as { item?: DesignLibraryAsset };
      if (!response.ok || !payload.item)
        throw new Error(`design asset create failed: ${response.status}`);
      setLibraryAssets((current) => [
        payload.item!,
        ...current.filter((item) => item.id !== payload.item!.id),
      ]);
      setAssetDialogOpen(false);
      setAssetFile(null);
      setAssetName("");
      setAssetDescription("");
      setAssetTags("");
      toast.success("资产已保存，可在其他项目复用");
    } catch {
      toast.error("资产保存失败，请检查文件大小或登录状态");
    } finally {
      setAssetSaving(false);
    }
  };
  const importAssetPack = async (file: File) => {
    const body = new FormData();
    body.append("file", file);
    body.append("persona_id", personaId);
    setAssetPackImporting(true);
    try {
      const response = await fetch(
        `${getBackendBaseURL()}/api/design/assets/import-pack`,
        { method: "POST", headers: authHeaders(), body },
      );
      const payload = (await response.json()) as {
        items?: DesignLibraryAsset[];
        detail?: string;
      };
      if (!response.ok || !payload.items?.length)
        throw new Error(payload.detail || "asset pack import failed");
      const imported = payload.items;
      setLibraryAssets((current) => [
        ...imported,
        ...current.filter(
          (item) => !imported.some((created) => created.id === item.id),
        ),
      ]);
      toast.success(`已导入 ${imported.length} 个资产`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "资产包导入失败");
    } finally {
      setAssetPackImporting(false);
    }
  };
  return (
    <>
      <div className="h-full overflow-y-auto bg-background px-11 py-9">
        <div className="mx-auto max-w-5xl">
          <h1 className="text-2xl font-semibold">资产中心</h1>
          <p className="mt-1.5 text-xs text-muted-foreground">
            这里只展示当前角色主动添加、导入或从画布保存的资产，不会与其他角色自动共享
          </p>
          <div className="mt-7 flex flex-wrap gap-2">
            <input
              ref={assetPackInputRef}
              type="file"
              accept="application/zip,.zip,.echo-assets"
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void importAssetPack(file);
                event.target.value = "";
              }}
            />
            <Button
              className="rounded-xl"
              onClick={() => setAssetDialogOpen(true)}
            >
              <PlusIcon className="mr-1.5 size-4" />
              添加资产
            </Button>
            <Button
              variant="outline"
              className="rounded-xl"
              onClick={() => assetPackInputRef.current?.click()}
              disabled={assetPackImporting}
            >
              {assetPackImporting ? (
                <Loader2Icon className="mr-1.5 size-4 animate-spin" />
              ) : (
                <ArchiveIcon className="mr-1.5 size-4" />
              )}
              导入资产包
            </Button>
          </div>
          <div className="mt-8 flex items-center border-t border-border-subtle pt-4">
            <div className="flex gap-1 text-xs">
              {categories.map((item) => (
                <button
                  key={item}
                  onClick={() => setCategory(item)}
                  className={cn(
                    "rounded-lg px-3 py-2",
                    category === item
                      ? "bg-muted font-medium"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {item}
                </button>
              ))}
            </div>
            <span className="flex-1" />
            <div className="relative w-60">
              <SearchIcon className="absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="h-9 rounded-xl pl-9 text-xs"
                placeholder="搜索资产"
              />
            </div>
            <select
              value={assetSort}
              onChange={(event) =>
                setAssetSort(event.target.value as "recent" | "name")
              }
              className="ml-2 h-8 rounded-lg border border-border-default bg-background px-2 text-xs text-muted-foreground outline-none"
              aria-label="排序方式"
            >
              <option value="recent">最近添加</option>
              <option value="name">按名称</option>
            </select>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setGrid(true)}
              aria-label="网格视图"
              aria-pressed={grid}
              className={cn("ml-2 size-8", grid && "bg-muted")}
            >
              <Grid2X2Icon className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setGrid(false)}
              aria-label="列表视图"
              aria-pressed={!grid}
              className={cn("size-8", !grid && "bg-muted")}
            >
              <ListIcon className="size-4" />
            </Button>
          </div>
          {artifactsLoading ? (
            <div className="mt-6 flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2Icon className="size-3.5 animate-spin" />
              正在读取项目产物
            </div>
          ) : null}
          {visibleArtifacts.length > 0 ? (
            <>
              <div className="mt-6 flex items-center gap-2">
                <h2 className="text-[13px] font-semibold">资产</h2>
                <span className="text-xs text-muted-foreground">
                  {visibleArtifacts.length}
                </span>
              </div>
              <div
                className={cn(
                  "mt-3",
                  grid
                    ? "grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4"
                    : "flex flex-col gap-2",
                )}
              >
                {displayedArtifacts.map((artifact) => {
                  const kind = artifactNodeKind(artifact);
                  const previewUrl = artifact.url
                    ? artifact.url.startsWith("/")
                      ? `${getBackendBaseURL()}${artifact.url}`
                      : artifact.url
                    : null;
                  return (
                    <article
                      key={artifact.id}
                      className={cn(
                        "group overflow-hidden rounded-[12px] border border-border-default bg-background transition hover:border-foreground/25 hover:shadow-[0_14px_35px_-20px_rgba(0,0,0,.3)]",
                        !grid && "flex items-center p-2.5",
                      )}
                    >
                      <div
                        className={cn(
                          "relative grid shrink-0 place-items-center overflow-hidden bg-gradient-to-br from-muted to-background",
                          grid ? "h-32 w-full" : "size-12 rounded-lg",
                        )}
                      >
                        {kind === "image" && previewUrl ? (
                          <img
                            src={previewUrl}
                            alt=""
                            className="size-full object-cover"
                          />
                        ) : kind === "video" ? (
                          <CirclePlayIcon
                            className={cn(grid ? "size-10" : "size-5")}
                          />
                        ) : kind === "image" ? (
                          <ImageIcon
                            className={cn(grid ? "size-10" : "size-5")}
                          />
                        ) : (
                          <ArchiveIcon
                            className={cn(grid ? "size-10" : "size-5")}
                          />
                        )}
                        {grid ? (
                          <span className="absolute left-2.5 top-2.5 rounded-md bg-black/65 px-1.5 py-0.5 text-micro font-medium text-white">
                            {artifact.category || KIND_STYLE[kind].label}
                          </span>
                        ) : null}
                      </div>
                      <div
                        className={cn("min-w-0 flex-1", grid ? "p-3" : "ml-3")}
                      >
                        <div className="truncate text-[12px] font-semibold">
                          {artifact.name}
                        </div>
                        <p className="mt-1 line-clamp-2 min-h-8 text-xs leading-4 text-muted-foreground">
                          {artifact.summary ||
                            artifact.path ||
                            artifact.kind ||
                            "项目交付产物"}
                        </p>
                        <div className="mt-2 flex items-center text-micro text-muted-foreground">
                          <span>
                            {artifact.category ||
                              (artifact.milestone_id
                                ? "里程碑产物"
                                : "项目产物")}
                          </span>
                          <button
                            onClick={() => onUseArtifact(artifact)}
                            className="ml-auto rounded-md bg-foreground px-2 py-1 text-background opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"
                          >
                            加入画布
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </>
          ) : null}
          {visibleArtifacts.length === 0 && !artifactsLoading ? (
            <div className="grid min-h-[420px] place-items-center text-center">
              <div>
                <ArchiveIcon className="mx-auto size-7 text-muted-foreground" />
                <p className="mt-4 text-sm font-semibold">
                  {query
                    ? "没有匹配的资产"
                    : category === "所有类型"
                      ? "还没有资产"
                      : `还没有${category}资产`}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  点击上方添加资产，或从画布节点保存为可复用资产
                </p>
              </div>
            </div>
          ) : null}
          {hasMoreAssets ? (
            <div className="mt-6 flex justify-center">
              <Button
                type="button"
                variant="outline"
                className="rounded-xl"
                onClick={() =>
                  setVisibleCount((count) => count + ASSET_DISPLAY_BATCH_SIZE)
                }
              >
                加载更多
                <span className="ml-1.5 text-xs text-muted-foreground">
                  {Math.min(visibleCount, visibleArtifacts.length)}/
                  {visibleArtifacts.length}
                </span>
              </Button>
            </div>
          ) : null}
        </div>
      </div>
      <Dialog open={assetDialogOpen} onOpenChange={setAssetDialogOpen}>
        <DialogContent className="flex flex-col gap-0 overflow-hidden p-0 sm:max-w-[500px]">
          <DialogHeader className="shrink-0 border-b border-border-subtle px-5 py-4 pr-12">
            <DialogTitle className="text-[15px]">添加资产</DialogTitle>
            <DialogDescription className="text-xs leading-5">
              填写清晰的名称、描述和标签，让智能体能搜索并在不同项目中复用。
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4">
            <div className="grid grid-cols-[1fr_120px] gap-2">
              <label className="space-y-1.5 text-xs font-medium">
                <span>资产名称</span>
                <Input
                  value={assetName}
                  onChange={(event) => setAssetName(event.target.value)}
                  placeholder="资产名称"
                  className="h-9 rounded-lg text-xs"
                  maxLength={120}
                />
              </label>
              <label className="space-y-1.5 text-xs font-medium">
                <span>分类</span>
                <select
                  value={assetCategory}
                  onChange={(event) =>
                    setAssetCategory(
                      event.target.value as DesignLibraryAsset["category"],
                    )
                  }
                  className="block h-9 w-full rounded-lg border border-border-default bg-background px-3 text-xs outline-none focus:ring-2 focus:ring-ring"
                >
                  {["角色", "场景", "风格包", "道具", "自定义"].map((item) => (
                    <option key={item}>{item}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="block space-y-1.5 text-xs font-medium">
              <span>描述（可选）</span>
              <Textarea
                value={assetDescription}
                onChange={(event) => setAssetDescription(event.target.value)}
                placeholder="输入清晰的描述，帮助智能体更好地搜索和复用…"
                className="min-h-20 resize-none rounded-lg text-xs leading-5"
                maxLength={1200}
              />
            </label>
            <input
              ref={assetInputRef}
              type="file"
              hidden
              accept="image/*,video/*,audio/*,.pdf,.txt,.md,.csv,.xls,.xlsx,.ppt,.pptx,.doc,.docx"
              onChange={(event) => {
                const selected = event.target.files?.[0] ?? null;
                setAssetFile(selected);
                if (selected && !assetName.trim())
                  setAssetName(selected.name.replace(/\.[^.]+$/, ""));
                event.target.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => assetInputRef.current?.click()}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                const selected = event.dataTransfer.files?.[0] ?? null;
                setAssetFile(selected);
                if (selected && !assetName.trim())
                  setAssetName(selected.name.replace(/\.[^.]+$/, ""));
              }}
              className="grid min-h-36 w-full place-items-center rounded-xl border border-dashed border-border-default bg-muted/20 text-center transition hover:border-foreground/40 hover:bg-muted/35"
            >
              <span>
                <ArchiveIcon className="mx-auto size-5 text-muted-foreground" />
                <span className="mt-2 block text-xs font-medium">
                  {assetFile ? assetFile.name : "将素材文件拖入 / 点击上传"}
                </span>
                <span className="mt-1 block text-micro text-muted-foreground">
                  单个文件最大 64 MB
                </span>
              </span>
            </button>
            <label className="block space-y-1.5 text-xs font-medium">
              <span>标签（可选）</span>
              <Input
                value={assetTags}
                onChange={(event) => setAssetTags(event.target.value)}
                placeholder="添加标签（可选），用逗号分隔"
                className="h-9 rounded-lg text-xs"
                maxLength={600}
              />
            </label>
          </div>
          <DialogFooter className="shrink-0 border-t border-border-subtle px-5 py-3">
            <Button
              size="sm"
              disabled={!assetFile || !assetName.trim() || assetSaving}
              onClick={() => void createLibraryAsset()}
              className="rounded-lg px-4"
            >
              {assetSaving ? (
                <Loader2Icon className="mr-1.5 size-3.5 animate-spin" />
              ) : null}
              创建资产
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
