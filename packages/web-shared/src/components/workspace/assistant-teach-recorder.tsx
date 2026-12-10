import { useState } from "react";
import {
  CircleDotIcon,
  DownloadIcon,
  EyeIcon,
  KeyRoundIcon,
  PlayIcon,
  PlusIcon,
  SquareIcon,
  Trash2Icon,
  VariableIcon,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  useAppendTeachStep,
  useApproveTaughtSkill,
  useDeleteTaughtSkill,
  useImportRelayRecording,
  useRemoveTeachStep,
  useReplayTaughtSkill,
  useStartTeachRecorder,
  useStopTeachRecorder,
  useTaughtSkills,
  useTeachRecorderSession,
  useUpdateTeachStep,
  type TeachRecordedStep,
} from "@/core/assistant/control";
import { cn } from "@/lib/utils";

const STEP_ACTIONS: Array<{ id: TeachRecordedStep["action"]; label: string }> = [
  { id: "navigate", label: "打开页面" },
  { id: "click", label: "点击元素" },
  { id: "type", label: "输入内容" },
  { id: "select", label: "选择项" },
  { id: "extract", label: "提取数据" },
  { id: "wait", label: "等待" },
];

export function AssistantTeachRecorder({ open }: { open: boolean }) {
  const recorder = useTeachRecorderSession(open);
  const startRec = useStartTeachRecorder();
  const appendStep = useAppendTeachStep();
  const updateStep = useUpdateTeachStep();
  const removeStep = useRemoveTeachStep();
  const stopRec = useStopTeachRecorder();
  const taught = useTaughtSkills(open);
  const approveSkill = useApproveTaughtSkill();
  const deleteSkill = useDeleteTaughtSkill();
  const importRelay = useImportRelayRecording();
  const replaySkill = useReplayTaughtSkill();

  const [sessionTitle, setSessionTitle] = useState("");
  const [startUrl, setStartUrl] = useState("");
  const [stepAction, setStepAction] = useState<TeachRecordedStep["action"]>("click");
  const [stepTarget, setStepTarget] = useState("");
  const [stepValue, setStepValue] = useState("");
  const [previewSkillId, setPreviewSkillId] = useState<string | null>(null);
  const [replaySkillId, setReplaySkillId] = useState<string | null>(null);
  const [replayParams, setReplayParams] = useState<Record<string, string>>({});

  const isRecording = recorder.data?.status === "recording";
  const steps = recorder.data?.steps ?? [];

  return (
    <section className="space-y-3 rounded-xl border border-border p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <h3 className="font-medium">
            可视化演示录制与技能库 ({taught.data?.skills.length ?? 0})
          </h3>
          <Badge
            variant="outline"
            className={cn(
              "text-[10px]",
              isRecording && "border-red-500/50 bg-red-500/10 text-red-600 dark:text-red-400",
            )}
          >
            {isRecording ? `录制中 · ${steps.length} 步` : "待机"}
          </Badge>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            size="sm"
            variant="ghost"
            disabled={importRelay.isPending}
            onClick={() => importRelay.mutate()}
          >
            <DownloadIcon className="size-3.5" aria-hidden="true" />
            从浏览器最近操作导入
          </Button>
          {isRecording ? (
            <Button
              size="sm"
              variant="destructive"
              disabled={steps.length === 0 || stopRec.isPending}
              onClick={() =>
                stopRec.mutate(
                  { title: sessionTitle.trim() || recorder.data?.title || "录制流程" },
                  {
                    onSuccess: () => {
                      setSessionTitle("");
                      setStartUrl("");
                    },
                  },
                )
              }
            >
              <SquareIcon className="size-3.5" aria-hidden="true" />
              停止并编译入隔离区
            </Button>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={startRec.isPending}
              onClick={() =>
                startRec.mutate({
                  title: sessionTitle.trim() || "浏览器示范流程",
                  start_url: startUrl.trim(),
                })
              }
            >
              <CircleDotIcon className="size-3.5 text-red-500" aria-hidden="true" />
              开始录制
            </Button>
          )}
        </div>
      </div>

      {!isRecording ? (
        <div className="grid gap-1.5 sm:grid-cols-2">
          <Input
            aria-label="教学技能名称"
            placeholder="流程名（如：报销系统自动提交）"
            value={sessionTitle}
            onChange={(e) => setSessionTitle(e.target.value)}
            className="h-8 text-xs"
          />
          <Input
            aria-label="起始页面 URL"
            placeholder="起始网址（可选，如 https://portal.example.com）"
            value={startUrl}
            onChange={(e) => setStartUrl(e.target.value)}
            className="h-8 text-xs"
          />
        </div>
      ) : (
        <div className="space-y-2 rounded-lg border border-dashed border-red-500/35 bg-red-500/5 p-2.5">
          <p className="text-[11px] text-muted-foreground">
            浏览器拓展插件的点击/输入会自动同步到此列表；也可在此手动追加或微调每一步：
          </p>
          <div className="grid gap-1.5 sm:grid-cols-[100px_1fr_1fr_auto]">
            <select
              aria-label="录制步骤动作"
              value={stepAction}
              onChange={(e) => {
                const matched = STEP_ACTIONS.find((opt) => opt.id === e.target.value);
                if (matched) setStepAction(matched.id);
              }}
              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
            >
              {STEP_ACTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
            <Input
              aria-label="动作选择器或URL"
              placeholder={stepAction === "navigate" ? "https://..." : "元素选择器 (#submit)"}
              value={stepTarget}
              onChange={(e) => setStepTarget(e.target.value)}
              className="h-8 text-xs"
            />
            <Input
              aria-label="输入示例值"
              placeholder={stepAction === "type" || stepAction === "select" ? "输入或选项值" : "标签说明（可选）"}
              value={stepValue}
              onChange={(e) => setStepValue(e.target.value)}
              className="h-8 text-xs"
            />
            <Button
              size="sm"
              variant="secondary"
              disabled={!stepTarget.trim() || appendStep.isPending}
              onClick={() => {
                appendStep.mutate(
                  stepAction === "navigate"
                    ? { action: stepAction, url: stepTarget.trim(), label: stepValue.trim() }
                    : {
                        action: stepAction,
                        selector: stepTarget.trim(),
                        value: stepAction === "type" || stepAction === "select" ? stepValue : undefined,
                        label: stepAction === "type" || stepAction === "select" ? undefined : stepValue.trim(),
                      },
                  {
                    onSuccess: () => {
                      setStepTarget("");
                      setStepValue("");
                    },
                  },
                );
              }}
            >
              <PlusIcon className="size-3.5" aria-hidden="true" />
              记录步骤
            </Button>
          </div>

          {steps.length > 0 && (
            <ul className="space-y-1">
              {steps.map((step, index) => (
                <li
                  key={step.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-border bg-background/80 px-2 py-1.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[10px] text-muted-foreground">
                        #{index + 1}
                      </span>
                      <Badge variant="outline" className="text-[10px]">
                        {step.action}
                      </Badge>
                      <span className="truncate font-mono text-[11px]">
                        {step.selector || step.url || step.label}
                      </span>
                      {step.parameterize && (
                        <Badge variant="secondary" className="text-[10px]">
                          {`{{${step.param_name || `param_${index + 1}`}}}`}
                        </Badge>
                      )}
                      {(step.is_secret || step.secret_handle) && (
                        <Badge variant="outline" className="text-[10px]">
                          Vault脱敏
                        </Badge>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {(step.action === "type" || step.action === "select") && (
                      <>
                        <Button
                          size="icon-sm"
                          variant={step.parameterize ? "secondary" : "ghost"}
                          aria-label={`参数化步骤 ${index + 1}`}
                          title="设为可复用参数"
                          onClick={() =>
                            updateStep.mutate({
                              index,
                              patch: {
                                parameterize: !step.parameterize,
                                param_name: step.param_name || `param_${index + 1}`,
                              },
                            })
                          }
                        >
                          <VariableIcon className="size-3.5" />
                        </Button>
                        <Button
                          size="icon-sm"
                          variant={step.secret_handle ? "secondary" : "ghost"}
                          aria-label={`绑定Vault凭据 ${index + 1}`}
                          title="绑定 Vault 零明文凭据"
                          onClick={() =>
                            updateStep.mutate({
                              index,
                              patch: {
                                is_secret: true,
                                secret_handle: step.secret_handle || "vault://site.password",
                              },
                            })
                          }
                        >
                          <KeyRoundIcon className="size-3.5" />
                        </Button>
                      </>
                    )}
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`移除步骤 ${index + 1}`}
                      onClick={() => removeStep.mutate(index)}
                    >
                      <Trash2Icon className="size-3.5" />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <ul className="space-y-1.5">
        {(taught.data?.skills ?? []).map((skill) => {
          const isOpen = previewSkillId === skill.id;
          return (
            <li
              key={skill.id}
              className="space-y-1.5 rounded-lg border border-border bg-muted/20 p-2"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-medium">{skill.title}</span>
                    <Badge variant="outline" className="text-[10px]">
                      {skill.status === "approved" ? "已批准 · 已物化 SKILL.md" : "待审批隔离"}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {skill.steps.length} 步 · 参数: {skill.parameters.join(", ") || "无"}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`预览剧本 ${skill.title}`}
                    onClick={() => setPreviewSkillId(isOpen ? null : skill.id)}
                  >
                    <EyeIcon className="size-3.5" />
                  </Button>
                  {skill.status !== "approved" ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => approveSkill.mutate(skill.id)}
                    >
                      批准入库
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`回放技能 ${skill.title}`}
                      onClick={() =>
                        setReplaySkillId(replaySkillId === skill.id ? null : skill.id)
                      }
                    >
                      <PlayIcon className="size-3" aria-hidden="true" />
                      试运行回放
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={`删除技能 ${skill.title}`}
                    onClick={() => deleteSkill.mutate(skill.id)}
                  >
                    <Trash2Icon className="size-3.5" />
                  </Button>
                </div>
              </div>
              {replaySkillId === skill.id && (
                <div className="space-y-1.5 rounded-md border border-border bg-background/80 p-2">
                  {skill.parameters.length > 0 && (
                    <div className="grid gap-1 sm:grid-cols-2">
                      {skill.parameters.map((param) => (
                        <Input
                          key={param}
                          aria-label={`回放参数 ${param}`}
                          placeholder={`参数 ${param}`}
                          value={replayParams[param] ?? ""}
                          onChange={(e) =>
                            setReplayParams((prev) => ({
                              ...prev,
                              [param]: e.target.value,
                            }))
                          }
                          className="h-7 text-xs"
                        />
                      ))}
                    </div>
                  )}
                  <div className="flex items-center justify-end gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={replaySkill.isPending}
                      onClick={() =>
                        replaySkill.mutate({
                          skillId: skill.id,
                          params: replayParams,
                          dry_run: true,
                        })
                      }
                    >
                      预演校验
                    </Button>
                    <Button
                      size="sm"
                      disabled={replaySkill.isPending}
                      onClick={() =>
                        replaySkill.mutate({
                          skillId: skill.id,
                          params: replayParams,
                          dry_run: false,
                        })
                      }
                    >
                      执行回放
                    </Button>
                  </div>
                </div>
              )}
              {isOpen && (
                <pre className="max-h-40 overflow-auto rounded-md bg-background p-2 font-mono text-[10px] text-muted-foreground">
                  {skill.skill_md}
                </pre>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
