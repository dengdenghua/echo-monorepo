import { useEffect, useId, useMemo, useRef, useState } from "react";
import { SystemSettingsFrame } from "./system-settings-frame";
import { useInSystemAppWindow } from "./system-app-window";
import {
  ADMIN_ONLY_SECTIONS,
  AGENT_SUBTAB_KEYWORDS,
  SECTION_SEARCH_KEYWORDS,
  matchesSearch,
  normalizeInitialAgentTab,
  normalizeInitialTopSection,
  type AccountSecuritySection,
} from "./account-security-constants";
import {
  AccountSecurityMobileNav,
  AccountSecuritySidebar,
} from "./account-security-sidebar";
import { AccountSecurityCredentialsSection } from "./account-security-credentials-section";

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
import { SecurityGuardrailsPanel } from "@/appliance/security-guardrails-panel";
import {
  SYSTEM_DEVICE_SETTINGS_ITEMS,
  SystemDeviceSettings,
  type SystemDeviceSettingsProps,
  type SystemDeviceSettingsSection,
} from "@/appliance/system-device-settings";
import {
  OS_AGENT_SETTINGS_ITEMS,
  SystemAgentSettingsContent,
  preloadOsAgentSettingsSection,
  type OsAgentSettingsSection,
} from "@/components/workspace/settings/system-agent-settings-content";

export type { AccountSecuritySection };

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
  onOpenProxiedWindow,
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
  onOpenProxiedWindow?: (url: string, title?: string) => void;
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

  const [section, setSection] = useState<AccountSecuritySection>(() =>
    normalizeInitialTopSection(
      initialSection,
      initialAgentSection,
      isDeviceOperator,
    ),
  );
  const [appearanceTab, setAppearanceTab] = useState<"wallpaper" | "interface">(
    () => (initialSection === "wallpaper" ? "wallpaper" : "wallpaper"),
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
    if (initialSection === "wallpaper") {
      setAppearanceTab("wallpaper");
    }
    setAgentSection(normalizeInitialAgentTab(initialAgentSection));
  }, [initialAgentSection, initialSection, isDeviceOperator, open]);

  useEffect(() => {
    if (open && mainScrollRef.current) {
      mainScrollRef.current.scrollTop = 0;
    }
  }, [open, section, agentSection]);

  useEffect(() => {
    if (open) {
      preloadOsAgentSettingsSection("models");
    }
  }, [open]);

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

  const resolvedDisplayName =
    userDisplayName?.trim() || (isDeviceOperator ? "admin" : "家庭成员");
  const resolvedRoleLabel =
    userRoleLabel?.trim() || (isDeviceOperator ? "设备管理员" : "家庭成员");

  return (
    <SystemSettingsFrame
      onClose={onClose}
      blocked={busy || totpBusy || revokeOpen}
      nestedApprovalOpen={revokeOpen}
    >
      <AccountSecurityMobileNav
        inWindow={inWindow}
        isDeviceOperator={isDeviceOperator}
        section={section}
        busy={busy}
        totpBusy={totpBusy}
        onSelectSection={setSection}
        onClose={onClose}
      />

      <AccountSecuritySidebar
        inWindow={inWindow}
        busy={busy}
        onClose={onClose}
        resolvedDisplayName={resolvedDisplayName}
        resolvedRoleLabel={resolvedRoleLabel}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        section={section}
        onSelectSection={setSection}
        agentSection={agentSection}
        onSelectAgentSection={setAgentSection}
        isSectionVisible={isSectionVisible}
        isNativeLinuxShell={isNativeLinuxShell}
        matchedAgentSubTabs={matchedAgentSubTabs}
        normalizedQuery={normalizedQuery}
      />

      <main
        ref={mainScrollRef}
        className="min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-5 md:px-8 md:py-7"
      >
        {section !== "appearance" &&
        section !== "wallpaper" &&
        SYSTEM_DEVICE_SETTINGS_ITEMS.some((item) => item.id === section) ? (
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
        ) : section === "appearance" || section === "wallpaper" ? (
          <>
            <header className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h1 className="text-[24px] font-semibold tracking-tight">
                  外观与壁纸
                </h1>
                <p className="mt-1 text-[13px] text-muted-foreground">
                  统一管理桌面壁纸、主题外观、流光玻璃、界面语言与桌面伙伴
                </p>
              </div>
              <div
                role="tablist"
                aria-label="外观与壁纸分类"
                className="inline-flex rounded-lg border border-border bg-background/80 p-1"
              >
                {(
                  [
                    { id: "wallpaper", label: "壁纸与主题" },
                    { id: "interface", label: "语言与界面" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={appearanceTab === tab.id}
                    onClick={() => setAppearanceTab(tab.id)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                      appearanceTab === tab.id
                        ? "bg-primary text-primary-foreground shadow-sm"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </header>
            {appearanceTab === "wallpaper" ? (
              <div className="mt-6">
                <SystemDeviceSettings
                  {...systemDeviceSettings}
                  section="wallpaper"
                />
              </div>
            ) : (
              <section className="mt-5 rounded-2xl border border-border bg-card p-5 shadow-sm">
                <SystemAgentSettingsContent
                  section="appearance"
                  onSelectSection={setAgentSection}
                  onNavigate={onNavigateWorkspace}
                />
              </section>
            )}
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
        ) : section === "guardrails" ? (
          <SecurityGuardrailsPanel
            isDeviceOperator={isDeviceOperator}
            onOpenProxiedWindow={onOpenProxiedWindow}
          />
        ) : (
          <AccountSecurityCredentialsSection
            currentPasswordId={currentPasswordId}
            newPasswordId={newPasswordId}
            confirmationId={confirmationId}
            currentPassword={currentPassword}
            onCurrentPasswordChange={setCurrentPassword}
            newPassword={newPassword}
            onNewPasswordChange={setNewPassword}
            confirmation={confirmation}
            onConfirmationChange={setConfirmation}
            busy={busy}
            error={error}
            onRotatePassword={rotate}
            totpStatus={totpStatus}
            totpEnrollment={totpEnrollment}
            totpPassword={totpPassword}
            onTotpPasswordChange={setTotpPassword}
            totpFactor={totpFactor}
            onTotpFactorChange={setTotpFactor}
            totpBusy={totpBusy}
            totpError={totpError}
            onBeginTotp={beginTotp}
            onConfirmTotp={confirmTotp}
            onDisableTotp={disableTotp}
            onOpenRevoke={() => setRevokeOpen(true)}
          />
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
