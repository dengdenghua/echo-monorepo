import type { SystemDeviceSettingsSection } from "@/appliance/system-device-settings";
import type { OsAgentSettingsSection } from "@/components/workspace/settings/system-agent-settings-content";

export type AccountSecuritySection =
  | "account"
  | "appearance"
  | "agent"
  | "models"
  | "storage"
  | "sharing"
  | "audit"
  | "guardrails"
  | SystemDeviceSettingsSection;

export const LINUX_HARDWARE_SECTIONS = new Set<SystemDeviceSettingsSection>([
  "connectivity",
  "displaySound",
  "energy",
]);

export const ADMIN_ONLY_SECTIONS = new Set<AccountSecuritySection>([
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

export const SECTION_SEARCH_KEYWORDS: Record<AccountSecuritySection, string[]> =
  {
    account: [
      "账户",
      "安全",
      "密码",
      "totp",
      "动态验证码",
      "退出",
      "account",
      "security",
      "password",
    ],
    appearance: [
      "外观",
      "壁纸",
      "桌面",
      "流光玻璃",
      "liquid glass",
      "主题",
      "深色",
      "浅色",
      "语言",
      "圆角",
      "密度",
      "默认启动",
      "工作模式",
      "娱乐模式",
      "小怪兽",
      "伴侣",
      "appearance",
      "wallpaper",
      "theme",
      "language",
      "companion",
    ],
    connectivity: ["连接", "wifi", "wi-fi", "蓝牙", "bluetooth", "网络"],
    displaySound: [
      "显示",
      "亮度",
      "声音",
      "音量",
      "display",
      "brightness",
      "audio",
      "volume",
    ],
    energy: ["电池", "能耗", "电源", "battery", "power", "energy"],
    wallpaper: [
      "壁纸",
      "桌面",
      "流光玻璃",
      "liquid glass",
      "小怪兽",
      "伴侣",
      "默认启动",
      "工作模式",
      "娱乐模式",
      "companion",
      "wallpaper",
    ],
    notificationsLock: ["通知", "锁屏", "告警", "notifications", "lock"],
    general: [
      "通用",
      "更新",
      "服务",
      "诊断",
      "引导",
      "版本",
      "update",
      "diagnostics",
      "general",
    ],
    models: ["模型", "用量", "codex", "api", "provider", "models", "usage"],
    agent: [
      "ai",
      "agent",
      "工具",
      "技能",
      "mcp",
      "记忆",
      "编码",
      "工作树",
      "自动化",
      "沙箱",
      "对话",
      "个人空间",
      "可观测",
      "关于",
    ],
    storage: ["存储", "磁盘", "smart", "健康", "storage", "disk"],
    sharing: ["共享", "用户", "smb", "nfs", "sharing", "users"],
    audit: ["审计", "证据", "日志", "audit", "evidence"],
    guardrails: [
      "权限",
      "护栏",
      "代理",
      "白名单",
      "沙箱",
      "态势",
      "生态",
      "guardrails",
      "proxy",
      "sandbox",
      "posture",
    ],
  };

export const AGENT_SUBTAB_KEYWORDS: Partial<
  Record<OsAgentSettingsSection, string[]>
> = {
  tools: ["工具", "技能", "mcp", "plugins", "skills", "integrations"],
  coding: ["编码", "代码", "工作树", "git", "worktree", "coding"],
  memory: ["记忆", "规则", "知识", "memory", "facts"],
  computerControl: [
    "浏览器",
    "桌面",
    "电脑",
    "屏幕",
    "辅助功能",
    "自动化",
    "执行",
    "安全",
    "沙箱",
    "审批",
    "browser",
    "desktop",
    "computer",
    "sandbox",
    "security",
    "approval",
  ],
  conversation: ["对话", "字号", "细节", "conversation", "chat"],
  notification: ["通知", "提醒", "notification", "alert"],
  subscription: ["账户", "订阅", "用量", "billing", "plan", "subscription"],
  privacy: ["个人空间", "隐私", "会话", "privacy", "session"],
  observability: ["可观测", "诊断", "追踪", "observability", "traces"],
  about: ["关于", "版本", "许可", "about", "version"],
};

export function matchesSearch(terms: string[], query: string): boolean {
  if (!query) return true;
  return terms.join(" ").toLowerCase().includes(query);
}

export const SECURITY_INPUT_CLASS =
  "h-9 min-w-0 w-full rounded-lg border border-border/90 bg-background/75 px-3 text-foreground shadow-[inset_0_1px_2px_rgba(0,0,0,0.08)] outline-none transition placeholder:text-muted-foreground focus:border-[#007AFF]/60 focus:ring-2 focus:ring-[#007AFF]/25 dark:border-white/15 dark:bg-black/30 dark:shadow-[inset_0_1px_2px_rgba(0,0,0,0.35)] dark:placeholder:text-white/35";

export const SECURITY_MONO_INPUT_CLASS = `${SECURITY_INPUT_CLASS} font-mono`;

export const SECURITY_PRIMARY_BUTTON_CLASS =
  "inline-flex h-9 min-w-28 items-center justify-center gap-1.5 rounded-lg bg-[#007AFF] px-4 text-[13px] font-medium text-white shadow-sm transition hover:bg-[#0066D6] disabled:cursor-not-allowed disabled:border disabled:border-border/80 disabled:bg-muted/70 disabled:text-muted-foreground disabled:shadow-none disabled:opacity-100 dark:disabled:border-white/12 dark:disabled:bg-white/[0.06] dark:disabled:text-white/35";

export function normalizeInitialTopSection(
  requested: AccountSecuritySection,
  requestedAgent: OsAgentSettingsSection,
  operator: boolean,
): AccountSecuritySection {
  let resolved =
    requested === "agent" && requestedAgent === "models"
      ? "models"
      : requested === "agent" && requestedAgent === "appearance"
        ? "appearance"
        : requested === "wallpaper"
          ? "appearance"
          : requested;
  if (!operator && ADMIN_ONLY_SECTIONS.has(resolved)) {
    resolved = "appearance";
  }
  return resolved;
}

export function normalizeInitialAgentTab(
  requested: OsAgentSettingsSection,
): OsAgentSettingsSection {
  return requested === "models" || requested === "appearance"
    ? "tools"
    : requested;
}
