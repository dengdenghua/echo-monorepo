import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  ChevronDownIcon,
  HistoryIcon,
  LayoutTemplateIcon,
  MessageCirclePlusIcon,
  PanelsTopLeftIcon,
  PlusIcon,
  RssIcon,
  ZapIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { AgentAutomationDialog } from "@/components/workspace/automation/agent-automation-dialog";
import { AgentAutomationsTab } from "@/components/workspace/automation/agent-automations-tab";
import { AutomationConfiguredTab } from "@/components/workspace/automation/automation-configured-tab";
import { AutomationHistoryTab } from "@/components/workspace/automation/automation-history-tab";
import {
  AutomationTemplatesTab,
  type AutomationTemplate,
} from "@/components/workspace/automation/automation-templates-tab";
import { AutomationCreateDialog } from "@/components/workspace/automation/automation-create-dialog";
import {
  WorkspaceBody,
  WorkspaceContainer,
} from "@/components/workspace/workspace-container";
import { useI18n } from "@/core/i18n/hooks";
import { automationPageCopy } from "@/core/i18n/locales/automation-page";
import { PanelHost } from "@/core/panels/panel-host";
import { usePanels } from "@/core/panels/use-panels";

export default function IntelligencePage({
  initialTab,
}: {
  initialTab?: string;
} = {}) {
  const { locale } = useI18n();
  const copy = automationPageCopy(locale);
  const [searchParams] = useSearchParams();
  const requestedTab = searchParams.get("tab") || initialTab || "agent-automations";
  const [activeTab, setActiveTab] = useState(requestedTab);
  useEffect(() => {
    setActiveTab(requestedTab);
  }, [requestedTab]);
  const [agentDialogOpen, setAgentDialogOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [presetTemplate, setPresetTemplate] =
    useState<AutomationTemplate | null>(null);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const workspacePanels = usePanels({ zone: "workspace" });
  const hasWorkspacePanels = workspacePanels.length > 0;
  const effectiveTab =
    activeTab === "panels" && !hasWorkspacePanels
      ? "agent-automations"
      : activeTab;

  const openCreate = (template: AutomationTemplate | null = null) => {
    setPresetTemplate(template);
    setCreateOpen(true);
  };

  return (
    <WorkspaceContainer>
      <WorkspaceBody className="pt-0">
        <div className="flex h-full min-h-0 w-full flex-col bg-background">
          <header className="flex min-h-12 shrink-0 items-center justify-between gap-2 border-b border-border bg-muted/24 px-3 py-2 sm:h-12 sm:py-0">
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold">{copy.title}</div>
              <div className="hidden truncate text-xs text-muted-foreground sm:block">
                {copy.subtitle}
              </div>
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" className="h-8 gap-1.5 px-2.5 text-xs sm:h-7">
                  <PlusIcon className="size-3.5" />
                  <span>{copy.createButton}</span>
                  <ChevronDownIcon className="size-3 opacity-80" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-72">
                <DropdownMenuItem
                  onSelect={() => setAgentDialogOpen(true)}
                  className="items-start gap-2.5 py-2"
                >
                  <ZapIcon className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div className="min-w-0">
                    <div className="text-xs font-medium">{copy.createAgentTitle}</div>
                    <div className="mt-0.5 text-micro leading-snug text-muted-foreground">
                      {copy.createAgentDesc}
                    </div>
                  </div>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() => openCreate()}
                  className="items-start gap-2.5 py-2"
                >
                  <RssIcon className="mt-0.5 size-4 shrink-0 text-sky-600 dark:text-sky-400" />
                  <div className="min-w-0">
                    <div className="text-xs font-medium">
                      {copy.createSubscriptionTitle}
                    </div>
                    <div className="mt-0.5 text-micro leading-snug text-muted-foreground">
                      {copy.createSubscriptionDesc}
                    </div>
                  </div>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onSelect={() =>
                    void navigate(
                      "/workspace/realtime/new?prompt=" +
                        encodeURIComponent(copy.chatDefaultPrompt),
                    )
                  }
                  className="items-start gap-2.5 py-2"
                >
                  <MessageCirclePlusIcon className="mt-0.5 size-4 shrink-0 text-primary" />
                  <div className="min-w-0">
                    <div className="text-xs font-medium">{copy.createInChatTitle}</div>
                    <div className="mt-0.5 text-micro leading-snug text-muted-foreground">
                      {copy.createInChatDesc}
                    </div>
                  </div>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </header>

          <div className="min-h-0 flex-1 overflow-auto bg-background p-2.5 sm:p-3">
            <Tabs value={effectiveTab} onValueChange={setActiveTab}>
              <div className="mb-3 max-w-full overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <TabsList variant="line" className="h-8 w-max min-w-fit">
                  <TabsTrigger
                    value="agent-automations"
                    className="h-8 shrink-0 gap-1.5 whitespace-nowrap px-3 text-xs data-[state=active]:text-primary after:bg-primary"
                  >
                    <ZapIcon className="size-3.5" />
                    <span>{copy.tabs.agentAutomations}</span>
                  </TabsTrigger>
                  <TabsTrigger
                    value="configured"
                    className="h-8 shrink-0 gap-1.5 whitespace-nowrap px-3 text-xs data-[state=active]:text-primary after:bg-primary"
                  >
                    <RssIcon className="size-3.5" />
                    <span>{copy.tabs.subscriptions}</span>
                  </TabsTrigger>
                  <TabsTrigger
                    value="history"
                    className="h-8 shrink-0 gap-1.5 whitespace-nowrap px-3 text-xs data-[state=active]:text-primary after:bg-primary"
                  >
                    <HistoryIcon className="size-3.5" />
                    <span>{copy.tabs.history}</span>
                  </TabsTrigger>
                  <TabsTrigger
                    value="templates"
                    className="h-8 shrink-0 gap-1.5 whitespace-nowrap px-3 text-xs data-[state=active]:text-primary after:bg-primary"
                  >
                    <LayoutTemplateIcon className="size-3.5" />
                    <span>{copy.tabs.templates}</span>
                  </TabsTrigger>
                  {hasWorkspacePanels ? (
                    <TabsTrigger
                      value="panels"
                      className="h-8 shrink-0 gap-1.5 whitespace-nowrap px-3 text-xs data-[state=active]:text-primary after:bg-primary"
                    >
                      <PanelsTopLeftIcon className="size-3.5" />
                      <span>{copy.tabs.panels}</span>
                    </TabsTrigger>
                  ) : null}
                </TabsList>
              </div>

              <TabsContent value="agent-automations" className="mt-0">
                <AgentAutomationsTab
                  onCreateRequest={() => setAgentDialogOpen(true)}
                />
              </TabsContent>

              <TabsContent value="configured" className="mt-0">
                <AutomationConfiguredTab />
              </TabsContent>

              <TabsContent value="history" className="mt-0">
                <AutomationHistoryTab />
              </TabsContent>

              <TabsContent value="templates" className="mt-0">
                <AutomationTemplatesTab
                  onUseTemplate={openCreate}
                  onCreateCustom={() => openCreate()}
                />
              </TabsContent>

              {hasWorkspacePanels ? (
                <TabsContent value="panels" className="mt-0">
                  {/* Composition-layer host: only rendered when workspace panels
                      are registered so empty extension slots never clutter the bar. */}
                  <PanelHost zone="workspace" />
                </TabsContent>
              ) : null}
            </Tabs>
          </div>
        </div>
        <AgentAutomationDialog
          open={agentDialogOpen}
          onOpenChange={setAgentDialogOpen}
          onSaved={() => {
            void qc.invalidateQueries({ queryKey: ["agent-automations"] });
            void qc.invalidateQueries({ queryKey: ["agent-automation-runs"] });
          }}
        />
        <AutomationCreateDialog
          open={createOpen}
          onOpenChange={setCreateOpen}
          presetTemplate={presetTemplate}
          onCreated={() => setActiveTab("configured")}
        />
      </WorkspaceBody>
    </WorkspaceContainer>
  );
}
