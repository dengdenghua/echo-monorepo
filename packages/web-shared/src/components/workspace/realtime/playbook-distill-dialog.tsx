import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { ClockIcon, SparklesIcon, Wand2Icon } from "lucide-react";
import { toast } from "sonner";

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
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { DiffEntry } from "@/components/workspace/agent-workbench-utils";
import type { ComposerImageInjectionDetail } from "@/components/workspace/chat-input-box/helpers";
import {
  createAutomation,
  type ScheduleKind,
} from "@/core/automation/agent-automations-api";
import { useI18n } from "@/core/i18n/hooks";

const CADENCE_OPTIONS = [
  {
    id: "daily-morning",
    labelZh: "每天 09:00",
    labelEn: "Daily 09:00",
    scheduleKind: "daily" as ScheduleKind,
    cron: "0 9 * * *",
  },
  {
    id: "weekly-monday",
    labelZh: "每周一 09:00",
    labelEn: "Weekly Mon 09:00",
    scheduleKind: "weekly" as ScheduleKind,
    cron: "0 9 * * 1",
  },
  {
    id: "weekly-friday",
    labelZh: "每周五 17:00",
    labelEn: "Weekly Fri 17:00",
    scheduleKind: "weekly" as ScheduleKind,
    cron: "0 17 * * 5",
  },
] as const;

export function PlaybookDistillDialog({
  open,
  onOpenChange,
  entries,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  entries: DiffEntry[];
}) {
  const { locale } = useI18n();
  const isZh = locale.toLowerCase().startsWith("zh");
  const navigate = useNavigate();

  const deliverableNames = entries
    .map((e) => e.path || e.title)
    .filter(Boolean)
    .slice(0, 5);
  const defaultTitle = deliverableNames[0]
    ? deliverableNames[0].split(/[\\/]/).pop() || deliverableNames[0]
    : isZh
      ? "我的自动流程"
      : "Automated Workflow";

  const [name, setName] = useState(() =>
    isZh ? `定期执行 · ${defaultTitle}` : `Recurring · ${defaultTitle}`,
  );
  const [cadenceId, setCadenceId] = useState<string>(CADENCE_OPTIONS[0].id);
  const [savingAutomation, setSavingAutomation] = useState(false);

  const selectedCadence =
    CADENCE_OPTIONS.find((item) => item.id === cadenceId) ?? CADENCE_OPTIONS[0];

  const distilledPrompt = isZh
    ? `复刻本次任务产出的标准流程，自动汇总最新进展并更新成果文件（参考产物：${deliverableNames.join("、") || "当前工作成果"}）。`
    : `Repeat this completed workflow and update deliverables (${deliverableNames.join(", ") || "latest outputs"}).`;

  const handleSaveAutomation = async () => {
    if (!name.trim()) return;
    setSavingAutomation(true);
    try {
      await createAutomation({
        name: name.trim(),
        prompt: distilledPrompt,
        cwd: "",
        use_worktree: false,
        execution_engine: "echo",
        model: "",
        sandbox_mode: "readOnly",
        schedule_kind: selectedCadence.scheduleKind,
        cron_expression: selectedCadence.cron,
        timezone:
          Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai",
        enabled: true,
      });
      toast.success(
        isZh
          ? `已沉淀为自动任务「${name.trim()}」`
          : `Saved automation "${name.trim()}"`,
      );
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingAutomation(false);
    }
  };

  const handleCreateSkill = () => {
    const skillPrompt = isZh
      ? `请把刚才完成的工作沉淀为一个可复用 Skill（名称建议：${name.trim()}），参考本次产物：${deliverableNames.join("、") || "对话产物"}，明确触发场景、输入参数与执行步骤：`
      : `Distill this completed workflow into a reusable Skill named "${name.trim()}" referencing ${deliverableNames.join(", ") || "recent deliverables"}:`;
    onOpenChange(false);
    void navigate("/workspace/realtime/new?mode=skill");
    window.setTimeout(() => {
      const detail: ComposerImageInjectionDetail = { text: skillPrompt };
      window.dispatchEvent(
        new CustomEvent("echo:inject-composer-images", { detail }),
      );
    }, 80);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <SparklesIcon className="size-4 text-primary" aria-hidden="true" />
            {isZh ? "沉淀为可复用流程" : "Distill into Reusable Playbook"}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {isZh
              ? "把本次成功交付一键保存为定时自动任务，或提炼成后续随时调用的 Skill。"
              : "Turn this completed result into a recurring automation or reusable skill."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-1">
          <div className="space-y-1">
            <Label htmlFor="playbook-name" className="text-xs">
              {isZh ? "流程 / 技能名称" : "Playbook / Skill name"}
            </Label>
            <Input
              id="playbook-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="playbook-cadence" className="text-xs">
              {isZh ? "定时巡检频率" : "Automation schedule"}
            </Label>
            <Select value={cadenceId} onValueChange={setCadenceId}>
              <SelectTrigger id="playbook-cadence">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CADENCE_OPTIONS.map((option) => (
                  <SelectItem key={option.id} value={option.id}>
                    {isZh ? option.labelZh : option.labelEn}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {deliverableNames.length > 0 ? (
            <div className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">
                {isZh ? "关联成果：" : "Outputs: "}
              </span>
              {deliverableNames.join(" · ")}
            </div>
          ) : null}
        </div>

        <DialogFooter className="flex-col gap-2 sm:flex-row sm:justify-between">
          <Button
            type="button"
            variant="outline"
            onClick={handleCreateSkill}
            className="gap-1.5"
          >
            <Wand2Icon className="size-3.5" aria-hidden="true" />
            {isZh ? "提炼为 Skill" : "Create Skill"}
          </Button>
          <Button
            type="button"
            disabled={savingAutomation || !name.trim()}
            onClick={() => void handleSaveAutomation()}
            className="gap-1.5"
          >
            <ClockIcon className="size-3.5" aria-hidden="true" />
            {savingAutomation
              ? isZh
                ? "保存中…"
                : "Saving…"
              : isZh
                ? "存为定时任务"
                : "Save Automation"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
