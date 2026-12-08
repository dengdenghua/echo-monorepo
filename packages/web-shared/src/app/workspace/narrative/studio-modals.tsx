import type { FormEvent } from "react";
import {
  LoaderCircleIcon,
  PlugZapIcon,
  PlusIcon,
  ShieldCheckIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

import type { NarrativeStudioStatus } from "./api";
import {
  type CreateMode,
  fieldClass,
  Modal,
} from "./studio-primitives";

export function CreateNarrativeItemModal({
  createMode,
  busy,
  projectTitle,
  onChangeProjectTitle,
  projectPremise,
  onChangeProjectPremise,
  projectLanguage,
  onChangeProjectLanguage,
  branchName,
  onChangeBranchName,
  branchPurpose,
  onChangeBranchPurpose,
  newTitle,
  onChangeNewTitle,
  newSummary,
  onChangeNewSummary,
  onClose,
  onSubmit,
}: {
  createMode: Exclude<CreateMode, null>;
  busy: boolean;
  projectTitle: string;
  onChangeProjectTitle: (value: string) => void;
  projectPremise: string;
  onChangeProjectPremise: (value: string) => void;
  projectLanguage: string;
  onChangeProjectLanguage: (value: string) => void;
  branchName: string;
  onChangeBranchName: (value: string) => void;
  branchPurpose: string;
  onChangeBranchPurpose: (value: string) => void;
  newTitle: string;
  onChangeNewTitle: (value: string) => void;
  newSummary: string;
  onChangeNewSummary: (value: string) => void;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <Modal
      title={
        createMode === "project"
          ? "新建叙事项目"
          : createMode === "branch"
            ? "新建候选分支"
            : createMode === "chapter"
              ? "新建章节"
              : "新建场景"
      }
      description={
        createMode === "project"
          ? "题材无关的项目容器，可从零创作或导入任意世界包。"
          : "新内容始终写入候选态，不会直接改变正典。"
      }
      onClose={onClose}
    >
      <form className="space-y-4" onSubmit={onSubmit}>
        {createMode === "project" ? (
          <>
            <label className="block space-y-1.5 text-sm">
              项目名称
              <Input
                autoFocus
                className={fieldClass}
                value={projectTitle}
                onChange={(event) => onChangeProjectTitle(event.target.value)}
                required
                maxLength={160}
                placeholder="例如：陌生人的记忆"
              />
            </label>
            <label className="block space-y-1.5 text-sm">
              故事前提
              <Textarea
                className={cn(fieldClass, "min-h-24")}
                value={projectPremise}
                onChange={(event) => onChangeProjectPremise(event.target.value)}
                placeholder="一句话说明冲突、主角与代价"
              />
            </label>
            <label className="block space-y-1.5 text-sm">
              创作语言
              <select
                className="h-10 w-full rounded-lg border border-border/70 bg-background px-3 text-sm"
                value={projectLanguage}
                onChange={(event) => onChangeProjectLanguage(event.target.value)}
              >
                <option value="zh">中文</option>
                <option value="en">English</option>
                <option value="bilingual">中英双语</option>
              </select>
            </label>
          </>
        ) : createMode === "branch" ? (
          <>
            <label className="block space-y-1.5 text-sm">
              分支名称
              <Input
                autoFocus
                className={fieldClass}
                value={branchName}
                onChange={(event) => onChangeBranchName(event.target.value)}
                required
                maxLength={160}
                placeholder="例如：零没有打开那扇门"
              />
            </label>
            <label className="block space-y-1.5 text-sm">
              分支目的
              <Textarea
                className={cn(fieldClass, "min-h-20")}
                value={branchPurpose}
                onChange={(event) => onChangeBranchPurpose(event.target.value)}
                placeholder="这个分支要验证什么叙事可能？"
              />
            </label>
          </>
        ) : (
          <>
            <label className="block space-y-1.5 text-sm">
              {createMode === "chapter" ? "章节标题" : "场景标题"}
              <Input
                autoFocus
                className={fieldClass}
                value={newTitle}
                onChange={(event) => onChangeNewTitle(event.target.value)}
                required
                maxLength={240}
                placeholder={createMode === "chapter" ? "新章节" : "新场景"}
              />
            </label>
            <label className="block space-y-1.5 text-sm">
              {createMode === "chapter" ? "章节摘要" : "场景目标"}
              <Textarea
                className={cn(fieldClass, "min-h-20")}
                value={newSummary}
                onChange={(event) => onChangeNewSummary(event.target.value)}
                placeholder={
                  createMode === "chapter"
                    ? "本章推进的剧情与状态变化"
                    : "这个场景需要达成什么"
                }
              />
            </label>
          </>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={onClose}>
            取消
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? (
              <LoaderCircleIcon className="size-4 animate-spin" />
            ) : (
              <PlusIcon className="size-4" />
            )}
            创建
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function IntegrationsModal({
  status,
  onClose,
}: {
  status: NarrativeStudioStatus | null;
  onClose: () => void;
}) {
  return (
    <Modal
      title="插件能力"
      description="Narrative Studio 随插件安装、停用和卸载同步管理。"
      onClose={onClose}
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-border/70 bg-muted/20 p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold">
                <PlugZapIcon className="size-4 text-muted-foreground" />
                Narrative MCP
              </div>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                可供其他智能体和 MCP
                客户端读取项目、构建上下文并创建候选章节；直接继承 ECHO AI
                当前身份与权限，无需再次登录或授权。
              </p>
            </div>
            <span
              className={cn(
                "rounded-full px-2 py-1 text-micro font-medium",
                status?.mcp?.enabled
                  ? "bg-core/10 text-core"
                  : "bg-warning/10 text-warning",
              )}
            >
              {status?.mcp?.enabled ? "已启用" : "等待插件加载"}
            </span>
          </div>
          <code className="mt-3 block overflow-x-auto rounded-lg bg-background/70 px-3 py-2 text-xs text-muted-foreground">
            {status?.mcp?.endpoint || "/api/plugins/narrative-studio/mcp"}
          </code>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {(status?.mcp?.tools ?? []).map((tool) => (
              <span
                key={tool}
                className="rounded-md border border-border/60 px-2 py-1 text-micro text-muted-foreground"
              >
                {tool}
              </span>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-border/70 p-4">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <ShieldCheckIcon className="size-4 text-core" />
            插件自带技能
          </div>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            安装时注册，停用或卸载时一并撤销；所有写入都只生成候选稿。
          </p>
          <div className="mt-3 grid gap-2">
            {(status?.packaged_skills ?? []).map((skill) => (
              <div
                key={skill.name}
                className="rounded-lg bg-muted/25 px-3 py-2"
              >
                <div className="text-xs font-semibold">{skill.name}</div>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {skill.description}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-xl border border-border/70 bg-muted/40 px-4 py-3 text-xs leading-5 text-muted-foreground">
          MCP 与技能均不提供直接写入正典、跳过投票或解除审核阻断的能力。
        </div>
      </div>
    </Modal>
  );
}
