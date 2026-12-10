import { useEffect, useState } from "react";
import {
  CheckIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  ShieldCheckIcon,
  SparklesIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  useApplySentinelPreset,
  useAssistantDuties,
  useAssistantPrivacy,
  useDeleteDuty,
  useDeleteMemoryFact,
  usePatchDuty,
  useResolveBriefing,
  useRunDutyNow,
  useToggleAssistantPause,
  useUpdateJobDescription,
  useUpsertDuty,
  type ApprovalPolicyMode,
  type AssistantBriefingItem,
  type SentinelPreset,
} from "@/core/assistant/control";
import { cn } from "@/lib/utils";

import {
  AssistantPushPanel,
  useBriefingWebNotifications,
} from "./assistant-push-panel";
import { AssistantTeachRecorder } from "./assistant-teach-recorder";

export function AssistantGlobalPauseBar({ open }: { open: boolean }) {
  const duties = useAssistantDuties(open);
  const togglePause = useToggleAssistantPause();
  if (!duties.data) return null;

  const paused = duties.data.global_paused;
  return (
    <div
      data-testid="assistant-global-pause-bar"
      className={cn(
        "mx-4 mb-2 flex shrink-0 items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs",
        paused
          ? "border-amber-500/40 bg-amber-500/10 text-foreground"
          : "border-border bg-muted/20 text-muted-foreground",
      )}
    >
      <div className="min-w-0">
        <p className="font-medium text-foreground">
          {paused ? "助理后台自动化已全局暂停" : "助理后台守护运行中"}
        </p>
        <p className="truncate text-[11px] text-muted-foreground">
          {paused
            ? "定时职责与主动动作已冻结"
            : `${duties.data.duties.filter((d) => d.enabled && !d.paused).length} 项职责活跃`}
        </p>
      </div>
      <Button
        variant={paused ? "default" : "outline"}
        size="sm"
        disabled={togglePause.isPending}
        onClick={() => togglePause.mutate(!paused)}
      >
        {paused ? (
          <>
            <PlayIcon className="size-3.5" aria-hidden="true" />
            恢复运行
          </>
        ) : (
          <>
            <PauseIcon className="size-3.5" aria-hidden="true" />
            一键暂停
          </>
        )}
      </Button>
    </div>
  );
}

export function AssistantBriefingStrip({ open }: { open: boolean }) {
  const duties = useAssistantDuties(open);
  const resolve = useResolveBriefing();
  const items = duties.data?.briefing_items ?? [];
  useBriefingWebNotifications(items);
  const unread = items.filter((item) => item.status === "unread");
  if (unread.length === 0) return null;

  return (
    <div className="mx-4 mb-2 shrink-0 space-y-1.5">
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
        <SparklesIcon className="size-3.5" aria-hidden="true" />
        主动简报与待批草稿 ({unread.length})
      </div>
      <ul className="space-y-1.5">
        {unread.slice(0, 3).map((item) => (
          <BriefingCard
            key={item.id}
            item={item}
            pending={resolve.isPending}
            onResolve={(status, draftOverride) =>
              resolve.mutate(
                draftOverride
                  ? { itemId: item.id, status, send_now: true, draft_override: draftOverride }
                  : { itemId: item.id, status },
              )
            }
          />
        ))}
      </ul>
    </div>
  );
}

