import { PlayIcon, PlusIcon, Trash2Icon, ZapIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  deleteProactiveRule,
  emitProactiveEvent,
  listProactiveRules,
  patchProactiveRule,
  upsertProactiveRule,
  type ProactiveAutonomyLevel,
  type ProactiveEventSource,
  type ProactiveRule,
} from "@/core/assistant/proactive-events-api";

const SOURCES: ReadonlyArray<{ id: ProactiveEventSource; label: string }> = [
  { id: "time", label: "时间" },
  { id: "file", label: "文件" },
  { id: "mail", label: "邮件" },
  { id: "project", label: "项目" },
  { id: "device", label: "设备" },
  { id: "schedule", label: "日程" },
  { id: "environment", label: "环境" },
];

const LEVELS: ReadonlyArray<{ id: ProactiveAutonomyLevel; label: string }> = [
  { id: "A0", label: "A0 被动回答" },
  { id: "A1", label: "A1 主动提醒" },
  { id: "A2", label: "A2 备方案待确认" },
  { id: "A3", label: "A3 授权自动执行" },
  { id: "A4", label: "A4 长期自主职责" },
];

const SOURCE_LABELS = new Map<string, string>(SOURCES.map((s) => [s.id, s.label]));

export function ProactiveAutonomyCard() {
  const [rules, setRules] = useState<ProactiveRule[]>([]);
  const [title, setTitle] = useState("");
  const [source, setSource] = useState<ProactiveEventSource>("file");
  const [level, setLevel] = useState<ProactiveAutonomyLevel>("A2");
  const [lastOutcome, setLastOutcome] = useState<string>("");
  const [submitting, setSubmitting] = useState(false);

  const loadRules = async () => {
    setRules(await listProactiveRules());
  };

  useEffect(() => {
    void loadRules();
  }, []);

  const handleCreate = async () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      toast.error("请输入规则名称");
      return;
    }
    setSubmitting(true);
    const created = await upsertProactiveRule({
      title: cleanTitle,
      source,
      autonomy_level: level,
      cooldown_seconds: 0,
    });
    setSubmitting(false);
    if (!created) {
      toast.error("创建主动规则失败");
      return;
    }
    setTitle("");
    setRules((prev) => [created, ...prev.filter((r) => r.id !== created.id)]);
    toast.success(`已创建 ${created.autonomy_level} 主动规则`);
  };

  const handlePatchLevel = async (rule: ProactiveRule, nextLevel: ProactiveAutonomyLevel) => {
    const updated = await patchProactiveRule(rule.id, { autonomy_level: nextLevel });
    if (!updated) {
      toast.error("更新自主权等级失败");
      return;
    }
    setRules((prev) => prev.map((r) => (r.id === rule.id ? updated : r)));
  };

  const handleTogglePaused = async (rule: ProactiveRule, nextPaused: boolean) => {
    const updated = await patchProactiveRule(rule.id, { paused: nextPaused });
    if (!updated) {
      toast.error("更新规则状态失败");
      return;
    }
    setRules((prev) => prev.map((r) => (r.id === rule.id ? updated : r)));
  };

  const handleDelete = async (ruleId: string) => {
    const ok = await deleteProactiveRule(ruleId);
    if (!ok) {
      toast.error("删除规则失败");
      return;
    }
    setRules((prev) => prev.filter((r) => r.id !== ruleId));
  };

  const handleSimulate = async (rule: ProactiveRule) => {
    const res = await emitProactiveEvent({
      source: rule.source,
      title: `模拟事件：${rule.title}`,
      fingerprint: `sim-${Date.now()}`,
    });
    if (!res) {
      toast.error("模拟触发失败");
      return;
    }
    const firstAction = res.actions[0];
    const firstSuppressed = res.suppressed[0];
    const summary = firstAction
      ? `${rule.title} → ${firstAction.action}${firstAction.verified ? "（已验证）" : ""}`
      : firstSuppressed
        ? `${rule.title} → 已抑制（${firstSuppressed.reason}）`
        : `${rule.title} → 未命中规则`;
    setLastOutcome(summary);
    toast.success(summary);
  };

  return (
    <section
      className="space-y-4 rounded-lg border bg-card p-5"
      data-testid="proactive-autonomy-card"
    >
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <ZapIcon className="size-4 text-primary" />
          <h3 className="text-sm font-medium">主动服务与自主权等级 (A0–A4)</h3>
        </div>
        <p className="text-xs text-muted-foreground">
          为每类事件分别授权自主权边界，可随时切换等级或一键暂停。
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="例如：NAS 新资料自动归档"
          aria-label="主动规则名称"
          className="min-w-[180px] flex-1"
        />
        <select
          aria-label="事件源"
          value={source}
          onChange={(e) => {
            const match = SOURCES.find((s) => s.id === e.target.value);
            if (match) setSource(match.id);
          }}
          className="h-9 rounded-md border border-input bg-background px-2 text-xs"
        >
          {SOURCES.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
        <select
          aria-label="自主权等级"
          value={level}
          onChange={(e) => {
            const match = LEVELS.find((l) => l.id === e.target.value);
            if (match) setLevel(match.id);
          }}
          className="h-9 rounded-md border border-input bg-background px-2 text-xs"
        >
          {LEVELS.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>
        <Button
          type="button"
          size="sm"
          disabled={submitting}
          onClick={() => void handleCreate()}
          data-testid="btn-create-proactive-rule"
        >
          <PlusIcon className="mr-1 size-3.5" />
          添加规则
        </Button>
      </div>

      {lastOutcome ? (
        <div
          className="rounded-md border border-primary/30 bg-primary/5 px-3 py-1.5 text-xs text-foreground"
          role="status"
          data-testid="proactive-last-outcome"
        >
          最近触发结果：{lastOutcome}
        </div>
      ) : null}

      {rules.length > 0 ? (
        <div className="space-y-2 border-t pt-3">
          {rules.map((rule) => (
            <div
              key={rule.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 bg-background/50 px-3 py-2"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="truncate text-xs font-medium">{rule.title}</span>
                  <Badge variant="outline" className="text-micro font-normal">
                    {SOURCE_LABELS.get(rule.source) ?? rule.source}
                  </Badge>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label={`${rule.title} 自主权`}
                  value={rule.autonomy_level}
                  onChange={(e) => {
                    const match = LEVELS.find((l) => l.id === e.target.value);
                    if (match) void handlePatchLevel(rule, match.id);
                  }}
                  className="h-7 rounded border border-input bg-background px-1.5 text-micro"
                >
                  {LEVELS.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.label}
                    </option>
                  ))}
                </select>
                <Switch
                  aria-label={`${rule.title} 启用状态`}
                  checked={!rule.paused}
                  onCheckedChange={(checked) => void handleTogglePaused(rule, !checked)}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 text-micro"
                  onClick={() => void handleSimulate(rule)}
                >
                  <PlayIcon className="mr-1 size-3" />
                  模拟触发
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 px-1.5 text-muted-foreground hover:text-destructive"
                  aria-label={`删除 ${rule.title}`}
                  onClick={() => void handleDelete(rule.id)}
                >
                  <Trash2Icon className="size-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      ) : null}
    </section>
  );
}
