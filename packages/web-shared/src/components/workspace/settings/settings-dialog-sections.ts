import {
  ActivityIcon,
  BellIcon,
  InfoIcon,
  BrainIcon,
  CpuIcon,
  PaletteIcon,
  ShieldIcon,
  ZapIcon,
  CreditCardIcon,
  ServerIcon,
  SettingsIcon,
  Globe2Icon,
  MessageSquareTextIcon,
  MonitorIcon,
  GitBranchIcon,
  RadioIcon,
} from "lucide-react";
import type { ComponentType } from "react";

import type { Translations } from "@/core/i18n/locales/types";

import type { SettingsSection } from "./settings-sections";

export type SettingsSectionGroup =
  | "account"
  | "workspace"
  | "capabilities"
  | "system";

export type SettingsNavSection = {
  id: SettingsSection;
  label: string;
  icon: ComponentType<{ className?: string }>;
  keywords: string[];
  group: SettingsSectionGroup;
  advanced?: boolean;
  disabled?: boolean;
  disabledReason?: string;
};

export const ADVANCED_SETTINGS_SECTION_IDS: ReadonlySet<SettingsSection> = new Set([
  "coding",
  "browserAutomation",
  "desktopAutomation",
  "automationSecurity",
  "privacy",
  "observability",
]);

export function isAdvancedSettingsSection(id: SettingsSection): boolean {
  return ADVANCED_SETTINGS_SECTION_IDS.has(id);
}

/** Resolved nav labels; the dialog picks the locale-specific ones. */
export interface SettingsSectionLabels {
  account: string;
  subscription: string;
  general: string;
  conversation: string;
  models: string;
  hotspot: string;
  memory: string;
  notification: string;
  coding: string;
  tools: string;
  browserAutomation: string;
  desktopAutomation: string;
  automationSecurity: string;
  privacy: string;
  observability: string;
  about: string;
}

type SectionKeywords = Translations["settings"]["dialog"]["sectionKeywords"];

/** The settings dialog's navigation, in display order, grouped. */
export function buildSettingsSections(
  labels: SettingsSectionLabels,
  sectionKeywords: SectionKeywords,
): SettingsNavSection[] {
  const all: SettingsNavSection[] = [
    {
      id: "account",
      group: "account",
      label: labels.account,
      icon: SettingsIcon,
      keywords: [
        "account",
        "user",
        "login",
        "profile",
        ...sectionKeywords.account,
      ],
    },
    {
      id: "subscription",
      group: "account",
      label: labels.subscription,
      icon: CreditCardIcon,
      keywords: [
        "subscription",
        "billing",
        "plan",
        "usage",
        ...sectionKeywords.subscription,
      ],
    },
    {
      id: "appearance",
      group: "workspace",
      label: labels.general,
      icon: PaletteIcon,
      keywords: [
        "appearance",
        "theme",
        "material",
        "glass",
        "density",
        "language",
        "wallpaper",
        "background",
        "palette",
        "pet",
        "companion",
        "壁纸",
        "背景",
        "配色",
        "桌面宠物",
        "小怪兽",
        "壁紙",
        "배경화면",
        ...sectionKeywords.appearance,
      ],
    },
    {
      id: "conversation",
      group: "workspace",
      label: labels.conversation,
      icon: MessageSquareTextIcon,
      keywords: [
        "conversation",
        "chat",
        "detail level",
        "font size",
        "对话",
        "细节",
        "字号",
        ...sectionKeywords.appearance,
      ],
    },
    {
      id: "models",
      group: "workspace",
      label: labels.models,
      icon: CpuIcon,
      keywords: ["model", "llm", "api", "provider", ...sectionKeywords.models],
    },
    {
      id: "hotspot",
      group: "workspace",
      label: labels.hotspot,
      icon: RadioIcon,
      keywords: [
        "hotspot",
        "sharing",
        "model sharing",
        "team model",
        "gateway",
        "lan",
        "热点",
        "模型共享",
        "共享",
        "团队模型",
      ],
    },
    {
      id: "memory",
      group: "workspace",
      label: labels.memory,
      icon: BrainIcon,
      keywords: ["memory", "knowledge", ...sectionKeywords.memory],
    },
    {
      id: "notification",
      group: "workspace",
      label: labels.notification,
      icon: BellIcon,
      keywords: ["notification", "alert", ...sectionKeywords.notification],
    },
    {
      id: "coding",
      group: "capabilities",
      advanced: true,
      label: labels.coding,
      icon: GitBranchIcon,
      keywords: [
        "coding",
        "code",
        "git",
        "hooks",
        "worktrees",
        "编码",
        "代码",
        "提交",
        "工作树",
        "钩子",
      ],
    },
    {
      id: "tools",
      group: "capabilities",
      label: labels.tools,
      icon: ServerIcon,
      keywords: [
        "tools",
        "integrations",
        "mcp",
        "tool",
        "server",
        ...sectionKeywords.mcp,
      ],
    },
    {
      id: "browserAutomation",
      group: "capabilities",
      advanced: true,
      label: labels.browserAutomation,
      icon: Globe2Icon,
      keywords: [
        "browser",
        "relay",
        "extension",
        "link",
        "浏览器",
        "扩展",
        "链接",
        ...sectionKeywords.automation,
      ],
    },
    {
      id: "desktopAutomation",
      group: "capabilities",
      advanced: true,
      label: labels.desktopAutomation,
      icon: MonitorIcon,
      keywords: [
        "desktop",
        "computer",
        "screen recording",
        "accessibility",
        "桌面",
        "电脑",
        "屏幕录制",
        "辅助功能",
        ...sectionKeywords.automation,
      ],
    },
    {
      id: "automationSecurity",
      group: "capabilities",
      advanced: true,
      label: labels.automationSecurity,
      icon: ZapIcon,
      keywords: [
        "automation",
        "security",
        "sandbox",
        "execution",
        "permission",
        "browser",
        "desktop",
        "approval",
        "沙箱",
        "执行",
        "权限",
        "自动化",
        ...sectionKeywords.automation,
        ...sectionKeywords.sandbox,
      ],
    },
    {
      id: "privacy",
      group: "capabilities",
      advanced: true,
      label: labels.privacy,
      icon: ShieldIcon,
      keywords: [
        "privacy",
        "permission",
        "security",
        ...sectionKeywords.privacy,
      ],
    },
    {
      id: "observability",
      group: "system",
      advanced: true,
      label: labels.observability,
      icon: ActivityIcon,
      keywords: [
        "observability",
        "diagnostics",
        "logs",
        ...sectionKeywords.observability,
      ],
    },
    {
      id: "about",
      group: "system",
      label: labels.about,
      icon: InfoIcon,
      keywords: ["about", "version", "help", ...sectionKeywords.about],
    },
  ];

  return all;
}
