import { objectLike } from "@/core/utils/guards";
import { useEffect, useState } from "react";
import { XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AgentAutomationsTab } from "./agent-automations-tab";
import { AutomationConfiguredTab } from "./automation-configured-tab";
import { AutomationHistoryTab } from "./automation-history-tab";
import { AutomationTemplatesTab } from "./automation-templates-tab";
import { AutomationCreateDialog } from "./automation-create-dialog";
import { TeamDutyRosterTab } from "./team-duty-roster-tab";
import type { AutomationTemplate } from "./automation-templates-tab";

export const SET_AUTOMATION_PANEL_TAB_EVENT = "echo:set-automation-panel-tab";
let pendingAutomationPanelTab: string | null = null;

const PANEL_TAB_META: Record<string, { title: string; subtitle: string }> = {
  "team-roster": {
    title: "团队值班表",
    subtitle: "角色实时执勤状态、默认派工路由与预算护栏",
  },
  "agent-automations": {
    title: "Agent 自动化",
    subtitle: "定时后台巡视与自动化执行任务",
  },
  configured: {
    title: "情报订阅",
    subtitle: "跨渠道订阅源与定期汇总推送",
  },
  history: {
    title: "执行历史",
    subtitle: "自动化任务历史运行记录与产出",
  },
  templates: {
    title: "任务模板",
    subtitle: "一键复用高频巡检与汇总模板",
  },
};

export function requestAutomationPanelTab(tab: string) {
  pendingAutomationPanelTab = tab;
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent(SET_AUTOMATION_PANEL_TAB_EVENT, { detail: { tab } }),
    );
  }
}

/**
 * 自动化 / 订阅面板 —— 包含 Codex 式 Agent 自动化、情报订阅、执行历史与模板，
 * 供助理对话右侧面板内嵌展示。
 */
export function AutomationSubscriptionPanel({
  className,
  onClose,
}: {
  className?: string;
  onClose?: () => void;
}) {
  const [activeTab, setActiveTab] = useState(() => {
    const initial = pendingAutomationPanelTab ?? "agent-automations";
    pendingAutomationPanelTab = null;
    return initial;
  });
  const [createOpen, setCreateOpen] = useState(false);
  const [presetTemplate, setPresetTemplate] =
    useState<AutomationTemplate | null>(null);

  useEffect(() => {
    const onSetTab = (event: Event) => {
      const detail =
        event instanceof CustomEvent ? objectLike(event.detail) : undefined;
      if (typeof detail?.tab === "string" && detail.tab) {
        pendingAutomationPanelTab = null;
        setActiveTab(detail.tab);
      }
    };
    window.addEventListener(SET_AUTOMATION_PANEL_TAB_EVENT, onSetTab);
    return () => {
      window.removeEventListener(SET_AUTOMATION_PANEL_TAB_EVENT, onSetTab);
    };
  }, []);

  const openCreate = (template: AutomationTemplate | null = null) => {
    setPresetTemplate(template);
    setCreateOpen(true);
  };

  const tabMeta = PANEL_TAB_META[activeTab] ?? {
    title: "自动化 / 订阅",
    subtitle: "Agent 定时任务、收件箱与情报订阅",
  };

  return (
    <div
      className={
        "flex h-full min-h-0 w-full flex-col overflow-hidden bg-background " +
        (className ?? "")
      }
    >
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-border-default px-3">
        <div className="min-w-0">
          <div
            data-testid="automation-panel-title"
            className="truncate text-sm font-semibold"
          >
            {tabMeta.title}
          </div>
          <div className="truncate text-xs text-muted-foreground">
            {tabMeta.subtitle}
          </div>
        </div>
        {onClose && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-7 shrink-0"
            aria-label="关闭"
            title="关闭"
            onClick={onClose}
          >
            <XIcon className="size-4" />
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-auto bg-background p-3">
        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList variant="line" className="mb-3 grid h-8 w-full grid-cols-5">
            <TabsTrigger
              value="team-roster"
              className="h-8 px-1.5 text-xs data-[state=active]:text-primary after:bg-primary"
            >
              团队
            </TabsTrigger>
            <TabsTrigger
              value="agent-automations"
              className="h-8 px-1.5 text-xs data-[state=active]:text-primary after:bg-primary"
            >
              自动化
            </TabsTrigger>
            <TabsTrigger
              value="configured"
              className="h-8 px-1.5 text-xs data-[state=active]:text-primary after:bg-primary"
            >
              订阅
            </TabsTrigger>
            <TabsTrigger
              value="history"
              className="h-8 px-1.5 text-xs data-[state=active]:text-primary after:bg-primary"
            >
              历史
            </TabsTrigger>
            <TabsTrigger
              value="templates"
              className="h-8 px-1.5 text-xs data-[state=active]:text-primary after:bg-primary"
            >
              模板
            </TabsTrigger>
          </TabsList>

          <TabsContent value="agent-automations" className="mt-0">
            <AgentAutomationsTab compact />
          </TabsContent>

          <TabsContent value="configured" className="mt-0">
            <AutomationConfiguredTab />
          </TabsContent>

          <TabsContent value="history" className="mt-0">
            <AutomationHistoryTab compact />
          </TabsContent>

          <TabsContent value="templates" className="mt-0">
            <AutomationTemplatesTab
              compact
              onUseTemplate={openCreate}
              onCreateCustom={() => openCreate()}
            />
          </TabsContent>

          <TabsContent value="team-roster" className="mt-0">
            <TeamDutyRosterTab />
          </TabsContent>
        </Tabs>
      </div>
      <AutomationCreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        presetTemplate={presetTemplate}
      />
    </div>
  );
}
