import {
  BookOpenCheckIcon,
  BoxesIcon,
  Link2Icon,
  LoaderCircleIcon,
  NetworkIcon,
  PackageSearchIcon,
  ShieldCheckIcon,
  SparklesIcon,
  UsersIcon,
  VoteIcon,
  XIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import type {
  NarrativeContextPack,
  NarrativeExtensions,
  NarrativeProject,
  NarrativeReviewRequest,
  NarrativeStateChange,
  NarrativeWorldPack,
  ReviewVoteInput,
} from "./api";
import { reviewReadiness } from "./story-model";

export function SectionTitle({
  children,
  count,
}: {
  children: string;
  count?: number;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <h3 className="text-xs font-semibold text-muted-foreground">
        {children}
      </h3>
      {typeof count === "number" ? (
        <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] tabular-nums text-muted-foreground">
          {count}
        </span>
      ) : null}
    </div>
  );
}

export function PanelEmpty({ children }: { children: string }) {
  return (
    <p className="rounded-xl border border-dashed border-border/70 px-3 py-5 text-center text-xs leading-5 text-muted-foreground">
      {children}
    </p>
  );
}

export function StageStatus({ status }: { status: string }) {
  const completed = status === "completed" || status === "submitted";
  const failed = status === "failed" || status === "blocked";
  return (
    <span
      className={cn(
        "rounded-full px-2 py-0.5 text-xs font-medium",
        completed && "bg-core/10 text-core",
        failed && "bg-breach/10 text-breach",
        !completed && !failed && "bg-muted text-muted-foreground",
      )}
    >
      {status === "submitted"
        ? "已提交"
        : status === "completed"
          ? "已完成"
          : status === "running"
            ? "运行中"
            : status === "ready"
              ? "可提交"
              : status === "blocked"
                ? "被阻塞"
                : status === "failed"
                  ? "失败"
                  : status === "skipped"
                    ? "已跳过"
                    : "待处理"}
    </span>
  );
}

export function WorldInspectorTab({
  worldPacks,
  extensions,
  onImportWorldPack,
}: {
  worldPacks: NarrativeWorldPack[];
  extensions: NarrativeExtensions;
  onImportWorldPack: () => void;
}) {
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-xl bg-muted/35 p-3">
          <BoxesIcon className="size-4 text-muted-foreground" />
          <p className="mt-2 text-xl font-semibold">{worldPacks.length}</p>
          <p className="text-xs text-muted-foreground">世界包</p>
        </div>
        <div className="rounded-xl bg-muted/35 p-3">
          <NetworkIcon className="size-4 text-muted-foreground" />
          <p className="mt-2 text-xl font-semibold">
            {extensions.entities.length}
          </p>
          <p className="text-xs text-muted-foreground">实体</p>
        </div>
      </div>
      <div className="space-y-2">
        <SectionTitle count={worldPacks.length}>世界包</SectionTitle>
        {worldPacks.map((pack) => (
          <div key={pack.id} className="rounded-xl border border-border/60 p-3">
            <p className="text-sm font-medium">{pack.name}</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {pack.summary || "可追溯的世界资料集合"}
            </p>
            <p className="mt-2 text-xs text-muted-foreground">
              {pack.resources.length} 份资料
            </p>
          </div>
        ))}
        {!worldPacks.length ? (
          <PanelEmpty>
            尚无世界包，可从通用格式创建或导入首个示例世界包。
          </PanelEmpty>
        ) : null}
        <Button
          variant="outline"
          size="sm"
          className="w-full"
          onClick={onImportWorldPack}
        >
          <SparklesIcon className="size-3.5" />
          导入 ECHO 世界包
        </Button>
      </div>
      <div className="space-y-2">
        <SectionTitle count={extensions.arcs.length}>故事弧</SectionTitle>
        {extensions.arcs.slice(0, 6).map((arc) => (
          <div key={arc.id} className="rounded-lg bg-muted/35 p-2.5 text-xs">
            <p className="font-medium">{arc.title}</p>
            <p className="mt-1 line-clamp-2 text-muted-foreground">
              {arc.summary || arc.status}
            </p>
          </div>
        ))}
        {!extensions.arcs.length ? (
          <PanelEmpty>尚未定义故事弧。</PanelEmpty>
        ) : null}
      </div>
      <div className="space-y-2">
        <SectionTitle count={extensions.entities.length}>实体</SectionTitle>
        <div className="grid gap-2">
          {extensions.entities.slice(0, 10).map((entity) => (
            <div
              key={entity.id}
              className="flex items-start gap-2 rounded-lg bg-muted/35 p-2.5"
            >
              <UsersIcon className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
              <div className="min-w-0">
                <p className="truncate text-xs font-medium">{entity.name}</p>
                <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                  {entity.kind} · {entity.description || "暂无描述"}
                </p>
              </div>
            </div>
          ))}
        </div>
        {!extensions.entities.length ? (
          <PanelEmpty>尚无结构化实体。</PanelEmpty>
        ) : null}
      </div>
      <div className="space-y-2">
        <SectionTitle count={extensions.relationships.length}>关系</SectionTitle>
        {extensions.relationships.slice(0, 8).map((relationship) => (
          <div
            key={relationship.id}
            className="rounded-lg border border-border/55 p-2.5 text-xs"
          >
            <p className="flex items-center gap-1.5 font-medium">
              <Link2Icon className="size-3" />
              {relationship.source_entity_id} →{" "}
              {relationship.target_entity_id}
            </p>
            <p className="mt-1 text-muted-foreground">{relationship.kind}</p>
          </div>
        ))}
        {!extensions.relationships.length ? (
          <PanelEmpty>尚无实体关系。</PanelEmpty>
        ) : null}
      </div>
      <div className="space-y-2">
        <SectionTitle count={extensions.foreshadows.length}>伏笔</SectionTitle>
        {extensions.foreshadows.slice(0, 8).map((item) => (
          <div
            key={item.id}
            className="rounded-lg border border-border/55 p-2.5 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium">{item.title}</span>
              <span className="text-xs text-muted-foreground">
                {item.status}
              </span>
            </div>
            <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">
              {item.setup}
            </p>
          </div>
        ))}
        {!extensions.foreshadows.length ? (
          <PanelEmpty>尚无登记伏笔。</PanelEmpty>
        ) : null}
      </div>
    </div>
  );
}

