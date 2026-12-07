import { useEffect, useMemo, useState } from "react";
import { FolderOpenIcon, Loader2Icon } from "lucide-react";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useEngines } from "@/core/engines/api";
import { useProjects } from "@/core/projects/hooks";
import { pickLocalDirectory } from "@/core/workspace/pick-local-directory";
import {
  BUILTIN_AUTOMATION_ENGINES,
  buildCronExpression,
  createAutomation,
  updateAutomation,
  type AgentAutomation,
  type AgentAutomationPreset,
  type SandboxMode,
  type ScheduleKind,
} from "@/core/automation/agent-automations-api";
import { serviceErrorMessage } from "@/core/utils/service-error";

interface AgentAutomationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editing?: AgentAutomation | null;
  preset?: AgentAutomationPreset | null;
  onSaved?: () => void;
}

function projectWorkspacePath(project: object): string {
  for (const key of ["workspace_path", "root_path", "path"] as const) {
    if (key in project) {
      const value = Reflect.get(project, key);
      if (typeof value === "string" && value.trim()) {
        return value.trim();
      }
    }
  }
  return "";
}

function parseInitialSchedule(
  kind: ScheduleKind,
  cronExpression: string,
): { intervalHours: number; time: string; weekday: string } {
  const parts = cronExpression.trim().split(/\s+/);
  if (parts.length === 5) {
    const [minute = "0", hour = "9", , , weekday = "1"] = parts;
    if (hour.startsWith("*/")) {
      return {
        intervalHours: Math.max(1, Number.parseInt(hour.slice(2), 10) || 4),
        time: "09:00",
        weekday: "1",
      };
    }
    return {
      intervalHours: 4,
      time: `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`,
      weekday: /^[0-6]$/.test(weekday) ? weekday : "1",
    };
  }
  return {
    intervalHours: kind === "interval" ? 4 : 4,
    time: "09:00",
    weekday: "1",
  };
}

