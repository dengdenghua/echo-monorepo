import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowLeftIcon,
  CheckCircle2Icon,
  KeyRoundIcon,
  PackagePlusIcon,
  ServerIcon,
  SmartphoneIcon,
  TvIcon,
  UploadCloudIcon,
} from "lucide-react";
import { toast } from "sonner";

import {
  fetchDebSubsystemStatus,
  inspectOfflinePackageFile,
  installOfflinePackage,
  type DebSubsystemStatus,
  type OfflinePackageInspection,
} from "@/appliance/offline-package";
import {
  decodeCinemaPluginShareCode,
  fetchCinemaPlugins,
  importCinemaPlugin,
  saveCinemaScraper,
  toggleCinemaPlugin,
} from "@/core/tv/cinema";
import type { CinemaSourcePlugin } from "@/core/tv/cinema-types";
import { FALLBACK_PLUGINS } from "./cinema-sources-catalog";
import { TVCompanionLivingRoomPanel } from "./tv-companion-living-room-panel";

type CompanionMode = "configure" | "offline" | "living-room";

/**
 * Mobile-responsive landing page opened when scanning a QR code from Echo OS TV.
 * Allows entering NAS/WebDAV/Emby/TMDB credentials or pushing offline packages
 * (.echo-plugin.json / .zip / .deb) directly from the user's phone without typing on a remote.
 */
