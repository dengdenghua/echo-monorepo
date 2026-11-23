import { useEffect, useId, useMemo, useRef, useState } from "react";
import { SystemSettingsFrame } from "./system-settings-frame";
import {
  SystemAppLightsSpacer,
  useInSystemAppWindow,
  SystemAppTrafficLights,
} from "./system-app-window";
import {
  BotIcon,
  ChevronRightIcon,
  CpuIcon,
  FoldersIcon,
  FileClockIcon,
  HardDriveIcon,
  KeyRoundIcon,
  Loader2Icon,
  LockKeyholeIcon,
  LogOutIcon,
  SearchIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  UserRoundIcon,
  XIcon,
} from "lucide-react";

import {
  beginAdministratorTotpEnrollment,
  confirmAdministratorTotpEnrollment,
  disableAdministratorTotp,
  fetchAdministratorTotpStatus,
  revokeAllSessions,
  rotateAdminPassword,
  type AdministratorTotpEnrollment,
  type AdministratorTotpStatus,
} from "@/appliance/account-security";
import { AuditEvidencePanel } from "@/appliance/audit-evidence-panel";
import { requestHighRiskApproval } from "@/appliance/approval";
import { OWNER_PASSWORD_MIN_CHARACTERS } from "@/appliance/owner-setup";
import { HighRiskApprovalDialog } from "@/appliance/high-risk-approval-dialog";
import { OmvStorageHealth } from "@/appliance/omv-storage-health";
import { OmvSharingPanel } from "@/appliance/omv-sharing-panel";
import {
  SYSTEM_DEVICE_SETTINGS_ITEMS,
  SystemDeviceSettings,
  type SystemDeviceSettingsProps,
  type SystemDeviceSettingsSection,
} from "@/appliance/system-device-settings";
import {
  OS_AGENT_SETTINGS_ITEMS,
  SystemAgentSettingsContent,
  type OsAgentSettingsSection,
} from "@/components/workspace/settings/system-agent-settings-content";

export type AccountSecuritySection =
  | "account"
  | "appearance"
  | "agent"
  | "models"
  | "storage"
  | "sharing"
  | "audit"
  | SystemDeviceSettingsSection;

const LINUX_HARDWARE_SECTIONS = new Set<SystemDeviceSettingsSection>([
  "connectivity",
  "displaySound",
  "energy",
]);

const ADMIN_ONLY_SECTIONS = new Set<AccountSecuritySection>([
  "account",
  "connectivity",
  "displaySound",
  "energy",
  "notificationsLock",
  "general",
  "storage",
  "sharing",
  "audit",
]);

const SECTION_SEARCH_KEYWORDS: Record<AccountSecuritySection, string[]> = {
  account: ["账户", "安全", "密码", "totp", "动态验证码", "退出", "account", "security", "password"],
  appearance: ["外观", "主题", "深色", "浅色", "语言", "圆角", "密度", "小怪兽", "伴侣", "appearance", "theme", "language", "companion"],
  connectivity: ["连接", "wifi", "wi-fi", "蓝牙", "bluetooth", "网络"],
  displaySound: ["显示", "亮度", "声音", "音量", "display", "brightness", "audio", "volume"],
  energy: ["电池", "能耗", "电源", "battery", "power", "energy"],
  wallpaper: ["壁纸", "桌面", "流光玻璃", "liquid glass", "小怪兽", "伴侣", "默认启动", "工作模式", "娱乐模式", "companion", "wallpaper"],
  notificationsLock: ["通知", "锁屏", "告警", "notifications", "lock"],
  general: ["通用", "更新", "服务", "诊断", "引导", "版本", "update", "diagnostics", "general"],
  models: ["模型", "用量", "codex", "api", "provider", "models", "usage"],
  agent: ["ai", "agent", "工具", "技能", "mcp", "记忆", "编码", "工作树", "自动化", "沙箱", "对话", "个人空间", "可观测", "关于"],
  storage: ["存储", "磁盘", "smart", "健康", "storage", "disk"],
  sharing: ["共享", "用户", "smb", "nfs", "sharing", "users"],
  audit: ["审计", "证据", "日志", "audit", "evidence"],
};