export function AgentAutomationDialog({
  open,
  onOpenChange,
  editing,
  preset,
  onSaved,
}: AgentAutomationDialogProps) {
  const { data: enginesData } = useEngines(open);
  const { data: projectsData } = useProjects(open);

  const [name, setName] = useState("");
  const [prompt, setPrompt] = useState("");
  const [cwd, setCwd] = useState("");
  const [pickingCwd, setPickingCwd] = useState(false);
  const [useWorktree, setUseWorktree] = useState(false);
  const [executionEngine, setExecutionEngine] = useState("auto");
  const [model, setModel] = useState("");
  const [sandboxMode, setSandboxMode] = useState<SandboxMode>("workspaceWrite");
  const [scheduleKind, setScheduleKind] = useState<ScheduleKind>("daily");
  const [intervalHours, setIntervalHours] = useState(4);
  const [time, setTime] = useState("09:00");
  const [weekday, setWeekday] = useState("1");
  const [customCron, setCustomCron] = useState("0 9 * * *");
  const [enabled, setEnabled] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const timezone = useMemo(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Shanghai",
    [],
  );

  useEffect(() => {
    if (!open) return;
    if (editing) {
      const parsed = parseInitialSchedule(
        editing.schedule_kind,
        editing.cron_expression,
      );
      setName(editing.name);
      setPrompt(editing.prompt);
      setCwd(editing.cwd);
      setUseWorktree(editing.use_worktree);
      setExecutionEngine(editing.execution_engine || "auto");
      setModel(editing.model || "");
      setSandboxMode(editing.sandbox_mode || "workspaceWrite");
      setScheduleKind(editing.schedule_kind || "daily");
      setIntervalHours(parsed.intervalHours);
      setTime(parsed.time);
      setWeekday(parsed.weekday);
      setCustomCron(editing.cron_expression || "0 9 * * *");
      setEnabled(editing.enabled);
      return;
    }
    if (preset) {
      const parsed = parseInitialSchedule(
        preset.schedule_kind,
        preset.cron_expression,
      );
      setName(preset.title);
      setPrompt(preset.prompt);
      setCwd("");
      setUseWorktree(preset.use_worktree);
      setExecutionEngine("auto");
      setModel("");
      setSandboxMode(preset.sandbox_mode);
      setScheduleKind(preset.schedule_kind);
      setIntervalHours(parsed.intervalHours);
      setTime(parsed.time);
      setWeekday(parsed.weekday);
      setCustomCron(preset.cron_expression);
      setEnabled(true);
      return;
    }
    setName("");
    setPrompt("");
    setCwd("");
    setUseWorktree(false);
    setExecutionEngine("auto");
    setModel("");
    setSandboxMode("workspaceWrite");
    setScheduleKind("daily");
    setIntervalHours(4);
    setTime("09:00");
    setWeekday("1");
    setCustomCron("0 9 * * *");
    setEnabled(true);
  }, [editing, open, preset]);

  const projectPaths = useMemo(() => {
    const rows: { id: string; name: string; path: string }[] = [];
    for (const project of projectsData ?? []) {
      const path = projectWorkspacePath(project);
      if (path) {
        rows.push({ id: project.id, name: project.name, path });
      }
    }
    return rows;
  }, [projectsData]);

  const engineOptions = useMemo(() => {
    const installedIds = new Set(
      (enginesData?.engines ?? [])
        .filter((e) => e.state !== "not_installed")
        .map((e) => e.id),
    );
    return BUILTIN_AUTOMATION_ENGINES.map((item) => ({
      ...item,
      installed:
        item.id === "auto" || item.id === "echo" || installedIds.has(item.id),
    }));
  }, [enginesData]);

  const resolvedCron = buildCronExpression(scheduleKind, {
    intervalHours,
    time,
    weekday,
    customCron,
  });

  const handleSave = async () => {
    if (!name.trim()) {
      toast.error("请输入自动化名称");
      return;
    }
    if (!prompt.trim()) {
      toast.error("请输入要定时执行的 Agent 指令");
      return;
    }
    setSubmitting(true);
    try {
      const payload = {
        name: name.trim(),
        prompt: prompt.trim(),
        cwd: cwd.trim(),
        use_worktree: Boolean(cwd.trim()) && useWorktree,
        execution_engine: executionEngine,
        model: model.trim(),
        sandbox_mode: sandboxMode,
        schedule_kind: scheduleKind,
        cron_expression: resolvedCron,
        timezone,
        enabled,
      };
      if (editing) {
        await updateAutomation(editing.id, payload);
        toast.success("已更新 Agent 自动化");
      } else {
        await createAutomation(payload);
        toast.success("已创建 Agent 自动化");
      }
      onSaved?.();
      onOpenChange(false);
    } catch (error) {
      toast.error(serviceErrorMessage(error));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto gap-4 rounded-lg p-6 sm:max-w-[540px]">
        <DialogHeader className="gap-1 text-left">
          <DialogTitle className="text-base">
            {editing ? "编辑 Agent 自动化" : "新建 Agent 自动化"}
          </DialogTitle>
          <DialogDescription className="text-xs leading-5">
            按设定频率在后台自动拉起独立 Agent 会话执行指令，并将结果与代码改动汇总到收件箱。
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="auto-name" className="text-xs font-medium">
              任务名称
            </Label>
            <Input
              id="auto-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：每日代码巡检与测试"
              className="text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="auto-prompt" className="text-xs font-medium">
              执行指令（Prompt）
            </Label>
            <Textarea
              id="auto-prompt"
              rows={4}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="描述每次触发时希望 Agent 完成的具体工作，例如检查测试、汇总 Git 改动、定位风险…"
              className="text-sm"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="auto-cwd" className="text-xs font-medium">
              项目工作目录（可选）
            </Label>
            <div className="flex items-center gap-2">
              <Input
                id="auto-cwd"
                value={cwd}
                onChange={(e) => setCwd(e.target.value)}
                placeholder="留空则使用默认隔离工作区，或点击右侧选择本机目录"
                className="flex-1 font-mono text-xs"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pickingCwd}
                aria-label="选择文件夹"
                onClick={async () => {
                  if (pickingCwd) return;
                  setPickingCwd(true);
                  try {
                    const picked = await pickLocalDirectory(cwd);
                    if (picked) setCwd(picked);
                  } catch (err) {
                    toast.error(serviceErrorMessage(err));
                  } finally {
                    setPickingCwd(false);
                  }
                }}
              >
                {pickingCwd ? (
                  <Loader2Icon className="size-3.5 animate-spin" />
                ) : (
                  <FolderOpenIcon className="size-3.5" />
                )}
                <span>选择文件夹</span>
              </Button>
            </div>
            {projectPaths.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {projectPaths.slice(0, 4).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setCwd(p.path)}
                    className="rounded-md border border-border px-2 py-0.5 text-xs text-muted-foreground hover:bg-muted"
                  >
                    {p.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between rounded-md border border-border px-3 py-2">
            <div>
              <div className="text-xs font-medium">使用独立 Git Worktree 沙箱</div>
              <div className="text-xs text-muted-foreground">
                为每次运行创建独立分支和目录，不污染当前工作树（需填写 Git 仓库目录）
              </div>
            </div>
            <Switch
              aria-label="使用独立 Git Worktree 沙箱"
              checked={Boolean(cwd.trim()) && useWorktree}
              disabled={!cwd.trim()}
              onCheckedChange={setUseWorktree}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label className="text-xs font-medium">执行引擎</Label>
              <Select
                value={executionEngine}
                onValueChange={setExecutionEngine}
              >
                <SelectTrigger aria-label="执行引擎" className="text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {engineOptions.map((opt) => (
                    <SelectItem key={opt.id} value={opt.id}>
                      {opt.label}
                      {opt.installed ? "" : "（未安装）"}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-medium">沙箱写入权限</Label>
              <Select
                value={sandboxMode}
                onValueChange={(value) => {
                  if (value === "workspaceWrite" || value === "readOnly") {
                    setSandboxMode(value);
                  }
                }}
              >
                <SelectTrigger aria-label="沙箱写入权限" className="text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="workspaceWrite">工作区可写</SelectItem>
                  <SelectItem value="readOnly">只读巡检</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="auto-model" className="text-xs font-medium">
              指定模型（可选）
            </Label>
            <Input
              id="auto-model"
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="留空沿用所选引擎默认模型"
              className="font-mono text-xs"
            />
          </div>

          <div className="space-y-2 rounded-md border border-border p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium">调度频率</span>
              <span className="font-mono text-xs text-muted-foreground">
                {resolvedCron} · {timezone}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <Select
                value={scheduleKind}
                onValueChange={(value) => {
                  if (
                    value === "daily" ||
                    value === "weekly" ||
                    value === "interval" ||
                    value === "cron"
                  ) {
                    setScheduleKind(value);
                  }
                }}
              >
                <SelectTrigger aria-label="调度频率" className="text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="daily">每天定时</SelectItem>
                  <SelectItem value="weekly">每周定时</SelectItem>
                  <SelectItem value="interval">每隔 N 小时</SelectItem>
                  <SelectItem value="cron">自定义 Cron</SelectItem>
                </SelectContent>
              </Select>

              {scheduleKind === "interval" ? (
                <Input
                  type="number"
                  min={1}
                  max={23}
                  aria-label="间隔小时"
                  value={intervalHours}
                  onChange={(e) =>
                    setIntervalHours(
                      Math.max(1, Math.min(23, Number(e.target.value) || 1)),
                    )
                  }
                  className="text-xs"
                />
              ) : scheduleKind === "cron" ? (
                <Input
                  aria-label="Cron 表达式"
                  value={customCron}
                  onChange={(e) => setCustomCron(e.target.value)}
                  placeholder="0 9 * * *"
                  className="font-mono text-xs"
                />
              ) : (
                <Input
                  type="time"
                  aria-label="触发时间"
                  value={time}
                  onChange={(e) => setTime(e.target.value)}
                  className="text-xs"
                />
              )}
            </div>

            {scheduleKind === "weekly" && (
              <Select value={weekday} onValueChange={setWeekday}>
                <SelectTrigger aria-label="每周几" className="text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">周一</SelectItem>
                  <SelectItem value="2">周二</SelectItem>
                  <SelectItem value="3">周三</SelectItem>
                  <SelectItem value="4">周四</SelectItem>
                  <SelectItem value="5">周五</SelectItem>
                  <SelectItem value="6">周六</SelectItem>
                  <SelectItem value="0">周日</SelectItem>
                </SelectContent>
              </Select>
            )}
          </div>
        </div>

        <DialogFooter className="gap-2 pt-2">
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
            disabled={submitting}
            onClick={() => void handleSave()}
          >
            {submitting && <Loader2Icon className="mr-1.5 size-3.5 animate-spin" />}
            {editing ? "保存修改" : "创建自动化"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
