import { lazy, Suspense, useContext } from "react";

import { ErrorBoundary } from "@/components/ui/error-boundary";
import { PanelLoading } from "@/components/ui/progress-line";
import { I18nContext } from "@/core/i18n/context";
import { settingsControlsCopy } from "@/core/i18n/locales/settings-controls";

import AppearanceSettingsPage from "./appearance-settings-page";
import { CodingToolboxPanel } from "./coding-toolbox-panel";
import { ComputerControlSettingsPage } from "./computer-control-settings-page";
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
const PrivacySettingsPage = lazy(() => import("./privacy-settings-page"));

export const OS_AGENT_SETTINGS_ITEMS = [
  { id: "models", label: "模型与 Codex" },
  { id: "tools", label: "工具、技能与 MCP" },
  { id: "coding", label: "编码与工作树" },
  { id: "memory", label: "记忆与个人规则" },
  { id: "computerControl", label: "电脑操控与安全" },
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

export function preloadOsAgentSettingsSection(
  section: OsAgentSettingsSection,
): void {
  switch (section) {
    case "models":
      void import("./model-settings-page");
      break;
    case "tools":
      void import("./mcp-settings-page");
      break;
    case "memory":
      void import("./memory-settings-page");
      break;
    case "conversation":
      void import("./conversation-settings-page");
      break;
    case "notification":
      void import("./notification-settings-page");
      break;
    case "subscription":
      void import("./subscription-settings-page");
      break;
    case "privacy":
      void import("./privacy-settings-page");
      break;
    case "about":
      void import("./about-settings-page");
      break;
    default:
      break;
  }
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
  const labels = settingsControlsCopy(locale);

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
              {labels.coding}
            </h2>
            <p className="max-w-2xl text-sm leading-6 text-muted-foreground">
              {labels.codingDescription}
            </p>
          </header>
          <CodingToolboxPanel
            onOpen={(target) =>
              onSelectSection?.(target === "tools" ? "tools" : "computerControl")
            }
          />
        </section>
      );
      break;
    case "memory":
      content = <MemorySettingsPage />;
      break;
    case "computerControl":
      content = <ComputerControlSettingsPage />;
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

  return (
    <ErrorBoundary key={section}>
      <Suspense
        fallback={
          <PanelLoading
            label={labels.loadingSettings}
            caption={labels.loadingSettings}
            className="min-h-64"
          />
        }
      >
        {content}
      </Suspense>
    </ErrorBoundary>
  );
}
