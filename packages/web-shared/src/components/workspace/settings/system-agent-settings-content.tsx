import { lazy, Suspense, useContext } from "react";

import { PanelLoading } from "@/components/ui/progress-line";
import { I18nContext } from "@/core/i18n/context";

import AppearanceSettingsPage from "./appearance-settings-page";
import { CodingToolboxPanel } from "./coding-toolbox-panel";
import { SettingsObservabilitySection } from "./settings-observability-section";
import type { SettingsSection } from "./settings-sections";
import { getSettingsUxCopy } from "./settings-ux-copy";

const AboutSettingsPage = lazy(() => import("./about-settings-page"));
const ConversationSettingsPage = lazy(
  () => import("./conversation-settings-page"),
);
const ModelSettingsPage = lazy(() => import("./model-settings-page"));
const SubscriptionSettingsPage = lazy(
  () => import("./subscription-settings-page"),
);
const MemorySettingsPage = lazy(() => import("./memory-settings-page"));
const NotificationSettingsPage = lazy(
  () => import("./notification-settings-page"),
);
const McpSettingsPage = lazy(() =>
  import("./mcp-settings-page").then((module) => ({
    default: module.McpSettingsPage,
  })),
);
const BrowserAutomationSettingsPage = lazy(
  () => import("./browser-automation-settings-page"),
);
const DesktopAutomationSettingsPage = lazy(
  () => import("./desktop-automation-settings-page"),
);
const AutomationSecuritySettingsPage = lazy(
  () => import("./automation-security-settings-page"),
);
const PrivacySettingsPage = lazy(() => import("./privacy-settings-page"));

export const OS_AGENT_SETTINGS_ITEMS = [
  { id: "models", label: "模型与 Codex" },
  { id: "tools", label: "工具、技能与 MCP" },
  { id: "coding", label: "编码与工作树" },
  { id: "memory", label: "记忆与个人规则" },
  { id: "browserAutomation", label: "浏览器自动化" },
  { id: "desktopAutomation", label: "桌面自动化" },
  { id: "automationSecurity", label: "执行与安全" },
  { id: "conversation", label: "对话" },
  { id: "notification", label: "通知" },
  { id: "subscription", label: "账户与用量" },
  { id: "appearance", label: "界面与语言" },
  { id: "privacy", label: "个人空间与安全" },
  { id: "observability", label: "可观测与诊断" },
  { id: "about", label: "关于与版本" },
] as const satisfies ReadonlyArray<{ id: SettingsSection; label: string }>;

export type OsAgentSettingsSection =
  (typeof OS_AGENT_SETTINGS_ITEMS)[number]["id"];

function SettingsContentLoading() {
  return <PanelLoading label="正在加载设置" className="min-h-64" />;
}

export function SystemAgentSettingsContent({
  section,
  onSelectSection,
  onNavigate,
}: {
  section: OsAgentSettingsSection;
  onSelectSection?: (section: OsAgentSettingsSection) => void;
  onNavigate?: (path: string) => void;
}) {
  const i18n = useContext(I18nContext);
  const locale = i18n?.locale ?? "zh-CN";
  const isZh = locale.toLowerCase().startsWith("zh");

  let content;
  switch (section) {
    case "models":
      content = <ModelSettingsPage />;
      break;
    case "tools":
      content = <McpSettingsPage />;
      break;
    case "coding":
      content = (
        <section aria-labelledby="os-settings-coding-title" className="space-y-4">
          <header className="space-y-1.5">
            <h2
              id="os-settings-coding-title"
              className="text-lg font-semibold tracking-tight"
            >
              {isZh ? "编码与工作树" : "Coding"}
            </h2>
            <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
              {isZh
                ? "管理编码工作流、项目连接、执行环境与并行工作树。"
                : "Manage coding workflows, project connections, execution environments, and parallel worktrees."}
            </p>
          </header>
          <CodingToolboxPanel
            onOpen={(target) =>
              onSelectSection?.(
                target === "tools" ? "tools" : "automationSecurity",
              )
            }
          />
        </section>
      );
      break;
    case "memory":
      content = <MemorySettingsPage />;
      break;
    case "browserAutomation":
      content = <BrowserAutomationSettingsPage />;
      break;
    case "desktopAutomation":
      content = <DesktopAutomationSettingsPage />;
      break;
    case "automationSecurity":
      content = <AutomationSecuritySettingsPage />;
      break;
    case "conversation":
      content = <ConversationSettingsPage />;
      break;
    case "notification":
      content = <NotificationSettingsPage />;
      break;
    case "subscription":
      content = <SubscriptionSettingsPage />;
      break;
    case "privacy":
      content = <PrivacySettingsPage />;
      break;
    case "appearance":
      content = <AppearanceSettingsPage />;
      break;
    case "observability":
      content = (
        <SettingsObservabilitySection
          copy={getSettingsUxCopy(locale).observability}
          onOpenDashboard={() => onNavigate?.("/workspace/observability")}
        />
      );
      break;
    case "about":
      content = <AboutSettingsPage />;
      break;
  }

  return <Suspense fallback={<SettingsContentLoading />}>{content}</Suspense>;
}