export function ContinuityInspectorTab({
  activeContextPack,
  stateChanges,
}: {
  activeContextPack: NarrativeContextPack | null;
  stateChanges: NarrativeStateChange[];
}) {
  return (
    <div className="space-y-5">
      <div className="rounded-xl border border-border/70 bg-muted/40 p-3">
        <p className="flex items-center gap-2 text-sm font-medium">
          <PackageSearchIcon className="size-4" />
          当前上下文包
        </p>
        {activeContextPack ? (
          <>
            <p className="mt-2 text-xs text-muted-foreground">
              {activeContextPack.sources.length} 个来源 ·{" "}
              {activeContextPack.token_count.toLocaleString()} /{" "}
              {activeContextPack.token_budget.toLocaleString()} tokens
            </p>
            <div className="mt-3 space-y-2">
              {activeContextPack.sources.slice(0, 10).map((source, index) => (
                <div
                  key={`${source.id}-${index}`}
                  className="rounded-lg bg-background/60 p-2 text-xs"
                >
                  <div className="flex justify-between gap-2">
                    <span className="truncate font-medium">{source.title}</span>
                    <span className="shrink-0 text-muted-foreground">
                      {source.tokens} t
                    </span>
                  </div>
                  <p className="mt-1 truncate text-muted-foreground">
                    {source.reference || source.kind}
                  </p>
                </div>
              ))}
            </div>
          </>
        ) : (
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            在章节编辑器中构建后，这里会显示完整来源与预算。
          </p>
        )}
      </div>
      <div className="space-y-2">
        <SectionTitle count={stateChanges.length}>状态变化</SectionTitle>
        {stateChanges.map((change) => (
          <div
            key={change.id}
            className="rounded-xl border border-border/60 p-3 text-xs"
          >
            <p className="font-medium">
              {change.entity_id} · {change.field}
            </p>
            <div className="mt-2 grid grid-cols-[1fr_auto_1fr] gap-2 rounded-lg bg-muted/35 p-2 text-xs">
              <span className="break-words">
                {String(change.before ?? "—")}
              </span>
              <span className="text-muted-foreground">→</span>
              <span className="break-words">
                {String(change.after ?? "—")}
              </span>
            </div>
            {change.reason ? (
              <p className="mt-2 text-xs text-muted-foreground">
                {change.reason}
              </p>
            ) : null}
          </div>
        ))}
        {!stateChanges.length ? (
          <PanelEmpty>尚无候选状态变化。</PanelEmpty>
        ) : null}
      </div>
    </div>
  );
}

