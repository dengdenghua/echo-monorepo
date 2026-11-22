import {
  AlertTriangleIcon,
  BrainCircuitIcon,
  CheckCircle2Icon,
  KeyRoundIcon,
  Loader2Icon,
  LockIcon,
  PlusIcon,
  RefreshCwIcon,
  ShieldCheckIcon,
  Trash2Icon,
  TvIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useId, useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";

import { Switch } from "@/components/ui/switch";
import {
  buildScopedFactInput,
  buildToggleFactTierPatch,
  cleanFactDisplayContent,
  isFamilySharedFact,
  registerSurrogateHandle,
  removeSurrogateHandle,
  useSurrogateHandles,
  type MemoryTier,
} from "@/core/ambient";
import {
  useCreateMemoryFact,
  useDeleteMemoryFact,
  useMemory,
  useMemoryConfig,
  useUpdateMemoryConfig,
  useUpdateMemoryFact,
} from "@/core/memory/hooks";
import {
  normalizeNetworkAccess,
  normalizePermissionMode,
  type NetworkAccessMode,
  type PermissionMode,
} from "@/core/permissions";
import { useLocalSettings } from "@/core/settings/hooks";
import { cn } from "@/lib/utils";

export type AmbientMemorySentinelTab = "memory" | "sentinel";

export interface AuditIntegritySummary {
  available: boolean;
  ok: boolean | null;
  entriesChecked: number;
}

export interface AmbientMemorySentinelSheetProps {
  open: boolean;
  onClose: () => void;
  auditIntegrity?: AuditIntegritySummary | null;
  trustedMcpCount?: number;
  onInsertCredentialHandle?: (handle: string) => void;
  initialTab?: AmbientMemorySentinelTab;
}

const PERMISSION_MODE_LABELS: Record<PermissionMode, string> = {
  default: "按需询问（沙箱写保护）",
  acceptEdits: "自动复核编辑",
  autoSandbox: "自动沙箱隔离",
  bypassPermissions: "完全访问（高危）",
  plan: "仅规划只读",
};

const NETWORK_ACCESS_LABELS: Record<NetworkAccessMode, string> = {
  deny: "外网隔离（仅模型推理）",
  common: "常用开发源白名单",
  full: "全网放行（Sentinel 污点追踪）",
};

export function AmbientMemorySentinelSheet(
  props: AmbientMemorySentinelSheetProps,
) {
  if (!props.open) return null;
  return <AmbientMemorySentinelSheetDialog {...props} />;
}

function AmbientMemorySentinelSheetDialog({
  onClose,
  auditIntegrity = null,
  trustedMcpCount = 0,
  onInsertCredentialHandle,
  initialTab = "memory",
}: AmbientMemorySentinelSheetProps) {
  const titleId = useId();
  const [activeTab, setActiveTab] =
    useState<AmbientMemorySentinelTab>(initialTab);
  const [newFactText, setNewFactText] = useState("");
  const [newFactTier, setNewFactTier] = useState<MemoryTier>("personal");

  const [credSlug, setCredSlug] = useState("");
  const [credLabel, setCredLabel] = useState("");
  const [credDomain, setCredDomain] = useState("");
  const [credError, setCredError] = useState<string | null>(null);

  const [settings] = useLocalSettings();
  const surrogateHandles = useSurrogateHandles();

  const {
    memory,
    isLoading: memoryLoading,
    error: memoryError,
    refetch: refetchMemory,
  } = useMemory();
  const {
    config: memoryConfig,
    error: configError,
    refetch: refetchConfig,
  } = useMemoryConfig();
  const updateConfig = useUpdateMemoryConfig();
  const createFact = useCreateMemoryFact();
  const updateFact = useUpdateMemoryFact();
  const deleteFact = useDeleteMemoryFact();

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const { personalFacts, familyFacts } = useMemo(() => {
    const facts = memory?.facts ?? [];
    return {
      personalFacts: facts.filter((fact) => !isFamilySharedFact(fact)),
      familyFacts: facts.filter((fact) => isFamilySharedFact(fact)),
    };
  }, [memory]);

  const permissionMode = normalizePermissionMode(
    settings.context.permission_mode,
  );
  const networkAccess =
    normalizeNetworkAccess(settings.context.network_access) ??
    (permissionMode === "bypassPermissions" ? "full" : "deny");

  const handleAddMemoryFact = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = newFactText.trim();
    if (!trimmed || createFact.isPending) return;
    try {
      await createFact.mutateAsync(buildScopedFactInput(trimmed, newFactTier));
      setNewFactText("");
      toast.success(
        newFactTier === "family"
          ? "已写入家庭共享记忆（客厅 TV 可同步使用）"
          : "已写入个人私有记忆（仅桌面可见）",
      );
    } catch (reason) {
      toast.error(
        reason instanceof Error ? reason.message : "无法保存记忆条目",
      );
    }
  };

  const handleRegisterSurrogate = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setCredError(null);
    try {
      const created = registerSurrogateHandle({
        slugOrHandle: credSlug,
        label: credLabel,
        domainScope: credDomain,
      });
      setCredSlug("");
      setCredLabel("");
      setCredDomain("");
      toast.success(`已登记符号凭证 ${created.handle}`);
    } catch (reason) {
      const message =
        reason instanceof Error ? reason.message : "无法登记符号凭证";
      setCredError(message);
      toast.error(message);
    }
  };

  const hasMemoryServiceError = Boolean(memoryError || configError);

  return (
    <div
      data-desktop-interactive
      data-testid="ambient-memory-sentinel-sheet"
      className="fixed inset-0 z-[130] grid place-items-center bg-black/40 p-4 backdrop-blur-md"
    >
      <button
        type="button"
        aria-label="关闭记忆与守卫面板"
        className="absolute inset-0 cursor-default"
        onClick={onClose}
      />

      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="relative flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-[26px] border border-border bg-card/95 text-foreground shadow-[0_32px_96px_rgba(0,0,0,0.42)] backdrop-blur-2xl"
      >
        <header className="flex items-center justify-between gap-3 border-b border-border px-6 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="grid size-9 shrink-0 place-items-center rounded-2xl bg-core/15 text-core">
              {activeTab === "memory" ? (
                <BrainCircuitIcon className="size-5" aria-hidden />
              ) : (
                <ShieldCheckIcon className="size-5" aria-hidden />
              )}
            </div>
            <div className="min-w-0">
              <h2
                id={titleId}
                className="truncate text-base font-semibold tracking-tight"
              >
                白盒记忆与 Muse Sentinel 守卫
              </h2>
              <p className="truncate text-xs text-muted-foreground">
                个人/家庭双层记忆隔离 · 污点感知审批与代理符号凭证保险箱
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="grid size-8 shrink-0 place-items-center rounded-full bg-foreground/8 text-muted-foreground transition-colors hover:bg-foreground/15 hover:text-foreground"
          >
            <XIcon className="size-4" />
          </button>
        </header>

        <div className="border-b border-border px-6 py-2.5">
          <div
            role="tablist"
            aria-label="记忆与安全守卫分区"
            className="inline-flex rounded-xl border border-border bg-muted/50 p-1"
          >
            <button
              type="button"
              role="tab"
              data-testid="ambient-tab-memory"
              aria-selected={activeTab === "memory"}
              onClick={() => setActiveTab("memory")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all",
                activeTab === "memory"
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <BrainCircuitIcon className="size-3.5" aria-hidden />
              记忆空间
            </button>
            <button
              type="button"
              role="tab"
              data-testid="ambient-tab-sentinel"
              aria-selected={activeTab === "sentinel"}
              onClick={() => setActiveTab("sentinel")}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all",
                activeTab === "sentinel"
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <ShieldCheckIcon className="size-3.5" aria-hidden />
              Sentinel 守卫与凭证
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          {activeTab === "memory" ? (
            <div className="space-y-5">
              {/* 记忆引擎全局开关 */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-muted/35 px-4 py-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-foreground">
                      自动记忆捕获
                    </div>
                    <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
                      从日常任务中自动提炼偏好（默认归入个人私有）
                    </p>
                  </div>
                  <Switch
                    aria-label="自动记忆捕获"
                    checked={Boolean(memoryConfig?.auto_capture_enabled)}
                    disabled={!memoryConfig || updateConfig.isPending}
                    onCheckedChange={(checked) => {
                      updateConfig.mutate({ auto_capture_enabled: checked });
                    }}
                  />
                </div>

                <div className="flex items-center justify-between gap-3 rounded-2xl border border-border bg-muted/35 px-4 py-3">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-foreground">
                      上下文记忆注入
                    </div>
                    <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
                      执行意图时按端侧权限注入匹配的白盒记忆
                    </p>
                  </div>
                  <Switch
                    aria-label="上下文记忆注入"
                    checked={Boolean(memoryConfig?.injection_enabled)}
                    disabled={!memoryConfig || updateConfig.isPending}
                    onCheckedChange={(checked) => {
                      updateConfig.mutate({ injection_enabled: checked });
                    }}
                  />
                </div>
              </div>

              {/* 新增白盒记忆表单 */}
              <form
                onSubmit={(event) => void handleAddMemoryFact(event)}
                className="rounded-2xl border border-border bg-muted/25 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-foreground">
                    写入白盒记忆
                  </span>
                  <div
                    role="radiogroup"
                    aria-label="新记忆可见层级"
                    className="inline-flex rounded-lg border border-border bg-card p-0.5 text-[11px]"
                  >
                    <button
                      type="button"
                      role="radio"
                      aria-checked={newFactTier === "personal"}
                      onClick={() => setNewFactTier("personal")}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors",
                        newFactTier === "personal"
                          ? "bg-primary text-primary-foreground"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <LockIcon className="size-3" aria-hidden />
                      个人私有
                    </button>
                    <button
                      type="button"
                      role="radio"
                      aria-checked={newFactTier === "family"}
                      onClick={() => setNewFactTier("family")}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors",
                        newFactTier === "family"
                          ? "bg-core text-white"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <TvIcon className="size-3" aria-hidden />
                      家庭共享 · 客厅可用
                    </button>
                  </div>
                </div>

                <div className="mt-3 flex items-center gap-2">
                  <input
                    type="text"
                    value={newFactText}
                    onChange={(event) => setNewFactText(event.target.value)}
                    placeholder="记录一条长期偏好、设备约定或家庭习惯…"
                    aria-label="新增记忆内容"
                    className="h-9 min-w-0 flex-1 rounded-xl border border-border bg-card px-3 text-xs outline-none transition focus:border-core/40 focus:ring-2 focus:ring-core/25"
                  />
                  <button
                    type="submit"
                    disabled={!newFactText.trim() || createFact.isPending}
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-primary px-3.5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <PlusIcon className="size-3.5" aria-hidden />
                    添加记忆
                  </button>
                </div>
              </form>

              {hasMemoryServiceError && (
                <div
                  role="alert"
                  data-testid="memory-service-error"
                  className="flex items-center justify-between gap-3 rounded-2xl border border-warning/35 bg-warning/10 px-4 py-3 text-xs text-warning"
                >
                  <div className="flex items-center gap-2">
                    <AlertTriangleIcon className="size-4 shrink-0" />
                    <span>
                      记忆服务暂不可用，当前无法同步远程记忆库；恢复连接后可重试。
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      void refetchMemory();
                      void refetchConfig();
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-warning/35 px-2.5 py-1 font-semibold transition-colors hover:bg-warning/15"
                  >
                    <RefreshCwIcon className="size-3" aria-hidden />
                    重试
                  </button>
                </div>
              )}

              {memoryLoading ? (
                <div className="flex items-center justify-center gap-2 rounded-2xl border border-border bg-muted/20 py-8 text-xs text-muted-foreground">
                  <Loader2Icon className="size-4 animate-spin" />
                  <span>正在读取双层白盒记忆…</span>
                </div>
              ) : (
                <div className="space-y-4">
                  {/* 个人私有记忆 */}
                  <div
                    data-testid="personal-memory-list"
                    className="rounded-2xl border border-border bg-muted/20 p-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                        <LockIcon
                          className="size-3.5 text-muted-foreground"
                          aria-hidden
                        />
                        <span>
                          个人私有记忆（仅桌面可见，绝不投上客厅公共屏）
                        </span>
                      </div>
                      <span className="rounded-full bg-foreground/8 px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                        {personalFacts.length}
                      </span>
                    </div>

                    {personalFacts.length === 0 ? (
                      <p className="mt-3 text-xs text-muted-foreground">
                        暂无个人私有记忆。默认捕获的偏好都会安全留在此层。
                      </p>
                    ) : (
                      <ul className="mt-3 space-y-2">
                        {personalFacts.map((fact) => (
                          <li
                            key={fact.id}
                            className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-3 py-2 text-xs"
                          >
                            <span className="min-w-0 flex-1 break-words text-foreground">
                              {cleanFactDisplayContent(fact.content)}
                            </span>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                disabled={updateFact.isPending}
                                onClick={() =>
                                  updateFact.mutate({
                                    factId: fact.id,
                                    input: buildToggleFactTierPatch(fact),
                                  })
                                }
                                className="rounded-lg border border-border px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
                              >
                                共享到客厅
                              </button>
                              <button
                                type="button"
                                disabled={deleteFact.isPending}
                                onClick={() => deleteFact.mutate(fact.id)}
                                aria-label={`删除 ${cleanFactDisplayContent(fact.content)}`}
                                className="inline-flex items-center gap-1 rounded-lg border border-breach/30 bg-breach/8 px-2 py-1 text-[11px] font-medium text-breach transition-colors hover:bg-breach/15 disabled:opacity-50"
                              >
                                <Trash2Icon className="size-3" aria-hidden />
                                删除
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* 家庭共享记忆 */}
                  <div
                    data-testid="family-memory-list"
                    className="rounded-2xl border border-core/25 bg-core/[0.04] p-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                        <TvIcon className="size-3.5 text-core" aria-hidden />
                        <span>家庭共享记忆（客厅 TV 可同步使用）</span>
                      </div>
                      <span className="rounded-full bg-core/15 px-2 py-0.5 text-[11px] font-semibold text-core">
                        {familyFacts.length}
                      </span>
                    </div>

                    {familyFacts.length === 0 ? (
                      <p className="mt-3 text-xs text-muted-foreground">
                        暂无家庭共享记忆。只有你显式授权的条目才会同步到客厅大屏。
                      </p>
                    ) : (
                      <ul className="mt-3 space-y-2">
                        {familyFacts.map((fact) => (
                          <li
                            key={fact.id}
                            className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card px-3 py-2 text-xs"
                          >
                            <span className="min-w-0 flex-1 break-words text-foreground">
                              {cleanFactDisplayContent(fact.content)}
                            </span>
                            <div className="flex shrink-0 items-center gap-1.5">
                              <button
                                type="button"
                                disabled={updateFact.isPending}
                                onClick={() =>
                                  updateFact.mutate({
                                    factId: fact.id,
                                    input: buildToggleFactTierPatch(fact),
                                  })
                                }
                                className="rounded-lg border border-border px-2 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
                              >
                                设为仅个人
                              </button>
                              <button
                                type="button"
                                disabled={deleteFact.isPending}
                                onClick={() => deleteFact.mutate(fact.id)}
                                aria-label={`删除 ${cleanFactDisplayContent(fact.content)}`}
                                className="inline-flex items-center gap-1 rounded-lg border border-breach/30 bg-breach/8 px-2 py-1 text-[11px] font-medium text-breach transition-colors hover:bg-breach/15 disabled:opacity-50"
                              >
                                <Trash2Icon className="size-3" aria-hidden />
                                删除
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-5">
              {/* 实时安全态势三联卡 */}
              <div className="grid gap-3 sm:grid-cols-3">
                <div
                  data-testid="sentinel-audit-status"
                  className="rounded-2xl border border-border bg-muted/30 p-3.5"
                >
                  <div className="text-[11px] font-medium text-muted-foreground">
                    审计链校验状态
                  </div>
                  <div className="mt-1.5 flex items-center gap-1.5 text-sm font-semibold">
                    {!auditIntegrity || !auditIntegrity.available ? (
                      <span className="text-muted-foreground">暂未就绪</span>
                    ) : auditIntegrity.ok === false ? (
                      <>
                        <AlertTriangleIcon className="size-4 shrink-0 text-breach" />
                        <span className="text-breach">检测到异常</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2Icon className="size-4 shrink-0 text-emerald-500" />
                        <span className="text-foreground">校验通过</span>
                      </>
                    )}
                  </div>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {auditIntegrity?.available
                      ? `已核验 ${auditIntegrity.entriesChecked} 条审计链记录`
                      : "等待后台任务投影同步审计链"}
                  </p>
                </div>

                <div
                  data-testid="sentinel-policy-status"
                  className="rounded-2xl border border-border bg-muted/30 p-3.5"
                >
                  <div className="text-[11px] font-medium text-muted-foreground">
                    当前权限与网络策略
                  </div>
                  <div className="mt-1.5 truncate text-sm font-semibold text-foreground">
                    {PERMISSION_MODE_LABELS[permissionMode]}
                  </div>
                  <p className="mt-1 truncate text-[11px] text-muted-foreground">
                    {NETWORK_ACCESS_LABELS[networkAccess]}
                  </p>
                </div>

                <div
                  data-testid="sentinel-mcp-status"
                  className="rounded-2xl border border-border bg-muted/30 p-3.5"
                >
                  <div className="text-[11px] font-medium text-muted-foreground">
                    已连接 MCP 协议节点数
                  </div>
                  <div className="mt-1.5 text-sm font-semibold text-foreground">
                    {trustedMcpCount} 个协议节点
                  </div>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    OSTA HMAF 协议直连轨优先调度
                  </p>
                </div>
              </div>

              {/* 代理凭证保险箱（Surrogate Credentials） */}
              <div className="rounded-2xl border border-border bg-muted/20 p-4">
                <div className="flex items-start gap-2.5">
                  <KeyRoundIcon
                    className="mt-0.5 size-4 shrink-0 text-core"
                    aria-hidden
                  />
                  <div>
                    <h3 className="text-xs font-semibold text-foreground">
                      代理凭证保险箱（Surrogate Credentials）
                    </h3>
                    <p className="mt-1 text-[11px] leading-4 text-muted-foreground">
                      大模型只看到符号句柄（如{" "}
                      <code className="rounded bg-foreground/8 px-1 py-0.5 font-mono">
                        cred://nas_media
                      </code>
                      ），绝不接触明文密码或私钥；真实凭据仅由受控执行器在指定授权域内注入。
                    </p>
                  </div>
                </div>

                <form
                  onSubmit={handleRegisterSurrogate}
                  className="mt-4 grid gap-2.5 sm:grid-cols-3"
                >
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                      代号
                    </label>
                    <input
                      type="text"
                      value={credSlug}
                      onChange={(event) => setCredSlug(event.target.value)}
                      placeholder="如 nas_media"
                      aria-label="代号"
                      className="h-9 w-full rounded-xl border border-border bg-card px-3 font-mono text-xs outline-none transition focus:border-core/40 focus:ring-2 focus:ring-core/25"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                      用途说明
                    </label>
                    <input
                      type="text"
                      value={credLabel}
                      onChange={(event) => setCredLabel(event.target.value)}
                      placeholder="如 家庭影音库只读挂载"
                      aria-label="用途说明"
                      className="h-9 w-full rounded-xl border border-border bg-card px-3 text-xs outline-none transition focus:border-core/40 focus:ring-2 focus:ring-core/25"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                      授权域
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={credDomain}
                        onChange={(event) => setCredDomain(event.target.value)}
                        placeholder="如 192.168.1.10"
                        aria-label="授权域"
                        className="h-9 min-w-0 flex-1 rounded-xl border border-border bg-card px-3 font-mono text-xs outline-none transition focus:border-core/40 focus:ring-2 focus:ring-core/25"
                      />
                      <button
                        type="submit"
                        data-testid="register-surrogate-handle"
                        className="inline-flex h-9 shrink-0 items-center gap-1 rounded-xl bg-primary px-3 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90"
                      >
                        <PlusIcon className="size-3.5" aria-hidden />
                        登记
                      </button>
                    </div>
                  </div>
                </form>

                {credError && (
                  <p
                    role="alert"
                    className="mt-2.5 rounded-xl bg-breach/10 px-3 py-2 text-xs text-breach"
                  >
                    {credError}
                  </p>
                )}

                <div className="mt-4 space-y-2">
                  {surrogateHandles.length === 0 ? (
                    <p className="rounded-xl border border-dashed border-border px-3 py-4 text-center text-xs text-muted-foreground">
                      暂未登记符号凭证句柄。登记后可一键将{" "}
                      <code className="font-mono">@cred://...</code>{" "}
                      插入桌面意图框。
                    </p>
                  ) : (
                    surrogateHandles.map((entry) => (
                      <div
                        key={entry.id}
                        data-testid="surrogate-handle-row"
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-3.5 py-2.5 text-xs"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <code className="rounded-md bg-core/12 px-2 py-0.5 font-mono text-[11px] font-semibold text-core">
                              {entry.handle}
                            </code>
                            <span className="font-medium text-foreground">
                              {entry.label}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            授权域：{entry.domainScope}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              onInsertCredentialHandle?.(`@${entry.handle}`);
                            }}
                            className="rounded-lg bg-core/15 px-2.5 py-1 text-[11px] font-semibold text-core transition-colors hover:bg-core/25"
                          >
                            插入意图框
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              removeSurrogateHandle(entry.id);
                              toast.info(`已移除符号凭证 ${entry.handle}`);
                            }}
                            className="rounded-lg border border-border px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                          >
                            移除
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
