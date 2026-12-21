import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangleIcon,
  BoxIcon,
  CheckCircle2Icon,
  ExternalLinkIcon,
  FileArchiveIcon,
  Loader2Icon,
  PackagePlusIcon,
  PlayIcon,
  Trash2Icon,
  UploadCloudIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

import { launchNativeApplication } from "@/appliance/apps-native";
import {
  inspectDebPackageOnHost,
  inspectOfflinePackageFile,
  installOfflinePackage,
  launchDebApp,
  listInstalledDebApps,
  uninstallDebApp,
  type InstalledDebApp,
  type OfflinePackageInspection,
} from "@/appliance/offline-package";
import { cn } from "@/lib/utils";

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function HubOfflineImportDialog({
  open,
  onClose,
  onImported,
}: {
  open: boolean;
  onClose: () => void;
  onImported?: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const inspectSeq = useRef(0);
  const [dragging, setDragging] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [inspection, setInspection] = useState<OfflinePackageInspection | null>(
    null,
  );
  const [overwrite, setOverwrite] = useState(false);
  const [busy, setBusy] = useState(false);
  const [debActionPkg, setDebActionPkg] = useState<string | null>(null);
  const [installedDebApps, setInstalledDebApps] = useState<InstalledDebApp[]>(
    [],
  );
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const refreshInstalledDebs = useCallback(async () => {
    const apps = await listInstalledDebApps();
    setInstalledDebApps(apps);
  }, []);

  useEffect(() => {
    if (!open) return;
    void refreshInstalledDebs();
  }, [open, refreshInstalledDebs]);

  if (!open) return null;

  const resetAndClose = () => {
    inspectSeq.current += 1;
    setSelectedFile(null);
    setInspection(null);
    setOverwrite(false);
    setError(null);
    setSuccessMessage(null);
    onClose();
  };

  const handleFile = async (file: File | undefined | null) => {
    if (!file) return;
    const seq = ++inspectSeq.current;
    setError(null);
    setSuccessMessage(null);
    setSelectedFile(file);
    try {
      const inspected = await inspectOfflinePackageFile(file);
      if (inspectSeq.current !== seq) return;
      setInspection(inspected);

      // Enrich .deb preview with real DEBIAN/control fields from the host inspector.
      if (inspected.kind === "deb-package") {
        const hostMeta = await inspectDebPackageOnHost(file);
        if (hostMeta && inspectSeq.current === seq) {
          setInspection({
            ...inspected,
            title: `${hostMeta.package} (${hostMeta.version})`,
            summary:
              hostMeta.summary ||
              inspected.summary,
            debMeta: hostMeta,
          });
        }
      }
    } catch (reason) {
      if (inspectSeq.current !== seq) return;
      setInspection(null);
      setError(reason instanceof Error ? reason.message : "无法解析所选文件");
    }
  };

  const handleInstall = async () => {
    if (!selectedFile || !inspection || !inspection.canImport) return;
    setBusy(true);
    setError(null);
    try {
      const result = await installOfflinePackage(selectedFile, inspection, {
        overwrite,
        autoConnect: true,
      });
      if (result.status === "already_installed") {
        setError(result.message);
        return;
      }
      setSuccessMessage(result.message);
      toast.success(result.message);
      if (result.kind === "deb-package") {
        await refreshInstalledDebs();
      }
      onImported?.();
    } catch (reason) {
      const message =
        reason instanceof Error ? reason.message : "离线安装包导入失败";
      setError(message);
      toast.error(message);
    } finally {
      setBusy(false);
    }
  };

  const handleLaunchDeb = async (pkg: string) => {
    setDebActionPkg(pkg);
    try {
      await launchDebApp(pkg);
      toast.success(`已启动容器应用「${pkg}」`);
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : `启动 ${pkg} 失败`);
    } finally {
      setDebActionPkg(null);
    }
  };

  const handleUninstallDeb = async (pkg: string) => {
    setDebActionPkg(pkg);
    try {
      await uninstallDebApp(pkg);
      toast.success(`已卸载 Debian 容器应用「${pkg}」`);
      await refreshInstalledDebs();
      onImported?.();
    } catch (reason) {
      toast.error(reason instanceof Error ? reason.message : `卸载 ${pkg} 失败`);
    } finally {
      setDebActionPkg(null);
    }
  };

  const handleOpenEchoStore = async () => {
    const result = await launchNativeApplication(
      window.echo?.apps,
      "echo-app-store",
    );
    if (!result.ok) {
      toast.error(result.error || "请直接双击 .flatpak 文件打开 Echo 应用商店");
    }
  };

  const hasNativeAppBridge = Boolean(window.echo?.apps);
  const debIncompatible =
    inspection?.kind === "deb-package" &&
    inspection.debMeta?.compatible === false;

  return (
    <div
      className="fixed inset-0 z-[95] flex items-center justify-center bg-scrim/30 p-4 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !busy) resetAndClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="导入离线安装包"
        className="flex max-h-[min(680px,calc(100vh-48px))] w-full max-w-lg flex-col overflow-hidden rounded-[22px] border border-border bg-background/96 text-foreground shadow-[var(--echo-shadow-window)] backdrop-blur-2xl"
      >
        <header className="flex shrink-0 items-center justify-between border-b border-border px-5 py-4">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <PackagePlusIcon className="size-4 text-core" />
            导入本地离线包
          </div>
          <button
            type="button"
            aria-label="关闭导入弹窗"
            disabled={busy}
            onClick={resetAndClose}
            className="grid size-7 place-items-center rounded-full text-muted-foreground transition hover:bg-muted/70 disabled:opacity-50"
          >
            <XIcon className="size-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          <div
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              void handleFile(event.dataTransfer.files?.[0]);
            }}
            className={cn(
              "flex flex-col items-center justify-center rounded-2xl border border-dashed px-4 py-6 text-center transition",
              dragging
                ? "border-core bg-core/8"
                : "border-border bg-card/55 hover:border-core/50",
            )}
          >
            <UploadCloudIcon className="size-7 text-core" />
            <p className="mt-2.5 text-sm font-medium text-foreground">
              拖入离线包，或点击选择本地文件
            </p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              支持 <code>.deb</code>（隔离 Debian 容器安装）、
              <code>.zip</code>（技能/插件包）、
              <code>.echo-plugin.json</code>（TV 影视源）及{" "}
              <code>.flatpak</code> 桌面包检测
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
              className="mt-3 rounded-full bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground transition hover:opacity-90 disabled:opacity-50"
            >
              选择离线包文件
            </button>
            <input
              ref={inputRef}
              type="file"
              aria-label="选择离线包文件"
              accept=".deb,.zip,.json,.flatpak,.flatpakref,.flatpakrepo,.AppImage"
              className="hidden"
              onChange={(event) => {
                void handleFile(event.currentTarget.files?.[0]);
                event.currentTarget.value = "";
              }}
            />
          </div>

          {inspection && (
            <div
              data-testid="offline-package-inspection"
              className={cn(
                "rounded-2xl border p-4 text-xs leading-5",
                inspection.canImport && !debIncompatible
                  ? "border-core/35 bg-core/8"
                  : inspection.kind === "flatpak"
                    ? "border-border bg-card/80"
                    : "border-warning/40 bg-warning/10",
              )}
            >
              <div className="flex items-start gap-2.5">
                {inspection.kind === "deb-package" ? (
                  <BoxIcon className="mt-0.5 size-4 shrink-0 text-core" />
                ) : inspection.canImport ? (
                  <FileArchiveIcon className="mt-0.5 size-4 shrink-0 text-core" />
                ) : (
                  <AlertTriangleIcon
                    className={cn(
                      "mt-0.5 size-4 shrink-0",
                      inspection.kind === "flatpak"
                        ? "text-core"
                        : "text-warning",
                    )}
                  />
                )}
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong className="text-[13px] font-semibold text-foreground">
                      {inspection.title}
                    </strong>
                    <span className="rounded-full bg-background/80 px-2 py-0.5 text-[11px] text-muted-foreground">
                      {inspection.filename} · {formatFileSize(inspection.size)}
                    </span>
                  </div>
                  <p className="text-muted-foreground">{inspection.summary}</p>

                  {inspection.kind === "deb-package" && (
                    <div className="space-y-1.5 pt-1">
                      <div className="flex flex-wrap gap-1.5 text-[11px]">
                        <span className="rounded-full bg-background/80 px-2 py-0.5 text-core">
                          持久化 Debian 容器 · A/B 升级保留
                        </span>
                        {inspection.debMeta && (
                          <span className="rounded-full bg-background/80 px-2 py-0.5 text-muted-foreground">
                            架构：{inspection.debMeta.architecture}
                          </span>
                        )}
                        {inspection.debMeta && inspection.debMeta.depends.length > 0 && (
                          <span className="rounded-full bg-background/80 px-2 py-0.5 text-muted-foreground">
                            依赖：{inspection.debMeta.depends.length} 项
                          </span>
                        )}
                      </div>
                      {inspection.debMeta?.warnings.map((warn) => (
                        <p key={warn} className="text-[11px] text-warning">
                          {warn}
                        </p>
                      ))}
                    </div>
                  )}

                  {inspection.kind === "flatpak" && (
                    <div className="space-y-2 pt-1">
                      <code className="block overflow-x-auto rounded-lg bg-background/85 px-2.5 py-1.5 text-[11px] text-foreground">
                        {inspection.cliCommand}
                      </code>
                      {hasNativeAppBridge && (
                        <button
                          type="button"
                          onClick={() => void handleOpenEchoStore()}
                          className="inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1 text-[11px] font-medium text-primary-foreground"
                        >
                          <ExternalLinkIcon className="size-3" />
                          打开 Echo 应用商店
                        </button>
                      )}
                    </div>
                  )}

                  {inspection.kind === "unsupported" && (
                    <p className="font-medium text-foreground">
                      建议：{inspection.recommendation}
                    </p>
                  )}

                  {inspection.canImport &&
                    (inspection.kind === "skill-zip" ||
                      inspection.kind === "plugin-zip") && (
                      <label className="mt-1 inline-flex cursor-pointer items-center gap-2 pt-1 text-[11px] text-foreground">
                        <input
                          type="checkbox"
                          checked={overwrite}
                          onChange={(event) =>
                            setOverwrite(event.currentTarget.checked)
                          }
                          className="rounded border-border"
                        />
                        {inspection.kind === "skill-zip"
                          ? "如已存在同名技能则覆盖更新"
                          : "允许覆盖或降级已安装的同 ID 插件"}
                      </label>
                    )}
                </div>
              </div>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-breach/35 bg-breach/10 px-3.5 py-2.5 text-xs text-breach"
            >
              {error}
            </div>
          )}

          {successMessage && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-xl border border-core/35 bg-core/10 px-3.5 py-2.5 text-xs font-medium text-core"
            >
              <CheckCircle2Icon className="size-4 shrink-0" />
              {successMessage}
            </div>
          )}

          {installedDebApps.length > 0 && (
            <div
              data-testid="installed-deb-apps"
              className="space-y-2 rounded-2xl border border-border bg-card/55 p-3.5"
            >
              <div className="flex items-center justify-between text-xs font-semibold text-foreground">
                <span className="inline-flex items-center gap-1.5">
                  <BoxIcon className="size-3.5 text-core" />
                  已装 Debian 容器应用（{installedDebApps.length}）
                </span>
                <span className="text-[11px] font-normal text-muted-foreground">
                  独立容器 · 升级不丢失
                </span>
              </div>
              <div className="space-y-1.5">
                {installedDebApps.map((app) => {
                  const acting = debActionPkg === app.package;
                  return (
                    <div
                      key={app.package}
                      className="flex items-center justify-between gap-2 rounded-xl bg-background/80 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-foreground">
                          {app.desktopEntries[0]?.name || app.package}{" "}
                          <span className="font-normal text-muted-foreground">
                            v{app.version}
                          </span>
                        </div>
                        <div className="truncate text-[11px] text-muted-foreground">
                          {app.package} · {app.architecture}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {app.desktopEntries.length > 0 && (
                          <button
                            type="button"
                            disabled={acting || busy}
                            onClick={() => void handleLaunchDeb(app.package)}
                            aria-label={`启动 ${app.package}`}
                            className="inline-flex items-center gap-1 rounded-full bg-primary/12 px-2.5 py-1 text-[11px] font-medium text-core transition hover:bg-primary/20 disabled:opacity-50"
                          >
                            <PlayIcon className="size-3" />
                            启动
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={acting || busy}
                          onClick={() => void handleUninstallDeb(app.package)}
                          aria-label={`卸载 ${app.package}`}
                          className="inline-flex items-center gap-1 rounded-full bg-breach/10 px-2.5 py-1 text-[11px] font-medium text-breach transition hover:bg-breach/20 disabled:opacity-50"
                        >
                          <Trash2Icon className="size-3" />
                          卸载
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-5 py-3.5">
          <button
            type="button"
            disabled={busy}
            onClick={resetAndClose}
            className="rounded-full bg-card px-4 py-2 text-xs font-medium text-foreground transition hover:bg-muted/80 disabled:opacity-50"
          >
            关闭
          </button>
          {inspection?.canImport && (
            <button
              type="button"
              disabled={busy || debIncompatible}
              onClick={() => void handleInstall()}
              className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition hover:opacity-90 disabled:opacity-50"
            >
              {busy && <Loader2Icon className="size-3.5 animate-spin" />}
              {busy
                ? inspection.kind === "deb-package"
                  ? "正在容器内安装 .deb…"
                  : "正在校验并导入…"
                : inspection.kind === "deb-package"
                  ? "安装到 Debian 容器"
                  : "确认导入并安装"}
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}
