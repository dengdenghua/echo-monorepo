import { QueryClientContext } from "@tanstack/react-query";
import { ArrowRightLeftIcon, UserCheckIcon, UsersIcon } from "lucide-react";
import { useContext, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useAgents, type Agent } from "@/core/agents";
import {
  DEFAULT_PRIMARY_AGENT_ID,
  WHITE_GHOST_AGENT_ORDER,
} from "@/core/agents/persona-policy";
import { writeTaskCollaboratorPreset } from "@/core/collaboration/task-collaborator-preset";
import { taskWorkspaceRoute } from "@/core/router/task-workspace-route";
import { cn } from "@/lib/utils";

export interface HandoffSeedMessage {
  role?: string;
  text?: string;
}

const FALLBACK_SQUAD_LABELS: Record<string, string> = {
  eve: "Eve · 办公首席助理",
  kane: "Kane · 系统工程搭档",
  leon: "Leon · 系统管家",
  luna: "Luna · 内容增长导演",
  raven: "Raven · 流程自动化",
  shion: "Shion · 跨境电商增长",
  noah: "Noah · 信号战略",
  zero: "Zero · 学术研究主任",
};

export function buildEchoHandoffBrief(
  messages: readonly HandoffSeedMessage[],
  fallbackTitle?: string,
): string {
  const recent = messages
    .map((m) => ({
      role: m.role?.trim() || "context",
      text: (m.text ?? "").replace(/\s+/g, " ").trim(),
    }))
    .filter((m) => m.text.length > 0)
    .slice(-6);

  if (recent.length === 0) {
    const cleanTitle = fallbackTitle?.trim();
    return cleanTitle
      ? `【来自 Echo 小怪兽的交接单】\n主题：${cleanTitle}\n请接手并继续推进。`
      : "【来自 Echo 小怪兽的交接单】\n请接手当前任务，结合上下文继续推进并汇报结果。";
  }

  const lines = recent.map((m) => {
    const speaker =
      m.role === "human" || m.role === "user"
        ? "用户"
        : m.role === "ai" || m.role === "assistant"
          ? "小怪兽"
          : m.role;
    const clipped = m.text.length > 180 ? `${m.text.slice(0, 179)}…` : m.text;
    return `- ${speaker}: ${clipped}`;
  });

  return [
    "【来自 Echo 小怪兽的交接单】",
    fallbackTitle?.trim() ? `主题：${fallbackTitle.trim()}` : null,
    "背景与近期对话要点：",
    ...lines,
    "请在此基础上直接接手执行，并向用户确认下一步行动。",
  ]
    .filter(Boolean)
    .join("\n");
}

function buildRoleOptions(agents: Agent[]): { id: string; label: string; isPrimary: boolean }[] {
  const primarySet = new Set<string>(WHITE_GHOST_AGENT_ORDER);
  if (agents.length === 0) {
    return WHITE_GHOST_AGENT_ORDER.map((id) => ({
      id,
      label: FALLBACK_SQUAD_LABELS[id] ?? id,
      isPrimary: true,
    }));
  }
  const byId = new Map<string, Agent>();
  for (const agent of agents) {
    if (agent.name === "echo" || agent.name.startsWith("nonexistent_")) continue;
    byId.set(agent.name, agent);
  }
  const ordered: { id: string; label: string; isPrimary: boolean }[] = [];
  for (const id of WHITE_GHOST_AGENT_ORDER) {
    const found = byId.get(id);
    if (found) {
      ordered.push({
        id: found.name,
        label: found.display_name?.trim() || found.name,
        isPrimary: true,
      });
      byId.delete(id);
    } else {
      ordered.push({
        id,
        label: FALLBACK_SQUAD_LABELS[id] ?? id,
        isPrimary: true,
      });
    }
  }
  for (const extra of Array.from(byId.values()).sort((a, b) => a.name.localeCompare(b.name))) {
    ordered.push({
      id: extra.name,
      label: extra.display_name?.trim() || extra.name,
      isPrimary: primarySet.has(extra.name),
    });
  }
  return ordered;
}

