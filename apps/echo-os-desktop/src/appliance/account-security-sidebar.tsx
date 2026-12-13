import {
  BotIcon,
  CpuIcon,
  FileClockIcon,
  FoldersIcon,
  HardDriveIcon,
  SearchIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  UserRoundIcon,
  XIcon,
} from "lucide-react";

import {
  ADMIN_ONLY_SECTIONS,
  LINUX_HARDWARE_SECTIONS,
  type AccountSecuritySection,
} from "./account-security-constants";
import {
  SystemAppLightsSpacer,
  SystemAppTrafficLights,
} from "./system-app-window";
import {
  SYSTEM_DEVICE_SETTINGS_ITEMS,
  type SystemDeviceSettingsSection,
} from "@/appliance/system-device-settings";
import type { OsAgentSettingsSection } from "@/components/workspace/settings/system-agent-settings-content";

type AgentSubTabItem = {
  id: OsAgentSettingsSection;
  label: string;
};

export function AccountSecurityMobileNav({
  inWindow,
  isDeviceOperator,
  section,
  busy,
  totpBusy,
  onSelectSection,
  onClose,
}: {
  inWindow: boolean;
  isDeviceOperator: boolean;
  section: AccountSecuritySection;
  busy: boolean;
  totpBusy: boolean;
  onSelectSection: (section: AccountSecuritySection) => void;
  onClose: () => void;
}) {
  return (
    <div className="flex shrink-0 items-center gap-3 border-b border-border bg-card/80 p-3 md:hidden">
      {inWindow && <SystemAppLightsSpacer />}
      <label htmlFor="system-settings-category" className="sr-only">
        设置分类
      </label>
      <select
        id="system-settings-category"
        value={section}
        onChange={(event) =>
          onSelectSection(event.target.value as AccountSecuritySection)
        }
        className="h-11 min-w-0 flex-1 rounded-lg border border-border bg-card px-3 text-sm focus-visible:outline-2 focus-visible:outline-core/30"
      >
        {isDeviceOperator ? <option value="account">账户与安全</option> : null}
        <option value="appearance">外观与壁纸</option>
        {SYSTEM_DEVICE_SETTINGS_ITEMS.filter(
          (item) =>
            item.id !== "wallpaper" &&
            !LINUX_HARDWARE_SECTIONS.has(item.id) &&
            (isDeviceOperator || !ADMIN_ONLY_SECTIONS.has(item.id)),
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
        <option value="guardrails">权限与生态护栏</option>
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
  );
}

function navButtonClass(active: boolean, first = false) {
  return `${first ? "" : "mt-1 "}flex h-9 w-full items-center gap-2 rounded-lg px-3 text-left text-[13px] font-medium transition-colors ${
    active
      ? "bg-[#007AFF] text-white shadow-[0_1px_4px_rgba(0,122,255,0.28)] dark:bg-[#0A84FF] dark:text-white"
      : "text-foreground hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
  }`;
}

export function AccountSecuritySidebar({
  inWindow,
  busy,
  onClose,
  resolvedDisplayName,
  resolvedRoleLabel,
  searchQuery,
  onSearchQueryChange,
  section,
  onSelectSection,
  agentSection,
  onSelectAgentSection,
  isSectionVisible,
  isNativeLinuxShell,
  matchedAgentSubTabs,
  normalizedQuery,
}: {
  inWindow: boolean;
  busy: boolean;
  onClose: () => void;
  resolvedDisplayName: string;
  resolvedRoleLabel: string;
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  section: AccountSecuritySection;
  onSelectSection: (section: AccountSecuritySection) => void;
  agentSection: OsAgentSettingsSection;
  onSelectAgentSection: (section: OsAgentSettingsSection) => void;
  isSectionVisible: (id: AccountSecuritySection) => boolean;
  isNativeLinuxShell: boolean;
  matchedAgentSubTabs: AgentSubTabItem[];
  normalizedQuery: string;
}) {
  const showHardwareItems = isNativeLinuxShell || Boolean(normalizedQuery);
  const deviceItemsHardware = showHardwareItems
    ? SYSTEM_DEVICE_SETTINGS_ITEMS.filter(
        (item) =>
          LINUX_HARDWARE_SECTIONS.has(item.id) && isSectionVisible(item.id),
      )
    : [];

  const personalGroupVisible =
    isSectionVisible("account") || isSectionVisible("appearance");
  const aiGroupVisible =
    isSectionVisible("models") ||
    isSectionVisible("agent") ||
    matchedAgentSubTabs.length > 0;
  const storageDeviceGroupVisible =
    isSectionVisible("storage") ||
    isSectionVisible("sharing") ||
    deviceItemsHardware.length > 0;
  const systemGroupVisible =
    isSectionVisible("notificationsLock") ||
    isSectionVisible("general") ||
    isSectionVisible("audit") ||
    isSectionVisible("guardrails");

  const visibleAdminCoreSections =
    personalGroupVisible ||
    aiGroupVisible ||
    storageDeviceGroupVisible ||
    systemGroupVisible;

  const notificationItem = SYSTEM_DEVICE_SETTINGS_ITEMS.find(
    (item) => item.id === "notificationsLock",
  );
  const generalItem = SYSTEM_DEVICE_SETTINGS_ITEMS.find(
    (item) => item.id === "general",
  );
  const NotificationIcon = notificationItem?.icon;
  const GeneralIcon = generalItem?.icon;

  return (
    <aside className="hidden w-56 shrink-0 overflow-y-auto border-r border-border bg-card/55 px-3 py-4 backdrop-blur-2xl md:block">
      <div className="mb-4 flex items-center gap-2.5 px-1">
        {inWindow ? (
          <SystemAppLightsSpacer />
        ) : (
          <SystemAppTrafficLights
            closeLabel="关闭"
            onClose={onClose}
            disabled={busy}
          />
        )}
        <span className="truncate text-[13px] font-semibold tracking-tight text-foreground/85">
          系统设置
        </span>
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
      <div className="relative mb-2">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <input
          type="search"
          name="echo-os-settings-search"
          autoComplete="off"
          value={searchQuery}
          onChange={(event) => onSearchQueryChange(event.target.value)}
          placeholder="搜索设置…"
          aria-label="搜索设置"
          className="h-8 w-full rounded-lg border border-border bg-background/80 pr-7 pl-8 text-xs text-foreground outline-none transition placeholder:text-muted-foreground focus:border-core/40 focus:ring-2 focus:ring-core/20 [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
        />
        {searchQuery ? (
          <button
            type="button"
            onClick={() => onSearchQueryChange("")}
            aria-label="清除搜索"
            className="absolute top-1/2 right-1.5 grid size-5 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:text-foreground"
          >
            <XIcon className="size-3" />
          </button>
        ) : null}
      </div>

      {personalGroupVisible ? (
        <div className="pt-2">
          <p className="px-3 pb-1 text-micro font-medium tracking-wide text-muted-foreground">
            个人与外观
          </p>
          {isSectionVisible("account") ? (
            <button
              type="button"
              onClick={() => onSelectSection("account")}
              className={navButtonClass(section === "account", true)}
            >
              <ShieldCheckIcon className="size-4" />
              账户与安全
            </button>
          ) : null}
          {isSectionVisible("appearance") ? (
            <button
              type="button"
              onClick={() => onSelectSection("appearance")}
              className={navButtonClass(
                section === "appearance" || section === "wallpaper",
                !isSectionVisible("account"),
              )}
            >
              <SlidersHorizontalIcon className="size-4" />
              外观与壁纸
            </button>
          ) : null}
        </div>
      ) : null}

      {aiGroupVisible ? (
        <div className="mt-2 border-t border-border/70 pt-2">
          <p className="px-3 pb-1 text-micro font-medium tracking-wide text-muted-foreground">
            AI 能力
          </p>
          {isSectionVisible("models") ? (
            <button
              type="button"
              onClick={() => onSelectSection("models")}
              className={navButtonClass(section === "models", true)}
            >
              <CpuIcon className="size-4" />
              模型与用量
            </button>
          ) : null}
          {isSectionVisible("agent") ? (
            <button
              type="button"
              onClick={() => onSelectSection("agent")}
              className={navButtonClass(
                section === "agent",
                !isSectionVisible("models"),
              )}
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
                    onSelectSection("agent");
                    onSelectAgentSection(item.id);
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
        </div>
      ) : null}

      {storageDeviceGroupVisible ? (
        <div className="mt-2 border-t border-border/70 pt-2">
          <p className="px-3 pb-1 text-micro font-medium tracking-wide text-muted-foreground">
            设备与存储
          </p>
          {isSectionVisible("storage") ? (
            <button
              type="button"
              onClick={() => onSelectSection("storage")}
              className={navButtonClass(section === "storage", true)}
            >
              <HardDriveIcon className="size-4" />
              存储健康
            </button>
          ) : null}
          {isSectionVisible("sharing") ? (
            <button
              type="button"
              onClick={() => onSelectSection("sharing")}
              className={navButtonClass(
                section === "sharing",
                !isSectionVisible("storage"),
              )}
            >
              <FoldersIcon className="size-4" />
              共享与用户
            </button>
          ) : null}
          {deviceItemsHardware.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                className={navButtonClass(section === item.id)}
              >
                <Icon className="size-4" />
                {item.label}
              </button>
            );
          })}
        </div>
      ) : null}

      {systemGroupVisible ? (
        <div className="mt-2 border-t border-border/70 pt-2">
          <p className="px-3 pb-1 text-micro font-medium tracking-wide text-muted-foreground">
            系统
          </p>
          {isSectionVisible("notificationsLock") &&
          notificationItem &&
          NotificationIcon ? (
            <button
              type="button"
              onClick={() => onSelectSection("notificationsLock")}
              className={navButtonClass(section === "notificationsLock", true)}
            >
              <NotificationIcon className="size-4" />
              {notificationItem.label}
            </button>
          ) : null}
          {isSectionVisible("general") && generalItem && GeneralIcon ? (
            <button
              type="button"
              onClick={() => onSelectSection("general")}
              className={navButtonClass(
                section === "general",
                !isSectionVisible("notificationsLock"),
              )}
            >
              <GeneralIcon className="size-4" />
              {generalItem.label}
            </button>
          ) : null}
          {isSectionVisible("audit") ? (
            <button
              type="button"
              onClick={() => onSelectSection("audit")}
              className={navButtonClass(
                section === "audit",
                !isSectionVisible("notificationsLock") &&
                  !isSectionVisible("general"),
              )}
            >
              <FileClockIcon className="size-4" />
              审计与证据
            </button>
          ) : null}
          {isSectionVisible("guardrails") ? (
            <button
              type="button"
              data-testid="settings-nav-guardrails"
              onClick={() => onSelectSection("guardrails")}
              className={navButtonClass(
                section === "guardrails",
                !isSectionVisible("notificationsLock") &&
                  !isSectionVisible("general") &&
                  !isSectionVisible("audit"),
              )}
            >
              <ShieldCheckIcon className="size-4" />
              权限与生态护栏
            </button>
          ) : null}
        </div>
      ) : null}

      {normalizedQuery && !visibleAdminCoreSections ? (
        <p className="px-2 py-6 text-center text-xs text-muted-foreground">
          未找到匹配的设置项
        </p>
      ) : null}
    </aside>
  );
}