export function CanonInspectorTab({
  project,
  selectedTargetId,
  relatedReviews,
  canonCommits,
  actionKey,
  onCreateReview,
  onVote,
  onRequestCommit,
}: {
  project: NarrativeProject;
  selectedTargetId: string;
  relatedReviews: NarrativeReviewRequest[];
  canonCommits: NarrativeExtensions["canonCommits"];
  actionKey: string;
  onCreateReview: () => void;
  onVote: (
    review: NarrativeReviewRequest,
    decision: ReviewVoteInput["decision"],
  ) => void;
  onRequestCommit: (review: NarrativeReviewRequest) => void;
}) {
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-muted/30 p-3">
        <p className="flex items-center gap-2 text-sm font-medium">
          <ShieldCheckIcon className="size-4" />
          人工正典防线
        </p>
        <p className="mt-2 text-xs leading-5 text-muted-foreground">
          智能体只能生成候选内容。审核、法定票数和阻塞项全部通过后，仍需人工二次确认才能提交正典。
        </p>
        <p className="mt-2 text-xs text-muted-foreground">
          项目规则：quorum {project.governance?.quorum ?? "由服务端决定"} ·
          通过率{" "}
          {project.governance
            ? `${Math.round(project.governance.approval_ratio * 100)}%`
            : "由服务端决定"}
        </p>
      </div>
      <Button
        size="sm"
        className="w-full"
        onClick={onCreateReview}
        disabled={!selectedTargetId || actionKey === "review:create"}
      >
        {actionKey === "review:create" ? (
          <LoaderCircleIcon className="size-3.5 animate-spin" />
        ) : (
          <BookOpenCheckIcon className="size-3.5" />
        )}
        提交正典审核
      </Button>
      {relatedReviews.map((review) => {
        const readiness = reviewReadiness(review);
        const committed = canonCommits.some(
          (commit) => commit.review_request_id === review.id,
        );
        return (
          <div
            key={review.id}
            className="rounded-xl border border-border/60 p-3"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{review.title}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  修订 {review.revision} · {review.status}
                </p>
              </div>
              {committed ? (
                <span className="rounded-full bg-core/10 px-2 py-1 text-xs text-core">
                  已入正典
                </span>
              ) : null}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 text-center text-xs">
              <div className="rounded-lg bg-muted/35 p-2">
                <p className="text-base font-semibold">
                  {review.quorum_received}/{review.quorum_required}
                </p>
                <p className="text-muted-foreground">quorum</p>
              </div>
              <div className="rounded-lg bg-muted/35 p-2">
                <p className="text-base font-semibold">
                  {Math.round(review.approval_ratio * 100)}%
                </p>
                <p className="text-muted-foreground">通过率</p>
              </div>
            </div>
            {review.blockers.length ? (
              <div className="mt-3 rounded-lg border border-breach/20 bg-breach/10 p-2 text-xs text-breach">
                <p className="font-medium">阻塞项</p>
                <ul className="mt-1 list-disc space-y-1 pl-4">
                  {review.blockers.map((blocker, index) => (
                    <li key={`${blocker}-${index}`}>{blocker}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {review.votes.length ? (
              <div className="mt-3 space-y-1 text-xs text-muted-foreground">
                {review.votes.slice(-4).map((vote, index) => (
                  <p key={vote.id || `${vote.actor}-${index}`}>
                    {vote.actor} · {vote.decision}
                    {vote.rationale ? ` · ${vote.rationale}` : ""}
                  </p>
                ))}
              </div>
            ) : null}
            {!committed && review.status !== "rejected" ? (
              <div className="mt-3 grid grid-cols-2 gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => onVote(review, "approve")}
                  disabled={Boolean(actionKey)}
                >
                  <VoteIcon className="size-3.5" />
                  赞成
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => onVote(review, "reject")}
                  disabled={Boolean(actionKey)}
                >
                  <XIcon className="size-3.5" />
                  反对
                </Button>
              </div>
            ) : null}
            <Button
              size="sm"
              className="mt-2 w-full"
              onClick={() => onRequestCommit(review)}
              disabled={
                !readiness.canCommit || committed || Boolean(actionKey)
              }
            >
              <ShieldCheckIcon className="size-3.5" />
              {committed
                ? "已提交正典"
                : readiness.hasBlockers
                  ? "解决阻塞项后可提交"
                  : !readiness.quorumMet
                    ? "达到 quorum 后可提交"
                    : "人工确认提交正典"}
            </Button>
          </div>
        );
      })}
      {!relatedReviews.length ? (
        <PanelEmpty>当前内容尚未提交正典审核。</PanelEmpty>
      ) : null}
    </div>
  );
}
