import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2Icon,
  ExternalLinkIcon,
  GlobeIcon,
  LockIcon,
  PlusIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  Trash2Icon,
} from "lucide-react";
import { toast } from "sonner";

import {
  SECURITY_INPUT_CLASS,
  SECURITY_MONO_INPUT_CLASS,
  SECURITY_PRIMARY_BUTTON_CLASS,
} from "./account-security-constants";
import {
  fetchGuardrailsPosture,
  probeShellCapabilityPosture,
  saveEmbedProxyPolicy,
  saveGuardrailsPolicy,
  type EmbedProxyPolicy,
  type GuardrailsPolicy,
  type GuardrailsPostureResponse,
  type ShellCapabilityPosture,
} from "./security-guardrails";
import { cn } from "@/lib/utils";

function defaultSelfTestUrl(): string {
  if (typeof window !== "undefined" && window.location?.origin) {
    return `${window.location.origin}/api/appliance/embed-proxy/selftest`;
  }
  return "http://127.0.0.1:18000/api/appliance/embed-proxy/selftest";
}

const CURATED_PROXY_APPS = [
  { id: "homeassistant", name: "Home Assistant", summary: "家庭自动化中枢", url: "http://homeassistant.local:8123" },
  { id: "n8n", name: "n8n 工作流", summary: "自动化编排引擎", url: "http://127.0.0.1:5678" },
  { id: "gitea", name: "Gitea 代码仓", summary: "私有 Git 托管", url: "http://127.0.0.1:3000" },
  { id: "grafana", name: "Grafana 监控", summary: "指标与日志大盘", url: "http://127.0.0.1:3001" },
  { id: "immich", name: "Immich 相册", summary: "私有 AI 相册", url: "http://127.0.0.1:2283" },
  { id: "echo-preview", name: "代理网关穿透自检", summary: "实测剥离 X-Frame-Options: DENY", url: "" },
] as const;

const STATUS_STYLE: Record<string, { label: string; badge: string }> = {
  active: {
    label: "已启用",
    badge: "border-emerald-500/35 bg-emerald-500/12 text-emerald-600 dark:text-emerald-400",
  },
  partial: {
    label: "部分启用",
    badge: "border-amber-500/35 bg-amber-500/12 text-amber-600 dark:text-amber-400",
  },
  degraded: {
    label: "异常降级",
    badge: "border-destructive/40 bg-destructive/12 text-destructive",
  },
};