export default function TVCompanionPage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const kind = searchParams.get("kind") || "cinema";
  const targetId = searchParams.get("target") || "";
  const isOfflineTarget = targetId === "offline-import";

  const [mode, setMode] = useState<CompanionMode>(
    isOfflineTarget ? "offline" : "configure",
  );
  const [plugins, setPlugins] = useState<CinemaSourcePlugin[]>(FALLBACK_PLUGINS);
  const [selectedId, setSelectedId] = useState<string>(
    isOfflineTarget ? "" : targetId,
  );

  // Configuration form fields
  const [serverUrl, setServerUrl] = useState("");
  const [customName, setCustomName] = useState("");
  const [basePath, setBasePath] = useState("/");

  // Offline upload / share code fields
  const fileRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [inspection, setInspection] = useState<OfflinePackageInspection | null>(
    null,
  );
  const [shareCode, setShareCode] = useState("");
  const [overwrite, setOverwrite] = useState(false);

  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [debStatus, setDebStatus] = useState<DebSubsystemStatus | null>(null);

  useEffect(() => {
    setMode(targetId === "offline-import" ? "offline" : "configure");
    if (targetId && targetId !== "offline-import") {
      setSelectedId(targetId);
    }
  }, [targetId]);

  useEffect(() => {
    let cancelled = false;
    void fetchCinemaPlugins()
      .then((list) => {
        if (!cancelled && list.length > 0) setPlugins(list);
      })
      .catch(() => {
        /* Fallback list remains active in standalone/offline preview */
      });
    void fetchDebSubsystemStatus()
      .then((status) => {
        if (!cancelled && status) setDebStatus(status);
      })
      .catch(() => {
        /* Optional subsystem status in standalone preview */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const configurablePlugins = useMemo(
    () => plugins.filter((p) => !p.zero_config),
    [plugins],
  );

  const activePlugin = useMemo(
    () =>
      plugins.find((p) => p.id === selectedId) ??
      configurablePlugins[0] ??
      plugins[0],
    [configurablePlugins, plugins, selectedId],
  );

  useEffect(() => {
    if (!activePlugin) return;
    setServerUrl(activePlugin.preset_url || "");
    setCustomName(activePlugin.name || "");
    setBasePath(activePlugin.preset_base_path || "/");
  }, [activePlugin]);

  const handleSaveConfig = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activePlugin) return;
    // Read only the controls mounted for this plugin. Switching the keyed form
    // discards drafts, including a hidden TMDB key or another NAS's password.
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      if (activePlugin.id === "tmdb_scraper") {
        const apiKey = String(fields.get("tmdb_api_key") ?? "").trim();
        if (!apiKey) {
          throw new Error("请输入 TMDB API Key 或 Read Access Token");
        }
        await saveCinemaScraper({
          enabled: true,
          auto_scrape: true,
          tmdb_api_key: apiKey,
        });
        const msg = "TMDB 中文刮削密钥已保存并同步到电视端";
        setStatusMessage(msg);
        toast.success(msg);
      } else {
        await toggleCinemaPlugin(activePlugin.id, {
          enabled: true,
          url: serverUrl.trim() || undefined,
          name: customName.trim() || activePlugin.name,
          base_path: basePath.trim() || undefined,
          username: String(fields.get("username") ?? "").trim() || undefined,
          password: String(fields.get("password") ?? "") || undefined,
        });
        const msg = `已连接「${activePlugin.name}」并自动同步到大屏`;
        setStatusMessage(msg);
        toast.success(msg);
      }
    } catch (reason) {
      const msg = reason instanceof Error ? reason.message : "保存配置失败";
      setErrorMessage(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  const handlePickFile = async (file: File | null | undefined) => {
    if (!file) return;
    setErrorMessage(null);
    setStatusMessage(null);
    setSelectedFile(file);
    try {
      const result = await inspectOfflinePackageFile(file);
      setInspection(result);
    } catch (reason) {
      setInspection(null);
      setErrorMessage(
        reason instanceof Error ? reason.message : "无法解析所选离线包",
      );
    }
  };

  const handleInstallFile = async () => {
    if (!selectedFile || !inspection || !inspection.canImport) return;
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const result = await installOfflinePackage(selectedFile, inspection, {
        overwrite,
        autoConnect: true,
      });
      if (result.status === "already_installed") {
        setErrorMessage(result.message);
        return;
      }
      setStatusMessage(result.message);
      toast.success(result.message);
    } catch (reason) {
      const msg = reason instanceof Error ? reason.message : "推送离线包失败";
      setErrorMessage(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  const handleImportCode = async () => {
    const trimmed = shareCode.trim();
    if (!trimmed) return;
    const decoded = decodeCinemaPluginShareCode(trimmed);
    if (!decoded) {
      setErrorMessage("分享码格式无效，请输入 echo-cinema://v1/... 或 JSON 清单");
      return;
    }
    setBusy(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const res = await importCinemaPlugin({ code: trimmed, auto_connect: true });
      const msg = `已导入「${res.plugin?.name || decoded.name}」到电视影院`;
      setStatusMessage(msg);
      toast.success(msg);
      setShareCode("");
    } catch (reason) {
      const msg = reason instanceof Error ? reason.message : "分享码导入失败";
      setErrorMessage(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  };

  const isTmdb = activePlugin?.id === "tmdb_scraper";
  const isCapabilityTarget = kind === "capability" || kind === "local";

  return (
    <div className="min-h-screen bg-background px-4 pt-6 pb-28 text-foreground">
      <div className="mx-auto max-w-xl space-y-5">
        <header className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-card/85 px-4 py-3.5 shadow-sm">
          <div className="flex items-center gap-2.5">
            <span className="grid size-9 place-items-center rounded-xl bg-primary/15 text-core">
              <SmartphoneIcon className="size-4.5" />
            </span>
            <div>
              <h1 className="text-base font-semibold">Echo TV 手机伴侣助手</h1>
              <p className="text-xs text-muted-foreground">
                免用电视遥控器打字 · 手机填写或推送后大屏自动同步
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => navigate("/tv")}
            className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-3 py-1.5 text-xs font-medium hover:bg-muted"
          >
            <ArrowLeftIcon className="size-3.5" />
            返回大屏
          </button>
        </header>

        <div
          data-testid="companion-host-status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/80 bg-card/70 px-3.5 py-2 text-xs text-muted-foreground"
        >
          <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
            <ServerIcon className="size-3.5 text-core" />
            <span>
              当前连接主机：
              {typeof window !== "undefined" && window.location.host
                ? window.location.host
                : "Echo OS"}
            </span>
          </span>
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
              debStatus?.available
                ? "bg-emerald-500/15 text-emerald-500"
                : "bg-muted text-muted-foreground"
            }`}
          >
            {debStatus?.available
              ? `Debian 容器就绪 (${debStatus.hostArchitecture}) · 已装 ${debStatus.installedCount} 项`
              : "插件 / 影视分享码就绪"}
          </span>
        </div>

        <div className="flex gap-1.5 rounded-2xl border border-border bg-card/60 p-1.5" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "configure"}
            onClick={() => setMode("configure")}
            className={`flex flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-xl px-2 py-2 text-[11px] font-semibold transition sm:gap-1.5 sm:px-3 sm:text-xs ${
              mode === "configure"
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <ServerIcon className="size-3.5 shrink-0" />
            片源配置
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "offline"}
            onClick={() => setMode("offline")}
            className={`flex flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-xl px-2 py-2 text-[11px] font-semibold transition sm:gap-1.5 sm:px-3 sm:text-xs ${
              mode === "offline"
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <PackagePlusIcon className="size-3.5 shrink-0" />
            离线包
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "living-room"}
            onClick={() => setMode("living-room")}
            data-testid="tab-companion-living-room"
            className={`flex flex-1 items-center justify-center gap-1 whitespace-nowrap rounded-xl px-2 py-2 text-[11px] font-semibold transition sm:gap-1.5 sm:px-3 sm:text-xs ${
              mode === "living-room"
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <TvIcon className="size-3.5 shrink-0" />
            客厅遥控
          </button>
        </div>

        {statusMessage && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-xl border border-core/35 bg-core/10 px-4 py-3 text-xs font-medium text-core"
          >
            <CheckCircle2Icon className="size-4 shrink-0" />
            {statusMessage}
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="rounded-xl border border-breach/35 bg-breach/10 px-4 py-3 text-xs text-breach"
          >
            {errorMessage}
          </div>
        )}

        {mode === "configure" && isCapabilityTarget && (
          <section className="space-y-4 rounded-2xl border border-border bg-card/85 p-5 shadow-sm">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <KeyRoundIcon className="size-4 text-core" />
              能力授权与工作台配置（{targetId || "扩展能力"}）
            </div>
            <p className="text-xs leading-5 text-muted-foreground">
              该 Agent 能力需要完成 OAuth 登录或 API Key 授权。可在下方工作台插件中心一键完成授权，电视端将自动启用。
            </p>
            <button
              type="button"
              onClick={() =>
                navigate(`/workspace/agents?surface=chat&tab=plugins&highlight=${encodeURIComponent(targetId)}`)
              }
              className="w-full rounded-full bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground"
            >
              打开工作台插件授权
            </button>
          </section>
        )}

        {mode === "configure" && !isCapabilityTarget && activePlugin && (
          <form
            key={activePlugin.id}
            onSubmit={(e) => void handleSaveConfig(e)}
            className="space-y-4 rounded-2xl border border-border bg-card/85 p-5 shadow-sm"
          >
            <div className="space-y-1.5">
              <label htmlFor="tv-companion-plugin" className="text-xs font-medium">
                选择要接入的电视片源 / NAS
              </label>
              <select
                id="tv-companion-plugin"
                value={activePlugin.id}
                disabled={busy}
                onChange={(e) => setSelectedId(e.target.value)}
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none"
              >
                {plugins.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            {activePlugin.preset_urls?.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {activePlugin.preset_urls.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setServerUrl(preset.url)}
                    className="rounded-full border border-border bg-background px-2.5 py-1 text-[11px] hover:border-core"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            )}

            {isTmdb ? (
              <div className="space-y-1.5">
                <label htmlFor="tv-companion-apikey" className="text-xs font-medium">
                  TMDB API Key / Bearer Token
                </label>
                <input
                  id="tv-companion-apikey"
                  type="password"
                    name="tmdb_api_key"
                  placeholder="输入 TMDB v3 API Key 或 v4 Bearer Token"
                  className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none"
                />
              </div>
            ) : (
              <>
                <div className="space-y-1.5">
                  <label htmlFor="tv-companion-url" className="text-xs font-medium">
                    服务器 / 订阅地址 URL
                  </label>
                  <input
                    id="tv-companion-url"
                    type="url"
                    value={serverUrl}
                    onChange={(e) => setServerUrl(e.target.value)}
                    placeholder="http://192.168.1.10:8096"
                    className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none"
                  />
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label htmlFor="tv-companion-user" className="text-xs font-medium">
                      账号（可选）
                    </label>
                    <input
                      id="tv-companion-user"
                      name="username"
                      placeholder="NAS / 媒体库用户名"
                      className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="tv-companion-pass" className="text-xs font-medium">
                      密码（可选）
                    </label>
                    <input
                      id="tv-companion-pass"
                      type="password"
                      name="password"
                      placeholder="密码或访问令牌"
                      className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none"
                    />
                  </div>
                </div>
                {activePlugin.source_kind === "webdav" && (
                  <div className="space-y-1.5">
                    <label htmlFor="tv-companion-basepath" className="text-xs font-medium">
                      挂载路径
                    </label>
                    <input
                      id="tv-companion-basepath"
                      value={basePath}
                      onChange={(e) => setBasePath(e.target.value)}
                      placeholder="/dav"
                      className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm outline-none"
                    />
                  </div>
                )}
              </>
            )}

            <button
              type="submit"
              disabled={busy}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-full bg-primary px-4 py-2.5 text-xs font-semibold text-primary-foreground disabled:opacity-50"
            >
              <TvIcon className="size-3.5" />
              {busy ? "正在保存并同步…" : `保存并同步「${activePlugin.name}」到电视`}
            </button>
          </form>
        )}

        {mode === "offline" && (
          <section className="space-y-4 rounded-2xl border border-border bg-card/85 p-5 shadow-sm">
            <div className="flex flex-col items-center rounded-xl border border-dashed border-border bg-background/60 px-4 py-5 text-center">
              <UploadCloudIcon className="size-7 text-core" />
              <p className="mt-2 text-sm font-medium">
                从手机选择离线安装包推送到电视 / Echo 主机
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                支持 <code>.echo-plugin.json</code>、<code>.zip</code>（技能/插件包）及{" "}
                <code>.deb</code> 容器应用
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => fileRef.current?.click()}
                className="mt-3 rounded-full bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground"
              >
                选择手机本地文件
              </button>
              <input
                ref={fileRef}
                type="file"
                aria-label="选择推送文件"
                accept=".echo-plugin.json,.json,.zip,.deb,.flatpak,.flatpakref"
                className="hidden"
                onChange={(e) => {
                  void handlePickFile(e.currentTarget.files?.[0]);
                  e.currentTarget.value = "";
                }}
              />
            </div>

            {inspection && (
              <div
                data-testid="companion-package-preview"
                className="space-y-2 rounded-xl border border-border bg-background/80 p-3.5 text-xs"
              >
                <div className="font-semibold">{inspection.title}</div>
                <p className="text-muted-foreground">{inspection.summary}</p>
                {inspection.canImport &&
                  (inspection.kind === "skill-zip" || inspection.kind === "plugin-zip") && (
                    <label className="inline-flex items-center gap-2 text-[11px]">
                      <input
                        type="checkbox"
                        checked={overwrite}
                        onChange={(e) => setOverwrite(e.target.checked)}
                      />
                      覆盖已安装的同名包
                    </label>
                  )}
                {inspection.canImport && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleInstallFile()}
                    className="w-full rounded-full bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground"
                  >
                    {busy ? "正在推送安装…" : "一键推送到电视/主机并安装"}
                  </button>
                )}
              </div>
            )}

            <div className="space-y-2 border-t border-border pt-3">
              <label htmlFor="tv-companion-sharecode" className="text-xs font-medium">
                或直接粘贴影视插件分享码
              </label>
              <textarea
                id="tv-companion-sharecode"
                rows={2}
                value={shareCode}
                onChange={(e) => setShareCode(e.target.value)}
                placeholder="echo-cinema://v1/..."
                className="w-full rounded-xl border border-border bg-background px-3 py-2 text-xs outline-none"
              />
              <button
                type="button"
                disabled={busy || !shareCode.trim()}
                onClick={() => void handleImportCode()}
                className="w-full rounded-full border border-border bg-background px-4 py-2 text-xs font-semibold hover:bg-muted disabled:opacity-50"
              >
                推送分享码到电视
              </button>
            </div>
          </section>
        )}

        {mode === "living-room" && <TVCompanionLivingRoomPanel />}
      </div>
    </div>
  );
}
