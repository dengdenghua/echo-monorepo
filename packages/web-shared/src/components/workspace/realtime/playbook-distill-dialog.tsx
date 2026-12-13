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
import { createAutomation } from "@/core/automation/agent-automations-api";
import { useI18n } from "@/core/i18n/hooks";
import { workspacePlaybookCopy } from "@/core/i18n/locales/workspace-playbook";

const CADENCE_OPTIONS = [
  {
    id: "daily-morning",
    labelKey: "dailyMorning",
    scheduleKind: "daily",
    cron: "0 9 * * *",
  },
  {
    id: "weekly-monday",
    labelKey: "weeklyMonday",
    scheduleKind: "weekly",
    cron: "0 9 * * 1",
  },
  {
    id: "weekly-friday",
    labelKey: "weeklyFriday",
    scheduleKind: "weekly",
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
  const labels = workspacePlaybookCopy(locale);
  const navigate = useNavigate();

  const deliverableNames = entries
    .map((e) => e.path || e.title)
    .filter(Boolean)
    .slice(0, 5);
  const defaultTitle = deliverableNames[0]
    ? deliverableNames[0].split(/[\\/]/).pop() || deliverableNames[0]
    : labels.playbookDefault;

  const [name, setName] = useState(() =>
    labels.playbookRecurring(defaultTitle),
  );
  const [cadenceId, setCadenceId] = useState<string>(CADENCE_OPTIONS[0].id);
  const [savingAutomation, setSavingAutomation] = useState(false);

  const selectedCadence =
    CADENCE_OPTIONS.find((item) => item.id === cadenceId) ?? CADENCE_OPTIONS[0];

  const distilledPrompt = labels.automationPrompt(deliverableNames);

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
        labels.automationSaved(name.trim()),
      );
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingAutomation(false);
    }
  };

  const handleCreateSkill = () => {
    const skillPrompt = labels.skillPrompt(name.trim(), deliverableNames);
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
            {labels.playbookTitle}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {labels.playbookDescription}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-1">
          <div className="space-y-1">
            <Label htmlFor="playbook-name" className="text-xs">
              {labels.playbookName}
            </Label>
            <Input
              id="playbook-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="playbook-cadence" className="text-xs">
              {labels.playbookSchedule}
            </Label>
            <Select value={cadenceId} onValueChange={setCadenceId}>
              <SelectTrigger id="playbook-cadence">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {CADENCE_OPTIONS.map((option) => (
                  <SelectItem key={option.id} value={option.id}>
                    {labels[option.labelKey]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {deliverableNames.length > 0 ? (
            <div className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">
                {labels.outputs}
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
            {labels.createSkill}
          </Button>
          <Button
            type="button"
            disabled={savingAutomation || !name.trim()}
            onClick={() => void handleSaveAutomation()}
            className="gap-1.5"
          >
            <ClockIcon className="size-3.5" aria-hidden="true" />
            {savingAutomation
              ? labels.savingAutomation
              : labels.saveAutomation}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