export function SecurityGuardrailsPanel({
  isDeviceOperator,
  onOpenProxiedWindow,
}: {
  isDeviceOperator: boolean;
  onOpenProxiedWindow?: (url: string, title?: string) => void;
}) {
  const [posture, setPosture] = useState<GuardrailsPostureResponse | null>(null);
  const [shellPosture, setShellPosture] = useState<ShellCapabilityPosture | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Embed Proxy draft state
  const [allowPrivateLan, setAllowPrivateLan] = useState(true);
  const [stripFrameHeaders, setStripFrameHeaders] = useState(true);
  const [allowedOrigins, setAllowedOrigins] = useState<string[]>([]);
  const [newOrigin, setNewOrigin] = useState("");
  const [savingProxy, setSavingProxy] = useState(false);

  // Proxy launcher preview input
  const [launchUrl, setLaunchUrl] = useState(() => defaultSelfTestUrl());

  // Guardrails draft state
  const [workspacePaths, setWorkspacePaths] = useState<string[]>([]);
  const [newWorkspacePath, setNewWorkspacePath] = useState("");
  const [networkDomains, setNetworkDomains] = useState<string[]>([]);
  const [newNetworkDomain, setNewNetworkDomain] = useState("");
  const [requireHighRiskApproval, setRequireHighRiskApproval] = useState(true);
  const [clipboardRelayEnabled, setClipboardRelayEnabled] = useState(true);
  const [browserRelayEnabled, setBrowserRelayEnabled] = useState(true);
  const [auditRetentionDays, setAuditRetentionDays] = useState(90);
  const [savingGuardrails, setSavingGuardrails] = useState(false);

  const syncFromResponse = useCallback((data: GuardrailsPostureResponse) => {
    setPosture(data);
    const ep: EmbedProxyPolicy = data.embedProxyPolicy;
    setAllowPrivateLan(Boolean(ep.allowPrivateLan));
    setStripFrameHeaders(Boolean(ep.stripFrameHeaders));
    setAllowedOrigins(Array.isArray(ep.allowedOrigins) ? ep.allowedOrigins : []);

    const gp: GuardrailsPolicy = data.policy;
    setWorkspacePaths(
      Array.isArray(gp.workspacePathAllowlist) ? gp.workspacePathAllowlist : [],
    );
    setNetworkDomains(
      Array.isArray(gp.networkDomainAllowlist) ? gp.networkDomainAllowlist : [],
    );
    setRequireHighRiskApproval(Boolean(gp.requireHighRiskApproval));
    setClipboardRelayEnabled(Boolean(gp.clipboardRelayEnabled));
    setBrowserRelayEnabled(Boolean(gp.browserRelayEnabled));
    setAuditRetentionDays(Number(gp.auditRetentionDays) || 90);
  }, []);

  const reload = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    try {
      const [data, shell] = await Promise.all([
        fetchGuardrailsPosture(signal),
        probeShellCapabilityPosture(),
      ]);
      syncFromResponse(data);
      setShellPosture(shell);
    } catch (reason) {
      if (signal?.aborted) return;
      setError(
        reason instanceof Error ? reason.message : "读取权限与生态护栏失败",
      );
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [syncFromResponse]);

  useEffect(() => {
    const controller = new AbortController();
    void reload(controller.signal);
    return () => controller.abort();
  }, [reload]);

  const addOrigin = () => {
    const candidate = newOrigin.trim();
    if (!candidate) return;
    if (!allowedOrigins.includes(candidate)) {
      setAllowedOrigins((prev) => [...prev, candidate]);
    }
    setNewOrigin("");
  };

  const addWorkspacePath = () => {
    const candidate = newWorkspacePath.trim();
    if (!candidate) return;
    if (!workspacePaths.includes(candidate)) {
      setWorkspacePaths((prev) => [...prev, candidate]);
    }
    setNewWorkspacePath("");
  };

  const addNetworkDomain = () => {
    const candidate = newNetworkDomain.trim().toLowerCase();
    if (!candidate) return;
    if (!networkDomains.includes(candidate)) {
      setNetworkDomains((prev) => [...prev, candidate]);
    }
    setNewNetworkDomain("");
  };

  const handleSaveEmbedProxy = async () => {
    if (!isDeviceOperator || savingProxy) return;
    setSavingProxy(true);
    try {
      const updated = await saveEmbedProxyPolicy({
        allowPrivateLan,
        stripFrameHeaders,
        allowedOrigins,
      });
      setAllowedOrigins(updated.allowedOrigins);
      toast.success("已保存同源应用代理网关策略");
      await reload();
    } catch (reason) {
      toast.error(
        reason instanceof Error ? reason.message : "保存应用代理策略失败",
      );
    } finally {
      setSavingProxy(false);
    }
  };

  const handleSaveGuardrails = async () => {
    if (!isDeviceOperator || savingGuardrails) return;
    setSavingGuardrails(true);
    try {
      await saveGuardrailsPolicy({
        workspacePathAllowlist: workspacePaths,
        networkDomainAllowlist: networkDomains,
        requireHighRiskApproval,
        clipboardRelayEnabled,
        browserRelayEnabled,
        auditRetentionDays,
      });
      toast.success("已保存企业沙箱与权限护栏策略");
      await reload();
    } catch (reason) {
      toast.error(
        reason instanceof Error ? reason.message : "保存权限护栏策略失败",
      );
    } finally {
      setSavingGuardrails(false);
    }
  };

  const handleLaunchProxiedWindow = () => {
    const target = launchUrl.trim();
    if (!target) return;
    if (!onOpenProxiedWindow) {
      toast.info("当前仅可在桌面工作台模式下打开代理窗口");
      return;
    }
    let title = "代理应用窗口";
    try {
      title = new URL(target).hostname || title;
    } catch {
      toast.error("请输入合法的 http:// 或 https:// 地址");
      return;
    }
    onOpenProxiedWindow(target, title);
    toast.success("已通过同源代理网关打开桌面窗口");
  };

  return (
    <div className="space-y-6" data-testid="security-guardrails-panel">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-[24px] font-semibold tracking-tight">
            权限与生态护栏
          </h1>
          <p className="mt-1 text-[13px] text-muted-foreground">
            管理 Echo-Shell 原生能力、同源应用窗化代理、工作区沙箱白名单与审计态势
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-xs font-medium">
            {shellPosture ? (
              <>
                <CheckCircle2Icon className="size-3.5 text-emerald-500" />
                Echo-Shell 原生宿主（{shellPosture.platform}）
              </>
            ) : (
              <>
                <GlobeIcon className="size-3.5 text-core" />
                Web / 本地 Runtime 宿主
              </>
            )}
          </span>
          {posture && (
            <span
              data-testid="guardrails-posture-score"
              className="inline-flex items-center gap-1.5 rounded-full border border-core/35 bg-core/10 px-3 py-1 text-xs font-semibold text-core"
            >
              <ShieldCheckIcon className="size-3.5" />
              安全与生态评估：{posture.score.toFixed(1)} · {posture.grade}
            </span>
          )}
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}

      {/* 1. 能力态势卡片 */}
      <section className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <h2 className="text-sm font-semibold">实时安全与生态态势</h2>
        {loading && !posture ? (
          <p className="mt-3 text-xs text-muted-foreground">正在检测系统能力…</p>
        ) : (
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {(posture?.items ?? []).map((item) => {
              const badge = STATUS_STYLE[item.status] ?? STATUS_STYLE.partial!;
              return (
                <article
                  key={item.id}
                  data-testid={`guardrail-card-${item.id}`}
                  className="rounded-xl border border-border/80 bg-background/60 p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold">{item.title}</h3>
                    <span
                      className={cn(
                        "rounded-full border px-2 py-0.5 text-micro font-medium",
                        badge.badge,
                      )}
                    >
                      {badge.label}
                    </span>
                  </div>
                  <p className="mt-1.5 text-micro leading-5 text-muted-foreground">
                    {item.summary}
                  </p>
                  <p className="mt-2 font-mono text-micro text-foreground/85">
                    {item.metric}
                  </p>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* 2. 同源应用代理网关 */}
      <section className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold">同源应用代理网关（生态窗化）</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              让自托管/内网或白名单公网 Web 应用绕开 X-Frame-Options，直接作为 Echo OS 窗口嵌入（严格阻断云元数据与未授权公网 SSRF）。
            </p>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex items-center justify-between gap-3 rounded-xl border border-border/80 bg-background/60 px-3.5 py-2.5 text-xs">
            <span>放行本机 / 局域网私有服务</span>
            <input
              type="checkbox"
              checked={allowPrivateLan}
              disabled={!isDeviceOperator}
              onChange={(e) => setAllowPrivateLan(e.target.checked)}
              className="size-4 accent-[#007AFF]"
            />
          </label>
          <label className="flex items-center justify-between gap-3 rounded-xl border border-border/80 bg-background/60 px-3.5 py-2.5 text-xs">
            <span>自动剥离防嵌套响应头</span>
            <input
              type="checkbox"
              checked={stripFrameHeaders}
              disabled={!isDeviceOperator}
              onChange={(e) => setStripFrameHeaders(e.target.checked)}
              className="size-4 accent-[#007AFF]"
            />
          </label>
        </div>

        <div className="space-y-2">
          <label className="block text-xs font-medium text-foreground/90">
            公网源站白名单（如 https://docs.example.com）
          </label>
          <div className="flex gap-2">
            <input
              type="url"
              data-testid="embed-origin-input"
              value={newOrigin}
              disabled={!isDeviceOperator}
              onChange={(e) => setNewOrigin(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addOrigin();
                }
              }}
              placeholder="https://app.example.com"
              className={SECURITY_MONO_INPUT_CLASS}
            />
            <button
              type="button"
              data-testid="add-embed-origin-btn"
              disabled={!isDeviceOperator}
              onClick={addOrigin}
              className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-border bg-background px-3 text-xs font-medium hover:bg-muted disabled:opacity-50"
            >
              <PlusIcon className="size-3.5" />
              添加源站
            </button>
          </div>
          {allowedOrigins.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {allowedOrigins.map((origin) => (
                <span
                  key={origin}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1 font-mono text-micro"
                >
                  {origin}
                  {isDeviceOperator && (
                    <button
                      type="button"
                      aria-label={`移除 ${origin}`}
                      onClick={() =>
                        setAllowedOrigins((prev) => prev.filter((item) => item !== origin))
                      }
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2Icon className="size-3" />
                    </button>
                  )}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-3">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <input
              type="url"
              data-testid="launch-proxy-url-input"
              value={launchUrl}
              onChange={(e) => setLaunchUrl(e.target.value)}
              placeholder="输入内网或白名单地址直接以代理窗口打开"
              className={SECURITY_MONO_INPUT_CLASS}
            />
            <button
              type="button"
              data-testid="launch-proxy-window-btn"
              onClick={handleLaunchProxiedWindow}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-core/35 bg-core/10 px-3 text-xs font-medium text-core hover:bg-core/20"
            >
              <ExternalLinkIcon className="size-3.5" />
              代理窗化打开
            </button>
          </div>
          {isDeviceOperator && (
            <button
              type="button"
              data-testid="save-embed-proxy-policy"
              disabled={savingProxy}
              onClick={() => void handleSaveEmbedProxy()}
              className={SECURITY_PRIMARY_BUTTON_CLASS}
            >
              {savingProxy ? "保存中…" : "保存代理策略"}
            </button>
          )}
        </div>

        <div className="space-y-2 border-t border-border/70 pt-3">
          <h3 className="text-xs font-medium text-foreground/90">
            精选生态应用 · 一键代理窗化
          </h3>
          <div
            data-testid="curated-proxy-apps"
            className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3"
          >
            {CURATED_PROXY_APPS.map((preset) => (
              <div
                key={preset.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-border/75 bg-background/60 px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium">{preset.name}</div>
                  <div className="truncate text-micro text-muted-foreground">
                    {preset.summary}
                  </div>
                </div>
                <button
                  type="button"
                  data-testid={`curated-proxy-launch-${preset.id}`}
                  onClick={() => {
                    if (!onOpenProxiedWindow) {
                      toast.info("当前仅可在桌面工作台模式下打开代理窗口");
                      return;
                    }
                    onOpenProxiedWindow(
                      preset.id === "echo-preview" ? defaultSelfTestUrl() : preset.url,
                      preset.name,
                    );
                    toast.success(`已通过同源代理打开 ${preset.name}`);
                  }}
                  className="shrink-0 rounded-lg border border-core/35 bg-core/10 px-2.5 py-1 text-micro font-medium text-core transition hover:bg-core/20"
                >
                  一键窗化
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 3. 企业沙箱与执行护栏 */}
      <section className="space-y-4 rounded-2xl border border-border bg-card p-5 shadow-sm">
        <div className="flex items-center gap-2">
          <LockIcon className="size-4 text-core" />
          <div>
            <h2 className="text-sm font-semibold">企业沙箱与执行护栏</h2>
            <p className="text-xs text-muted-foreground">
              配置允许接入的本地工程目录、受控域名、超级剪贴板跨端开关及高危操作审计保留周期。
            </p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <label className="block text-xs font-medium">
              工作区目录白名单
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                data-testid="workspace-path-input"
                value={newWorkspacePath}
                disabled={!isDeviceOperator}
                onChange={(e) => setNewWorkspacePath(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addWorkspacePath();
                  }
                }}
                placeholder="E:/Projects/echo-monorepo"
                className={SECURITY_MONO_INPUT_CLASS}
              />
              <button
                type="button"
                data-testid="add-workspace-path-btn"
                disabled={!isDeviceOperator}
                onClick={addWorkspacePath}
                className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-border bg-background px-3 text-xs font-medium hover:bg-muted disabled:opacity-50"
              >
                <PlusIcon className="size-3.5" />
                添加
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {workspacePaths.map((p) => (
                <span
                  key={p}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1 font-mono text-micro"
                >
                  {p}
                  {isDeviceOperator && (
                    <button
                      type="button"
                      aria-label={`移除目录 ${p}`}
                      onClick={() =>
                        setWorkspacePaths((prev) => prev.filter((item) => item !== p))
                      }
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2Icon className="size-3" />
                    </button>
                  )}
                </span>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-medium">
              受控外网域名白名单
            </label>
            <div className="flex gap-2">
              <input
                type="text"
                data-testid="network-domain-input"
                value={newNetworkDomain}
                disabled={!isDeviceOperator}
                onChange={(e) => setNewNetworkDomain(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addNetworkDomain();
                  }
                }}
                placeholder="api.github.com"
                className={SECURITY_MONO_INPUT_CLASS}
              />
              <button
                type="button"
                data-testid="add-network-domain-btn"
                disabled={!isDeviceOperator}
                onClick={addNetworkDomain}
                className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-border bg-background px-3 text-xs font-medium hover:bg-muted disabled:opacity-50"
              >
                <PlusIcon className="size-3.5" />
                添加
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {networkDomains.map((d) => (
                <span
                  key={d}
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background px-2.5 py-1 font-mono text-micro"
                >
                  {d}
                  {isDeviceOperator && (
                    <button
                      type="button"
                      aria-label={`移除域名 ${d}`}
                      onClick={() =>
                        setNetworkDomains((prev) => prev.filter((item) => item !== d))
                      }
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2Icon className="size-3" />
                    </button>
                  )}
                </span>
              ))}
            </div>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="flex items-center justify-between gap-2 rounded-xl border border-border/80 bg-background/60 px-3 py-2 text-xs">
            <span>高危动作审批拦截</span>
            <input
              type="checkbox"
              checked={requireHighRiskApproval}
              disabled={!isDeviceOperator}
              onChange={(e) => setRequireHighRiskApproval(e.target.checked)}
              className="size-4 accent-[#007AFF]"
            />
          </label>
          <label className="flex items-center justify-between gap-2 rounded-xl border border-border/80 bg-background/60 px-3 py-2 text-xs">
            <span>超级剪贴板中继</span>
            <input
              type="checkbox"
              checked={clipboardRelayEnabled}
              disabled={!isDeviceOperator}
              onChange={(e) => setClipboardRelayEnabled(e.target.checked)}
              className="size-4 accent-[#007AFF]"
            />
          </label>
          <label className="flex items-center justify-between gap-2 rounded-xl border border-border/80 bg-background/60 px-3 py-2 text-xs">
            <span>浏览器登录态中继</span>
            <input
              type="checkbox"
              checked={browserRelayEnabled}
              disabled={!isDeviceOperator}
              onChange={(e) => setBrowserRelayEnabled(e.target.checked)}
              className="size-4 accent-[#007AFF]"
            />
          </label>
          <label className="flex items-center gap-2 rounded-xl border border-border/80 bg-background/60 px-3 py-1.5 text-xs">
            <span className="shrink-0">审计天数</span>
            <input
              type="number"
              min={7}
              max={3650}
              value={auditRetentionDays}
              disabled={!isDeviceOperator}
              onChange={(e) =>
                setAuditRetentionDays(Math.max(7, Number(e.target.value) || 90))
              }
              className={cn(SECURITY_INPUT_CLASS, "h-7 px-2 text-xs")}
            />
          </label>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-border/70 pt-3">
          {!isDeviceOperator ? (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <ShieldAlertIcon className="size-3.5" />
              当前为只读成员视图，仅设备管理员可修改企业护栏策略
            </p>
          ) : (
            <span className="text-xs text-muted-foreground">
              变更将实时写入持久化 HMAC 审计链
            </span>
          )}
          {isDeviceOperator && (
            <button
              type="button"
              data-testid="save-guardrails-policy"
              disabled={savingGuardrails}
              onClick={() => void handleSaveGuardrails()}
              className={SECURITY_PRIMARY_BUTTON_CLASS}
            >
              {savingGuardrails ? "保存中…" : "保存护栏策略"}
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