function EchoHandoffDialogContent({
  open,
  onOpenChange,
  seedMessages,
  fallbackTitle,
  agents,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  seedMessages: readonly HandoffSeedMessage[];
  fallbackTitle?: string;
  agents: Agent[];
}) {
  const navigate = useNavigate();
  const roleOptions = useMemo(() => buildRoleOptions(agents), [agents]);

  const [mode, setMode] = useState<"single" | "squad">("single");
  const [singleAgentId, setSingleAgentId] = useState<string>("kane");
  const [leaderId, setLeaderId] = useState<string>(DEFAULT_PRIMARY_AGENT_ID);
  const [collaboratorIds, setCollaboratorIds] = useState<string[]>(["kane"]);
  const [squadName, setSquadName] = useState<string>("");
  const [brief, setBrief] = useState<string>(() =>
    buildEchoHandoffBrief(seedMessages, fallbackTitle),
  );

  useEffect(() => {
    if (open) {
      setBrief(buildEchoHandoffBrief(seedMessages, fallbackTitle));
    }
  }, [open, seedMessages, fallbackTitle]);

  const toggleCollaborator = (id: string) => {
    setCollaboratorIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleConfirm = () => {
    const cleanBrief = brief.trim();
    if (mode === "single") {
      onOpenChange(false);
      void navigate(
        taskWorkspaceRoute({
          agentId: singleAgentId,
          prompt: cleanBrief,
        }),
      );
      return;
    }

    const filteredCollabs = collaboratorIds.filter((id) => id !== leaderId);
    writeTaskCollaboratorPreset({
      leaderId,
      collaboratorIds: filteredCollabs,
      mode: "cluster",
      label: squadName.trim() || fallbackTitle?.trim() || undefined,
      openPicker: false,
    });
    onOpenChange(false);
    void navigate(
      taskWorkspaceRoute({
        agentId: leaderId,
        prompt: cleanBrief,
      }),
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        data-testid="echo-handoff-dialog"
        className="max-w-lg"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <ArrowRightLeftIcon className="size-4 text-primary" />
            <span>从 Echo 小怪兽交接任务</span>
          </DialogTitle>
          <DialogDescription className="text-xs">
            把当前讨论浓缩成结构化交接单，一键转给指定专业角色，或直接拉起多角色专项协作小组。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-1">
          <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-muted/60 p-1">
            <button
              type="button"
              onClick={() => setMode("single")}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors",
                mode === "single"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <UserCheckIcon className="size-3.5" />
              <span>转交单角色</span>
            </button>
            <button
              type="button"
              onClick={() => setMode("squad")}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors",
                mode === "squad"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <UsersIcon className="size-3.5" />
              <span>拉起专项小组</span>
            </button>
          </div>

          {mode === "single" ? (
            <label className="block space-y-1">
              <span className="text-xs font-medium text-foreground">选择接手角色</span>
              <select
                aria-label="选择接手角色"
                value={singleAgentId}
                onChange={(e) => setSingleAgentId(e.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs text-foreground"
              >
                {roleOptions.map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.label} (@{role.id})
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <div className="space-y-2.5">
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="text-xs font-medium text-foreground">主控角色</span>
                  <select
                    aria-label="主控角色"
                    value={leaderId}
                    onChange={(e) => setLeaderId(e.target.value)}
                    className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground"
                  >
                    {roleOptions
                      .filter((r) => r.isPrimary)
                      .map((role) => (
                        <option key={role.id} value={role.id}>
                          {role.label} (@{role.id})
                        </option>
                      ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-xs font-medium text-foreground">小组名称（可选）</span>
                  <Input
                    value={squadName}
                    onChange={(e) => setSquadName(e.target.value)}
                    placeholder="如：发布前排障专项组"
                    className="h-8 text-xs"
                  />
                </label>
              </div>
              <div className="space-y-1">
                <span className="text-xs font-medium text-foreground">
                  勾选协作成员
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {roleOptions
                    .filter((r) => r.id !== leaderId)
                    .map((role) => {
                      const active = collaboratorIds.includes(role.id);
                      return (
                        <button
                          key={role.id}
                          type="button"
                          onClick={() => toggleCollaborator(role.id)}
                          className="focus:outline-none"
                        >
                          <Badge
                            variant={active ? "default" : "outline"}
                            className="cursor-pointer px-2 py-0.5 text-[11px]"
                          >
                            {(role.label.split("·")[0] ?? role.label).trim()} (@{role.id})
                          </Badge>
                        </button>
                      );
                    })}
                </div>
              </div>
            </div>
          )}

          <label className="block space-y-1">
            <span className="text-xs font-medium text-foreground">交接摘要与指令</span>
            <Textarea
              value={brief}
              onChange={(e) => setBrief(e.target.value)}
              rows={5}
              aria-label="交接摘要与指令"
              className="resize-y text-xs leading-relaxed"
            />
          </label>
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
          >
            取消
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!brief.trim()}
            onClick={handleConfirm}
          >
            {mode === "single" ? "确认转交" : "拉起小组并交接"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EchoHandoffDialogWithQuery(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  seedMessages: readonly HandoffSeedMessage[];
  fallbackTitle?: string;
}) {
  const { agents } = useAgents();
  return <EchoHandoffDialogContent {...props} agents={agents} />;
}

export function EchoHandoffDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  seedMessages: readonly HandoffSeedMessage[];
  fallbackTitle?: string;
}) {
  const queryClient = useContext(QueryClientContext);
  if (!queryClient) {
    return <EchoHandoffDialogContent {...props} agents={[]} />;
  }
  return <EchoHandoffDialogWithQuery {...props} />;
}