function BriefingCard({
  item,
  pending,
  onResolve,
}: {
  item: AssistantBriefingItem;
  pending: boolean;
  onResolve: (
    status: "approved" | "dismissed",
    draftOverride?: Record<string, unknown>,
  ) => void;
}) {
  const payload = item.action_payload ?? {};
  const isDraft = item.kind === "email_draft" && item.action_payload != null;
  const [editingDraft, setEditingDraft] = useState(false);
  const [draftTo, setDraftTo] = useState(() => String(payload.to ?? ""));
  const [draftSubject, setDraftSubject] = useState(() => String(payload.subject ?? ""));
  const [draftBody, setDraftBody] = useState(() => String(payload.body ?? ""));

  return (
    <li className="space-y-2 rounded-lg border border-border bg-muted/20 p-2.5 text-xs">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <Badge variant="outline" className="text-[10px]">
              {item.kind === "email_draft" ? "邮件草稿" : "主动简报"}
            </Badge>
            <span className="truncate font-medium">{item.title}</span>
          </div>
          <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">
            {item.summary}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {isDraft && (
            <Button
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-[11px]"
              onClick={() => setEditingDraft((v) => !v)}
            >
              {editingDraft ? "收起草稿" : "编辑草稿"}
            </Button>
          )}
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={`批准 ${item.title}`}
            disabled={pending}
            onClick={() =>
              onResolve(
                "approved",
                editingDraft
                  ? { to: draftTo, subject: draftSubject, body: draftBody }
                  : undefined,
              )
            }
          >
            <CheckIcon className="size-3.5" aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={`忽略 ${item.title}`}
            disabled={pending}
            onClick={() => onResolve("dismissed")}
          >
            <XIcon className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      </div>

      {isDraft && editingDraft && (
        <div className="space-y-1.5 rounded-md border border-border bg-background/80 p-2">
          <Input
            aria-label={`草稿收件人 ${item.title}`}
            placeholder="收件人邮箱"
            value={draftTo}
            onChange={(e) => setDraftTo(e.target.value)}
            className="h-7 text-xs"
          />
          <Input
            aria-label={`草稿主题 ${item.title}`}
            placeholder="邮件主题"
            value={draftSubject}
            onChange={(e) => setDraftSubject(e.target.value)}
            className="h-7 text-xs"
          />
          <Textarea
            aria-label={`草稿正文 ${item.title}`}
            value={draftBody}
            onChange={(e) => setDraftBody(e.target.value)}
            className="min-h-16 text-xs"
          />
          <div className="flex justify-end">
            <Button
              size="sm"
              disabled={pending}
              onClick={() =>
                onResolve("approved", {
                  to: draftTo,
                  subject: draftSubject,
                  body: draftBody,
                })
              }
            >
              批准并发送
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}

export function AssistantDutiesAndTeachView({ open }: { open: boolean }) {
  const duties = useAssistantDuties(open);
  const saveJobDesc = useUpdateJobDescription();
  const upsertDuty = useUpsertDuty();
  const patchDuty = usePatchDuty();
  const runDutyNow = useRunDutyNow();
  const deleteDuty = useDeleteDuty();

  const [jobDesc, setJobDesc] = useState("");
  const [dutyTitle, setDutyTitle] = useState("");
  const [dutyInstr, setDutyInstr] = useState("");

  useEffect(() => {
    if (duties.data) {
      setJobDesc(duties.data.job_description);
    }
  }, [duties.data]);

  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3 text-xs">
      <section className="space-y-2 rounded-xl border border-border p-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-medium">岗位说明书 (Job Description)</h3>
          <Button
            size="sm"
            variant="outline"
            disabled={saveJobDesc.isPending}
            onClick={() => saveJobDesc.mutate(jobDesc)}
          >
            保存说明书
          </Button>
        </div>
        <Textarea
          aria-label="助理岗位说明书"
          placeholder="例如：每天 9 点整理重要未读邮件并起草回复；对外发送与下单前必须经我批准。"
          value={jobDesc}
          onChange={(e) => setJobDesc(e.target.value)}
          className="min-h-16 text-xs"
        />
      </section>

      <section className="space-y-2 rounded-xl border border-border p-3">
        <h3 className="font-medium">长期职责 ({duties.data?.duties.length ?? 0})</h3>
        <div className="space-y-1.5">
          <Input
            aria-label="新增职责标题"
            placeholder="职责标题（如：每日邮件与 PR 早报）"
            value={dutyTitle}
            onChange={(e) => setDutyTitle(e.target.value)}
            className="h-8 text-xs"
          />
          <div className="flex gap-1.5">
            <Input
              aria-label="新增职责指令"
              placeholder="执行指令（含外发先草稿审批边界）"
              value={dutyInstr}
              onChange={(e) => setDutyInstr(e.target.value)}
              className="h-8 text-xs"
            />
            <Button
              size="sm"
              disabled={!dutyTitle.trim() || !dutyInstr.trim() || upsertDuty.isPending}
              onClick={() => {
                upsertDuty.mutate(
                  {
                    title: dutyTitle.trim(),
                    instruction: dutyInstr.trim(),
                    approval_policy: "draft_for_approval" as ApprovalPolicyMode,
                  },
                  {
                    onSuccess: () => {
                      setDutyTitle("");
                      setDutyInstr("");
                    },
                  },
                );
              }}
            >
              <PlusIcon className="size-3.5" aria-hidden="true" />
              添加
            </Button>
          </div>
        </div>
        <ul className="space-y-1.5">
          {(duties.data?.duties ?? []).map((duty) => (
            <li
              key={duty.id}
              className="flex items-start justify-between gap-2 rounded-lg border border-border bg-muted/20 p-2"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="font-medium">{duty.title}</span>
                  <Badge variant="outline" className="text-[10px]">
                    {duty.paused ? "已暂停" : duty.approval_policy}
                  </Badge>
                  <Badge variant="secondary" className="font-mono text-[10px]">
                    Cron: {duty.schedule}
                  </Badge>
                </div>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {duty.instruction}
                </p>
                {duty.last_run_at && (
                  <p className="mt-0.5 text-[10px] text-muted-foreground">
                    最近试跑: {duty.last_run_at}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 gap-1">
                <Button
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-[11px]"
                  aria-label={`立即运行 ${duty.title}`}
                  disabled={runDutyNow.isPending}
                  onClick={() => runDutyNow.mutate(duty.id)}
                >
                  立即运行
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={duty.paused ? `恢复 ${duty.title}` : `暂停 ${duty.title}`}
                  onClick={() =>
                    patchDuty.mutate({ dutyId: duty.id, patch: { paused: !duty.paused } })
                  }
                >
                  {duty.paused ? <PlayIcon className="size-3.5" /> : <PauseIcon className="size-3.5" />}
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`删除 ${duty.title}`}
                  onClick={() => deleteDuty.mutate(duty.id)}
                >
                  <Trash2Icon className="size-3.5" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <AssistantTeachRecorder open={open} />
    </div>
  );
}

export function AssistantPrivacyCenterView({ open }: { open: boolean }) {
  const privacy = useAssistantPrivacy(open);
  const deleteFact = useDeleteMemoryFact();
  const applyPreset = useApplySentinelPreset();
  const currentPreset = privacy.data?.sentinel.preset ?? "manual_all";

  const presets: Array<{ id: SentinelPreset; label: string; hint: string }> = [
    { id: "strict_sentinel", label: "严格 Sentinel", hint: "只读自动放行，写/执行/外发需审批" },
    { id: "balanced", label: "平衡模式", hint: "只读与本地改文件放行，Shell/浏览器审批" },
    { id: "manual_all", label: "逐项确认", hint: "清空自动放行规则，敏感动作逐次审批" },
  ];

  return (
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-3 text-xs">
      <section className="space-y-2 rounded-xl border border-border p-3">
        <div className="flex items-center gap-1.5 font-medium">
          <ShieldCheckIcon className="size-4" aria-hidden="true" />
          Sentinel 读写分离权限矩阵
          <Badge variant="outline" className="ml-auto text-[10px]">
            当前: {currentPreset}
          </Badge>
        </div>
        <div className="grid gap-1.5 sm:grid-cols-3">
          {presets.map((p) => (
            <Button
              key={p.id}
              variant={currentPreset === p.id ? "default" : "outline"}
              size="sm"
              className="h-auto flex-col items-start gap-0.5 py-2 text-left"
              disabled={applyPreset.isPending}
              onClick={() => applyPreset.mutate(p.id)}
            >
              <span className="font-medium">{p.label}</span>
              <span className="whitespace-normal text-[10px] opacity-80">{p.hint}</span>
            </Button>
          ))}
        </div>
      </section>

      <section className="space-y-2 rounded-xl border border-border p-3">
        <h3 className="font-medium">
          助理记忆透明审计 ({privacy.data?.facts.length ?? 0})
        </h3>
        {(privacy.data?.facts.length ?? 0) === 0 ? (
          <p className="text-muted-foreground">暂无持久化个人记忆条目。</p>
        ) : (
          <ul className="space-y-1.5">
            {(privacy.data?.facts ?? []).map((fact) => (
              <li
                key={fact.id}
                className="flex items-start justify-between gap-2 rounded-lg border border-border bg-muted/20 p-2"
              >
                <div className="min-w-0 flex-1">
                  <Badge variant="outline" className="mb-1 text-[10px]">
                    {fact.category}
                  </Badge>
                  <p className="break-words">{fact.content}</p>
                </div>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`删除记忆 ${fact.id}`}
                  disabled={deleteFact.isPending}
                  onClick={() => deleteFact.mutate(fact.id)}
                >
                  <Trash2Icon className="size-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <AssistantPushPanel open={open} />

      <section className="space-y-1.5 rounded-xl border border-border p-3">
        <h3 className="font-medium">
          Vault 零明文自动填表句柄 ({privacy.data?.vault.entry_count ?? 0})
        </h3>
        <p className="text-[11px] text-muted-foreground">
          在浏览器输入中使用{" "}
          <code className="rounded bg-muted px-1">{"{{vault:<id>.password}}"}</code>{" "}
          或{" "}
          <code className="rounded bg-muted px-1">{"vault://<id>"}</code>{" "}
          即可按域名白名单注入，密钥永不进入模型上下文。
        </p>
      </section>
    </div>
  );
}