const AGENT_SUBTAB_KEYWORDS: Partial<Record<OsAgentSettingsSection, string[]>> = {
  tools: ["工具", "技能", "mcp", "plugins", "skills", "integrations"],
  coding: ["编码", "代码", "工作树", "git", "worktree", "coding"],
  memory: ["记忆", "规则", "知识", "memory", "facts"],
  browserAutomation: ["浏览器", "自动化", "扩展", "browser", "extension"],
  desktopAutomation: ["桌面", "屏幕", "辅助功能", "desktop", "computer"],
  automationSecurity: ["执行", "安全", "沙箱", "审批", "sandbox", "security", "approval"],
  conversation: ["对话", "字号", "细节", "conversation", "chat"],
  notification: ["通知", "提醒", "notification", "alert"],
  subscription: ["账户", "订阅", "用量", "billing", "plan", "subscription"],
  privacy: ["个人空间", "隐私", "会话", "privacy", "session"],
  observability: ["可观测", "诊断", "追踪", "observability", "traces"],
  about: ["关于", "版本", "许可", "about", "version"],
};

function matchesSearch(terms: string[], query: string): boolean {
  if (!query) return true;
  return terms.join(" ").toLowerCase().includes(query);
}

export function AccountSecurityPanel({
  open,
  onClose,
  onSessionEnded,
  initialSection = "account",
  initialAgentSection = "models",
  systemDeviceSettings,
  onBusyChange,
  isDeviceOperator = true,
  userDisplayName,
  userRoleLabel,
  onNavigateWorkspace,
}: {
  open: boolean;
  onClose: () => void;
  onSessionEnded: (message: string) => void;
  initialSection?: AccountSecuritySection;
  initialAgentSection?: OsAgentSettingsSection;
  systemDeviceSettings?: Omit<SystemDeviceSettingsProps, "section">;
  onBusyChange?: (busy: boolean) => void;
  isDeviceOperator?: boolean;
  userDisplayName?: string;
  userRoleLabel?: string;
  onNavigateWorkspace?: (path: string) => void;
}) {
  const currentPasswordId = useId();
  const inWindow = useInSystemAppWindow();
  const newPasswordId = useId();
  const confirmationId = useId();
  const mainScrollRef = useRef<HTMLElement>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [totpStatus, setTotpStatus] = useState<AdministratorTotpStatus | null>(
    null,
  );
  const [totpEnrollment, setTotpEnrollment] =
    useState<AdministratorTotpEnrollment | null>(null);
  const [totpPassword, setTotpPassword] = useState("");
  const [totpFactor, setTotpFactor] = useState("");
  const [totpBusy, setTotpBusy] = useState(false);
  const [totpError, setTotpError] = useState<string | null>(null);

  const normalizeInitialTopSection = (
    requested: AccountSecuritySection,
    requestedAgent: OsAgentSettingsSection,
    operator: boolean,
  ): AccountSecuritySection => {
    let resolved =
      requested === "agent" && requestedAgent === "models"
        ? "models"
        : requested === "agent" && requestedAgent === "appearance"
          ? "appearance"
          : requested;
    if (!operator && ADMIN_ONLY_SECTIONS.has(resolved)) {
      resolved = "appearance";
    }
    return resolved;
  };

  const normalizeInitialAgentTab = (
    requested: OsAgentSettingsSection,
  ): OsAgentSettingsSection =>
    requested === "models" || requested === "appearance" ? "tools" : requested;

  const [section, setSection] = useState<AccountSecuritySection>(() =>
    normalizeInitialTopSection(initialSection, initialAgentSection, isDeviceOperator),
  );
  const [agentSection, setAgentSection] = useState<OsAgentSettingsSection>(() =>
    normalizeInitialAgentTab(initialAgentSection),
  );

  useEffect(() => {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmation("");
    setError(null);
    setTotpEnrollment(null);
    setTotpPassword("");
    setTotpFactor("");
    setTotpError(null);
    setSearchQuery("");
    setSection(
      normalizeInitialTopSection(
        initialSection,
        initialAgentSection,
        isDeviceOperator,
      ),
    );
    setAgentSection(normalizeInitialAgentTab(initialAgentSection));
  }, [initialAgentSection, initialSection, isDeviceOperator, open]);

  useEffect(() => {
    if (open && mainScrollRef.current) {
      mainScrollRef.current.scrollTop = 0;
    }
  }, [open, section, agentSection]);

  useEffect(() => {
    if (!open || !isDeviceOperator) {
      setTotpStatus(null);
      return;
    }
    let active = true;
    void fetchAdministratorTotpStatus()
      .then((status) => {
        if (active) setTotpStatus(status);
      })
      .catch((reason) => {
        if (active) {
          setTotpStatus(null);
          setTotpError(
            reason instanceof Error ? reason.message : "无法读取动态验证码状态",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [isDeviceOperator, open]);

  useEffect(() => {
    onBusyChange?.(busy || totpBusy || revokeOpen);
    return () => onBusyChange?.(false);
  }, [busy, totpBusy, revokeOpen, onBusyChange]);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const isNativeLinuxShell = systemDeviceSettings?.controls?.nativeShell === true;

  const availableAgentSubTabs = useMemo(
    () =>
      OS_AGENT_SETTINGS_ITEMS.filter(
        (item) => item.id !== "models" && item.id !== "appearance",
      ),
    [],
  );

  const matchedAgentSubTabs = useMemo(() => {
    if (!normalizedQuery) return [];
    return availableAgentSubTabs.filter((item) =>
      matchesSearch(
        [item.id, item.label, ...(AGENT_SUBTAB_KEYWORDS[item.id] ?? [])],
        normalizedQuery,
      ),
    );
  }, [availableAgentSubTabs, normalizedQuery]);

  const isSectionVisible = (id: AccountSecuritySection): boolean => {
    if (!isDeviceOperator && ADMIN_ONLY_SECTIONS.has(id)) return false;
    if (!normalizedQuery) return true;
    if (id === "agent" && matchedAgentSubTabs.length > 0) return true;
    const baseLabel =
      SYSTEM_DEVICE_SETTINGS_ITEMS.find((item) => item.id === id)?.label ?? id;
    return matchesSearch(
      [id, baseLabel, ...(SECTION_SEARCH_KEYWORDS[id] ?? [])],
      normalizedQuery,
    );
  };

  if (!open) return null;

  const rotate = async () => {
    setError(null);
    if ([...newPassword].length < OWNER_PASSWORD_MIN_CHARACTERS) {
      setError(`新密码至少需要 ${OWNER_PASSWORD_MIN_CHARACTERS} 个字符`);
      return;
    }
    if (new TextEncoder().encode(newPassword).length > 72) {
      setError("新密码最多为 72 个 UTF-8 字节");
      return;
    }
    if (newPassword !== confirmation) {
      setError("两次输入的新密码不一致");
      return;
    }
    if (currentPassword === newPassword) {
      setError("新密码不能与当前密码相同");
      return;
    }
    setBusy(true);
    try {
      const approval = await requestHighRiskApproval(
        "credentials.rotate",
        "admin",
        currentPassword,
      );
      await rotateAdminPassword(newPassword, approval.approvalToken);
      onSessionEnded("管理员密码已更新，请使用新密码重新登录");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "无法更新管理员密码");
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (password: string) => {
    const approval = await requestHighRiskApproval(
      "sessions.revoke",
      "all",
      password,
    );
    await revokeAllSessions(approval.approvalToken);
    setRevokeOpen(false);
    onSessionEnded("所有设备会话都已退出，请重新登录");
  };

  const beginTotp = async () => {
    if (!totpPassword || totpBusy) return;
    setTotpBusy(true);
    setTotpError(null);
    try {
      const approval = await requestHighRiskApproval(
        "credentials.totp.enroll",
        "admin",
        totpPassword,
      );
      setTotpEnrollment(
        await beginAdministratorTotpEnrollment(approval.approvalToken),
      );
      setTotpFactor("");
    } catch (reason) {
      setTotpError(
        reason instanceof Error ? reason.message : "无法开始设置动态验证码",
      );
    } finally {
      setTotpBusy(false);
    }
  };

  const confirmTotp = async () => {
    if (!totpEnrollment || !totpFactor.trim() || totpBusy) return;
    setTotpBusy(true);
    setTotpError(null);
    try {
      await confirmAdministratorTotpEnrollment(
        totpEnrollment.enrollmentId,
        totpFactor.trim(),
      );
      onSessionEnded("动态验证码已启用，请使用密码和验证码重新登录");
    } catch (reason) {
      setTotpError(
        reason instanceof Error ? reason.message : "无法启用动态验证码",
      );
    } finally {
      setTotpBusy(false);
    }
  };

  const disableTotp = async () => {
    if (!totpPassword || !totpFactor.trim() || totpBusy) return;
    setTotpBusy(true);
    setTotpError(null);
    try {
      const approval = await requestHighRiskApproval(
        "credentials.totp.disable",
        "admin",
        totpPassword,
      );
      await disableAdministratorTotp(totpFactor.trim(), approval.approvalToken);
      onSessionEnded("动态验证码已关闭，请重新登录");
    } catch (reason) {
      setTotpError(
        reason instanceof Error ? reason.message : "无法关闭动态验证码",
      );
    } finally {
      setTotpBusy(false);
    }
  };

  const navButtonClass = (active: boolean) =>
    `mt-1 flex h-9 w-full items-center gap-2 rounded-lg px-3 text-left text-[13px] font-medium ${
      active
        ? "bg-primary text-primary-foreground shadow-sm"
        : "text-foreground hover:bg-card/70"
    }`;

  const deviceItemsPrimary = SYSTEM_DEVICE_SETTINGS_ITEMS.filter(
    (item) => !LINUX_HARDWARE_SECTIONS.has(item.id) && isSectionVisible(item.id),
  );
  const deviceItemsHardware = SYSTEM_DEVICE_SETTINGS_ITEMS.filter(
    (item) => LINUX_HARDWARE_SECTIONS.has(item.id) && isSectionVisible(item.id),
  );
  const resolvedDisplayName =
    userDisplayName?.trim() || (isDeviceOperator ? "admin" : "家庭成员");
  const resolvedRoleLabel =
    userRoleLabel?.trim() || (isDeviceOperator ? "设备管理员" : "家庭成员");
  const visibleAdminCoreSections =
    isSectionVisible("account") ||
    isSectionVisible("appearance") ||
    deviceItemsPrimary.length > 0 ||
    deviceItemsHardware.length > 0 ||
    isSectionVisible("models") ||
    isSectionVisible("agent") ||
    isSectionVisible("storage") ||
    isSectionVisible("sharing") ||
    isSectionVisible("audit") ||
    matchedAgentSubTabs.length > 0;

  return (
    <SystemSettingsFrame
      onClose={onClose}
      blocked={busy || totpBusy || revokeOpen}
      nestedApprovalOpen={revokeOpen}
    >
      <div className="flex shrink-0 items-center gap-3 border-b border-border bg-card/80 p-3 md:hidden">
        {inWindow && <SystemAppLightsSpacer />}
        <label htmlFor="system-settings-category" className="sr-only">
          设置分类
        </label>
        <select
          id="system-settings-category"
          value={section}
          onChange={(event) =>
            setSection(event.target.value as AccountSecuritySection)
          }
          className="h-11 min-w-0 flex-1 rounded-lg border border-border bg-card px-3 text-sm focus-visible:outline-2 focus-visible:outline-core/30"
        >
          {isDeviceOperator ? <option value="account">账户与安全</option> : null}
          <option value="appearance">外观与语言</option>
          {SYSTEM_DEVICE_SETTINGS_ITEMS.filter(
            (item) => isDeviceOperator || !ADMIN_ONLY_SECTIONS.has(item.id),
          ).map((item) => (
            <option key={item.id} value={item.id}>
              {item.label}
            </option>
          ))}
          <option value="models">模型与用量</option>
          <option value="agent">AI 与 Agent</option>
          {isDeviceOperator ? (
            <>
              <option value="storage">存储健康</option>
              <option value="sharing">共享与用户</option>
              <option value="audit">审计与证据</option>
            </>
          ) : null}
        </select>
        {!inWindow && (
          <button
            type="button"
            disabled={busy || totpBusy}
            onClick={onClose}
            className="h-11 rounded-lg px-3 text-sm focus-visible:outline-2 focus-visible:outline-core/30"
          >
            关闭设置
          </button>
        )}
      </div>
      <aside className="hidden w-52 shrink-0 overflow-y-auto border-r border-border bg-card/55 px-3 py-4 backdrop-blur-2xl md:block">
        <div className="mb-4 flex items-center gap-2 px-1">
          {inWindow ? (
            <SystemAppLightsSpacer />
          ) : (
            <SystemAppTrafficLights
              closeLabel="关闭"
              onClose={onClose}
              disabled={busy}
            />
          )}
        </div>
        <div className="mb-3 flex items-center gap-3 rounded-xl bg-card/72 p-2.5 shadow-sm ring-1 ring-border">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
            <UserRoundIcon className="size-4.5" />
          </span>
          <span className="min-w-0">
            <strong className="block truncate text-sm">
              {resolvedDisplayName}
            </strong>
            <small className="block truncate text-[12px] text-muted-foreground">
              {resolvedRoleLabel}
            </small>
          </span>
        </div>
        <div className="relative mb-3">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            name="echo-os-settings-search"
            autoComplete="off"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="搜索设置…"
            aria-label="搜索设置"
            className="h-8 w-full rounded-lg border border-border bg-background/80 pr-7 pl-8 text-xs text-foreground outline-none transition placeholder:text-muted-foreground focus:border-core/40 focus:ring-2 focus:ring-core/20 [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              aria-label="清除搜索"
              className="absolute top-1/2 right-1.5 grid size-5 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:text-foreground"
            >
              <XIcon className="size-3" />
            </button>
          ) : null}
        </div>
        {isSectionVisible("account") ? (
          <button
            type="button"
            onClick={() => setSection("account")}
            className={`flex h-9 w-full items-center gap-2 rounded-lg px-3 text-left text-[13px] font-medium ${
              section === "account"
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-foreground hover:bg-card/70"
            }`}
          >
            <ShieldCheckIcon className="size-4" />
            账户与安全
          </button>
        ) : null}
        {isSectionVisible("appearance") ? (
          <button
            type="button"
            onClick={() => setSection("appearance")}
            className={navButtonClass(section === "appearance")}
          >
            <SlidersHorizontalIcon className="size-4" />
            外观与语言
          </button>
        ) : null}
        {(deviceItemsPrimary.length > 0 || deviceItemsHardware.length > 0) && (
          <div className="my-2 border-t border-border" />
        )}
        {deviceItemsPrimary.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={navButtonClass(section === item.id)}
            >
              <Icon className="size-4" />
              {item.label}
            </button>
          );
        })}
        {deviceItemsHardware.length > 0 ? (
          isNativeLinuxShell ? (
            deviceItemsHardware.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={navButtonClass(section === item.id)}
                >
                  <Icon className="size-4" />
                  {item.label}
                </button>
              );
            })
          ) : (
            <details
              open={
                Boolean(normalizedQuery) ||
                LINUX_HARDWARE_SECTIONS.has(
                  section as SystemDeviceSettingsSection,
                )
              }
              className="group mt-1.5 rounded-lg bg-background/40 p-1"
            >
              <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-md px-2 py-1.5 text-[11px] font-medium text-muted-foreground hover:text-foreground">
                <ChevronRightIcon className="size-3.5 transition-transform group-open:rotate-90" />
                <span>Linux 原生硬件（当前不可用）</span>
              </summary>
              <div className="pb-1">
                {deviceItemsHardware.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSection(item.id)}
                      className={navButtonClass(section === item.id)}
                    >
                      <Icon className="size-4" />
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </details>
          )
        ) : null}
        {(isSectionVisible("models") ||
          isSectionVisible("agent") ||
          isSectionVisible("storage") ||
          isSectionVisible("sharing") ||
          isSectionVisible("audit")) && (
          <div className="my-2 border-t border-border" />
        )}
        {isSectionVisible("models") ? (
          <button
            type="button"
            onClick={() => setSection("models")}
            className={navButtonClass(section === "models")}
          >
            <CpuIcon className="size-4" />
            模型与用量
          </button>
        ) : null}
        {isSectionVisible("agent") ? (
          <button
            type="button"
            onClick={() => setSection("agent")}
            className={navButtonClass(section === "agent")}
          >
            <BotIcon className="size-4" />
            AI 与 Agent
          </button>
        ) : null}
        {matchedAgentSubTabs.length > 0 ? (
          <div className="mt-1 space-y-0.5 pl-2">
            {matchedAgentSubTabs.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setSection("agent");
                  setAgentSection(item.id);
                }}
                className={`flex h-8 w-full items-center rounded-md px-2.5 text-left text-xs transition ${
                  section === "agent" && agentSection === item.id
                    ? "bg-primary/15 font-medium text-foreground"
                    : "text-muted-foreground hover:bg-card/70 hover:text-foreground"
                }`}
              >
                AI · {item.label}
              </button>
            ))}
          </div>
        ) : null}
        {isSectionVisible("storage") ? (
          <button
            type="button"
            onClick={() => setSection("storage")}
            className={navButtonClass(section === "storage")}
          >
            <HardDriveIcon className="size-4" />
            存储健康
          </button>
        ) : null}
        {isSectionVisible("sharing") ? (
          <button
            type="button"
            onClick={() => setSection("sharing")}
            className={navButtonClass(section === "sharing")}
          >
            <FoldersIcon className="size-4" />
            共享与用户
          </button>
        ) : null}
        {isSectionVisible("audit") ? (
          <button
            type="button"
            onClick={() => setSection("audit")}
            className={navButtonClass(section === "audit")}
          >
            <FileClockIcon className="size-4" />
            审计与证据
          </button>
        ) : null}
        {normalizedQuery && !visibleAdminCoreSections ? (
          <p className="px-2 py-6 text-center text-xs text-muted-foreground">
            未找到匹配的设置项
          </p>
        ) : null}
      </aside>

      <main
        ref={mainScrollRef}
        className="min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-5 md:px-8 md:py-7"
      >
        {SYSTEM_DEVICE_SETTINGS_ITEMS.some((item) => item.id === section) ? (
          <>
            <header>
              <h1 className="text-[24px] font-semibold tracking-tight">
                {
                  SYSTEM_DEVICE_SETTINGS_ITEMS.find(
                    (item) => item.id === section,
                  )?.label
                }
              </h1>
              <p className="mt-1 text-[13px] text-muted-foreground">
                管理 ECHO OS 原生设备与桌面能力
              </p>
            </header>
            <div className="mt-6">
              <SystemDeviceSettings
                {...systemDeviceSettings}
                section={section as SystemDeviceSettingsSection}
              />
            </div>
          </>
        ) : section === "appearance" ? (
          <>
            <header>
              <h1 className="text-[24px] font-semibold tracking-tight">
                外观与语言
              </h1>
              <p className="mt-1 text-[13px] text-muted-foreground">
                自定义深浅外观、文字语言、圆角密度与桌面小怪兽
              </p>
            </header>
            <section className="mt-5 rounded-2xl border border-border bg-card p-5 shadow-sm">
              <SystemAgentSettingsContent
                section="appearance"
                onSelectSection={setAgentSection}
                onNavigate={onNavigateWorkspace}
              />
            </section>
          </>
        ) : section === "models" ? (
          <>
            <header>
              <h1 className="text-[24px] font-semibold tracking-tight">
                模型与用量
              </h1>
              <p className="mt-1 text-[13px] text-muted-foreground">
                管理系统模型连接、默认模型与账户用量
              </p>
            </header>
            <section className="mt-5 rounded-2xl border border-border bg-card p-5">
              <SystemAgentSettingsContent
                section="models"
                onSelectSection={setAgentSection}
                onNavigate={onNavigateWorkspace}
              />
            </section>
          </>
        ) : section === "agent" ? (
          <>
            <header>
              <h1 className="text-[24px] font-semibold tracking-tight">
                AI 与 Agent
              </h1>
              <p className="mt-1 text-[13px] text-muted-foreground">
                统一管理 Echo 的工具、编码、记忆、自动化与关于信息
              </p>
            </header>
            <nav
              aria-label="AI 与 Agent 设置分类"
              className="mt-5 flex flex-wrap gap-1.5 border-b border-border pb-3"
            >
              {availableAgentSubTabs.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-current={agentSection === item.id ? "page" : undefined}
                  onClick={() => setAgentSection(item.id)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                    agentSection === item.id
                      ? "bg-primary text-primary-foreground shadow-sm"
                      : "bg-card/70 text-muted-foreground hover:bg-card hover:text-foreground"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </nav>
            <section className="mt-5 min-w-0 rounded-2xl border border-border bg-card p-5 shadow-sm">
              <SystemAgentSettingsContent
                section={agentSection}
                onSelectSection={setAgentSection}
                onNavigate={onNavigateWorkspace}
              />
            </section>
          </>
        ) : section === "storage" ? (
          <OmvStorageHealth />
        ) : section === "sharing" ? (
          <OmvSharingPanel />
        ) : section === "audit" ? (
          <AuditEvidencePanel />
        ) : (
          <>
            <header>
              <h1 className="text-[24px] font-semibold tracking-tight">
                账户与安全
              </h1>
              <p className="mt-1 text-[13px] text-muted-foreground">
                管理 ECHO OS 设备密码和已登录会话
              </p>
            </header>

            <section className="mt-6 overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
              <div className="flex gap-4 border-b border-border p-5">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-core/10 text-core">
                  <KeyRoundIcon className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="text-[15px] font-semibold">更改管理员密码</h2>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">
                    更新后会退出全部设备，旧密码、旧会话和未使用的操作授权立即失效。
                  </p>
                </div>
              </div>
              <form
                className="space-y-3 p-5"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (!busy) void rotate();
                }}
              >
                <label className="grid grid-cols-1 sm:grid-cols-[118px_minmax(0,1fr)] items-center gap-3 text-[13px] text-muted-foreground">
                  <span>当前密码</span>
                  <input
                    id={currentPasswordId}
                    type="password"
                    autoComplete="current-password"
                    value={currentPassword}
                    disabled={busy}
                    onChange={(event) =>
                      setCurrentPassword(event.currentTarget.value)
                    }
                    className="h-9 min-w-0 w-full rounded-lg border border-border bg-card px-3 text-foreground outline-none transition focus:border-core/30 focus:ring-2 focus:ring-core/30"
                  />
                </label>
                <label className="grid grid-cols-1 sm:grid-cols-[118px_minmax(0,1fr)] items-center gap-3 text-[13px] text-muted-foreground">
                  <span>新密码</span>
                  <input
                    id={newPasswordId}
                    type="password"
                    placeholder={`至少 ${OWNER_PASSWORD_MIN_CHARACTERS} 个字符`}
                    autoComplete="new-password"
                    value={newPassword}
                    disabled={busy}
                    onChange={(event) =>
                      setNewPassword(event.currentTarget.value)
                    }
                    className="h-9 min-w-0 w-full rounded-lg border border-border bg-card px-3 text-foreground outline-none transition focus:border-core/30 focus:ring-2 focus:ring-core/30"
                  />
                </label>
                <label className="grid grid-cols-1 sm:grid-cols-[118px_minmax(0,1fr)] items-center gap-3 text-[13px] text-muted-foreground">
                  <span>确认新密码</span>
                  <input
                    id={confirmationId}
                    type="password"
                    autoComplete="new-password"
                    value={confirmation}
                    disabled={busy}
                    onChange={(event) =>
                      setConfirmation(event.currentTarget.value)
                    }
                    className="h-9 min-w-0 w-full rounded-lg border border-border bg-card px-3 text-foreground outline-none transition focus:border-core/30 focus:ring-2 focus:ring-core/30"
                  />
                </label>
                {error && (
                  <p role="alert" className="text-xs text-breach sm:ml-[131px]">
                    {error}
                  </p>
                )}
                <div className="flex justify-end pt-1">
                  <button
                    type="submit"
                    disabled={
                      busy || !currentPassword || !newPassword || !confirmation
                    }
                    className="inline-flex h-9 min-w-28 items-center justify-center gap-1.5 rounded-lg bg-primary px-4 text-[13px] font-medium text-primary-foreground transition hover:bg-primary disabled:opacity-45"
                  >
                    {busy && <Loader2Icon className="size-3.5 animate-spin" />}
                    {busy ? "正在更新…" : "更新密码"}
                  </button>
                </div>
              </form>
            </section>

            <section className="mt-4 overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
              <div className="flex gap-4 border-b border-border p-5">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-core/10 text-core">
                  <ShieldCheckIcon className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="text-[15px] font-semibold">
                    管理员动态验证码
                  </h2>
                  <p className="mt-1 text-xs leading-5 text-muted-foreground">
                    {totpStatus?.enabled
                      ? `已启用；还可使用 ${totpStatus.recoveryCodesRemaining} 个一次性恢复码。`
                      : "使用兼容 TOTP 的验证器，为管理员密码增加第二道登录保护。"}
                  </p>
                </div>
              </div>

              <div className="space-y-3 p-5">
                {totpEnrollment ? (
                  <>
                    <p className="text-xs leading-5 text-muted-foreground">
                      在验证器中扫描/打开下方
                      URI，或手动输入密钥。先离线保存恢复码，再输入 6
                      位验证码完成启用。
                    </p>
                    <div className="rounded-xl bg-background p-3 font-mono text-[12px] text-foreground ring-1 ring-border">
                      <p className="break-all">密钥：{totpEnrollment.secret}</p>
                      <p className="mt-2 break-all text-muted-foreground">
                        {totpEnrollment.otpauthUri}
                      </p>
                    </div>
                    <div>
                      <strong className="text-xs text-foreground">
                        一次性恢复码（离开后不再显示）
                      </strong>
                      <div className="mt-2 grid grid-cols-2 gap-1 rounded-xl bg-warning/10 p-3 font-mono text-xs text-warning ring-1 ring-warning/30">
                        {totpEnrollment.recoveryCodes.map((code) => (
                          <span key={code}>{code}</span>
                        ))}
                      </div>
                    </div>
                    <label className="grid grid-cols-1 sm:grid-cols-[118px_minmax(0,1fr)] items-center gap-3 text-[13px] text-muted-foreground">
                      <span>6 位验证码</span>
                      <input
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        aria-label="6 位动态验证码"
                        maxLength={6}
                        value={totpFactor}
                        disabled={totpBusy}
                        onChange={(event) =>
                          setTotpFactor(event.currentTarget.value)
                        }
                        className="h-9 min-w-0 w-full rounded-lg border border-border bg-card px-3 font-mono text-foreground outline-none transition focus:border-core/30 focus:ring-2 focus:ring-core/30"
                      />
                    </label>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={totpBusy || !/^\d{6}$/.test(totpFactor)}
                        onClick={() => void confirmTotp()}
                        className="h-9 rounded-lg bg-primary px-4 text-[13px] font-medium text-primary-foreground transition hover:bg-primary/90 disabled:opacity-45"
                      >
                        启用并退出旧会话
                      </button>
                    </div>
                  </>
                ) : totpStatus?.enabled ? (
                  <>
                    <label className="grid grid-cols-1 sm:grid-cols-[118px_minmax(0,1fr)] items-center gap-3 text-[13px] text-muted-foreground">
                      <span>管理员密码</span>
                      <input
                        type="password"
                        autoComplete="current-password"
                        aria-label="关闭动态验证码的管理员密码"
                        value={totpPassword}
                        disabled={totpBusy}
                        onChange={(event) =>
                          setTotpPassword(event.currentTarget.value)
                        }
                        className="h-9 min-w-0 w-full rounded-lg border border-border bg-card px-3 text-foreground outline-none transition focus:border-core/30 focus:ring-2 focus:ring-core/30"
                      />
                    </label>
                    <label className="grid grid-cols-1 sm:grid-cols-[118px_minmax(0,1fr)] items-center gap-3 text-[13px] text-muted-foreground">
                      <span>验证码/恢复码</span>
                      <input
                        type="text"
                        autoComplete="one-time-code"
                        aria-label="关闭动态验证码的验证码或恢复码"
                        value={totpFactor}
                        disabled={totpBusy}
                        onChange={(event) =>
                          setTotpFactor(event.currentTarget.value)
                        }
                        className="h-9 min-w-0 w-full rounded-lg border border-border bg-card px-3 font-mono text-foreground outline-none transition focus:border-core/30 focus:ring-2 focus:ring-core/30"
                      />
                    </label>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={
                          totpBusy || !totpPassword || !totpFactor.trim()
                        }
                        onClick={() => void disableTotp()}
                        className="h-9 rounded-lg border border-breach/30 bg-breach/10 px-4 text-[13px] font-medium text-breach transition hover:bg-breach/10 disabled:opacity-45"
                      >
                        关闭动态验证码…
                      </button>
                    </div>
                  </>
                ) : totpStatus ? (
                  <>
                    <label className="grid grid-cols-1 sm:grid-cols-[118px_minmax(0,1fr)] items-center gap-3 text-[13px] text-muted-foreground">
                      <span>管理员密码</span>
                      <input
                        type="password"
                        autoComplete="current-password"
                        aria-label="启用动态验证码的管理员密码"
                        value={totpPassword}
                        disabled={totpBusy}
                        onChange={(event) =>
                          setTotpPassword(event.currentTarget.value)
                        }
                        className="h-9 min-w-0 w-full rounded-lg border border-border bg-card px-3 text-foreground outline-none transition focus:border-core/30 focus:ring-2 focus:ring-core/30"
                      />
                    </label>
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={totpBusy || !totpPassword}
                        onClick={() => void beginTotp()}
                        className="h-9 rounded-lg bg-primary px-4 text-[13px] font-medium text-primary-foreground transition hover:bg-primary disabled:opacity-45"
                      >
                        设置动态验证码…
                      </button>
                    </div>
                  </>
                ) : !totpError ? (
                  <p className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Loader2Icon className="size-3.5 animate-spin" />
                    正在读取安全状态…
                  </p>
                ) : null}
                {totpError && (
                  <p role="alert" className="text-xs text-breach">
                    {totpError}
                  </p>
                )}
              </div>
            </section>

            <section className="mt-4 flex items-center gap-4 rounded-2xl border border-border bg-card p-5 shadow-sm">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-breach/10 text-breach">
                <LogOutIcon className="size-5" />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="text-[15px] font-semibold">退出所有登录</h2>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  让浏览器、Agent 工作台和实时连接中的现有登录全部失效。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRevokeOpen(true)}
                className="h-9 shrink-0 rounded-lg border border-breach/30 bg-breach/10 px-3.5 text-[13px] font-medium text-breach transition hover:bg-breach/10"
              >
                全部退出…
              </button>
            </section>

            <p className="mt-4 flex items-center gap-1.5 text-[12px] text-muted-foreground">
              <LockKeyholeIcon className="size-3.5" />
              密码只发送到当前 ECHO OS 设备，不会保存在浏览器中。
            </p>
          </>
        )}
      </main>

      <HighRiskApprovalDialog
        open={revokeOpen}
        title="退出所有设备？"
        description="所有浏览器、Agent 工作台和实时连接都需要重新登录。"
        targetLabel="设备管理员：admin"
        confirmLabel="全部退出"
        destructive
        onCancel={() => setRevokeOpen(false)}
        onConfirm={revoke}
      />
    </SystemSettingsFrame>
  );
}
