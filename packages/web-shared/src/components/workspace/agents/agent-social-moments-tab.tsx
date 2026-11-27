import { useState } from "react";
import {
  Heart,
  Loader2,
  MessageCircle,
  Pin,
  Send,
  Sparkles,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";

import { AuthenticatedImage } from "@/components/ui/authenticated-image";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { withAgentAvatarVersion } from "@/core/agents/avatar";
import type {
  AgentSocialMoment,
  AgentSocialSpace,
} from "@/core/agents/social-api";
import {
  useAddMomentComment,
  useAutoDraftAgentMoment,
  useCreateAgentMoment,
  useDeleteAgentMoment,
  useToggleMomentLike,
} from "@/core/agents/social-hooks";
import type { AgentSocialCopy } from "@/core/i18n/locales/agent-social";
import { cn } from "@/lib/utils";

import { formatSocialTimestamp, parseList } from "./agent-role-profile-model";
import {
  ALLOWED_MOODS_LIST,
  MOOD_DOT_CLASSES,
} from "./agent-social-constants";

interface AgentSocialMomentsTabProps {
  agentId: string;
  agentDisplayName: string;
  socialSpace?: AgentSocialSpace | null;
  socialCopy: AgentSocialCopy;
  locale: string;
  onSelectPeer?: (agentId: string) => void;
}

export function AgentSocialMomentsTab({
  agentId,
  agentDisplayName,
  socialSpace,
  socialCopy,
  locale,
  onSelectPeer,
}: AgentSocialMomentsTabProps) {
  const [scope, setScope] = useState<"agent" | "circle">("agent");
  const [content, setContent] = useState("");
  const [mood, setMood] = useState("focused");
  const [tagsText, setTagsText] = useState("");
  const [pinned, setPinned] = useState(false);
  const [expandedComments, setExpandedComments] = useState<
    Record<string, boolean>
  >({});
  const [commentInputs, setCommentInputs] = useState<Record<string, string>>(
    {},
  );

  const createMoment = useCreateAgentMoment(agentId);
  const autoDraft = useAutoDraftAgentMoment(agentId);
  const toggleLike = useToggleMomentLike(agentId);
  const addComment = useAddMomentComment(agentId);
  const deleteMoment = useDeleteAgentMoment(agentId);

  const moments =
    scope === "agent"
      ? (socialSpace?.moments ?? [])
      : (socialSpace?.circle_moments ?? []);

  async function handleAutoDraft() {
    try {
      const draft = await autoDraft.mutateAsync();
      setContent(draft.content);
      setMood(draft.mood || "focused");
      setTagsText((draft.tags ?? []).join(", "));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  async function handlePublish() {
    if (!content.trim()) return;
    try {
      await createMoment.mutateAsync({
        content: content.trim(),
        mood,
        tags: parseList(tagsText),
        pinned,
        author_role: "agent",
      });
      setContent("");
      setTagsText("");
      setPinned(false);
      toast.success(socialCopy.moments.toastPublished);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleCommentSubmit(moment: AgentSocialMoment) {
    const text = (commentInputs[moment.id] ?? "").trim();
    if (!text) return;
    try {
      await addComment.mutateAsync({
        targetAgentId: moment.agent_id,
        momentId: moment.id,
        content: text,
      });
      setCommentInputs((prev) => ({ ...prev, [moment.id]: "" }));
      setExpandedComments((prev) => ({ ...prev, [moment.id]: true }));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDelete(momentId: string) {
    try {
      await deleteMoment.mutateAsync(momentId);
      toast.success(socialCopy.moments.toastDeleted);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border border-border/70 bg-muted/40 p-0.5">
          <button
            type="button"
            onClick={() => setScope("agent")}
            className={cn(
              "rounded-md px-3 py-1 text-xs font-medium transition",
              scope === "agent"
                ? "bg-card text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {socialCopy.moments.scopeAgent} (
            {socialSpace?.moments.length ?? 0})
          </button>
          <button
            type="button"
            onClick={() => setScope("circle")}
            className={cn(
              "rounded-md px-3 py-1 text-xs font-medium transition",
              scope === "circle"
                ? "bg-card text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {socialCopy.moments.scopeCircle} (
            {socialSpace?.circle_moments.length ?? 0})
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-border/70 bg-muted/20 p-3">
        <Textarea
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder={socialCopy.moments.composerPlaceholder(agentDisplayName)}
          className="min-h-[76px] resize-none border-border/60 bg-card text-sm leading-6"
        />
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          {ALLOWED_MOODS_LIST.map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => setMood(item)}
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs transition",
                mood === item
                  ? "border-primary bg-primary/10 font-medium text-primary"
                  : "border-border/60 bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              <span
                className={cn(
                  "size-1.5 rounded-full",
                  MOOD_DOT_CLASSES[item] ?? "bg-primary",
                )}
              />
              {socialCopy.moods[item]}
            </button>
          ))}
        </div>
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <Input
              value={tagsText}
              onChange={(e) => setTagsText(e.target.value)}
              placeholder={socialCopy.moments.tagsPlaceholder}
              className="h-8 max-w-[200px] bg-card text-xs"
            />
            <button
              type="button"
              onClick={() => setPinned((prev) => !prev)}
              className={cn(
                "inline-flex h-8 shrink-0 items-center gap-1 rounded-md border px-2 text-xs transition",
                pinned
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-border/60 bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              <Pin className="size-3" />
              {socialCopy.moments.pinLabel}
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 px-2.5 text-xs"
              disabled={autoDraft.isPending}
              onClick={() => void handleAutoDraft()}
            >
              {autoDraft.isPending ? (
                <Loader2 className="mr-1 size-3.5 animate-spin" />
              ) : (
                <Sparkles className="mr-1 size-3.5 text-primary" />
              )}
              {autoDraft.isPending
                ? socialCopy.moments.autoDrafting
                : socialCopy.moments.autoDraft}
            </Button>
            <Button
              type="button"
              size="sm"
              className="h-8 px-3 text-xs"
              disabled={!content.trim() || createMoment.isPending}
              onClick={() => void handlePublish()}
            >
              {createMoment.isPending ? (
                <Loader2 className="mr-1 size-3.5 animate-spin" />
              ) : null}
              {createMoment.isPending
                ? socialCopy.moments.publishing
                : socialCopy.moments.publish}
            </Button>
          </div>
        </div>
      </div>

      {moments.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border/70 px-4 py-8 text-center text-xs text-muted-foreground">
          {scope === "agent"
            ? socialCopy.moments.emptyAgent
            : socialCopy.moments.emptyCircle}
        </div>
      ) : (
        <div className="space-y-3">
          {moments.map((moment) => {
            const commentsOpen =
              expandedComments[moment.id] ?? moment.comments.length > 0;
            const moodLabel =
              socialCopy.moods[moment.mood as keyof typeof socialCopy.moods] ??
              moment.mood;
            const isPeerPost = moment.agent_id !== agentId;

            return (
              <article
                key={moment.id}
                className="rounded-xl border border-border/70 bg-card p-3.5 shadow-2xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <button
                      type="button"
                      disabled={!isPeerPost || !onSelectPeer}
                      onClick={() => {
                        if (isPeerPost) onSelectPeer?.(moment.agent_id);
                      }}
                      className={cn(
                        "size-9 shrink-0 overflow-hidden rounded-full border border-border/60 bg-muted",
                        isPeerPost && onSelectPeer
                          ? "cursor-pointer hover:ring-2 hover:ring-primary/40"
                          : "cursor-default",
                      )}
                    >
                      {moment.author_avatar ? (
                        <AuthenticatedImage
                          alt={moment.author_name}
                          src={withAgentAvatarVersion(moment.author_avatar)}
                          className="size-full object-cover object-top"
                        />
                      ) : (
                        <span className="flex size-full items-center justify-center text-xs font-semibold text-primary">
                          {moment.author_name.slice(0, 1)}
                        </span>
                      )}
                    </button>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-semibold text-foreground">
                          {moment.author_name}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-full bg-muted/60 px-2 py-0.5 text-xs text-muted-foreground">
                          <span
                            className={cn(
                              "size-1.5 rounded-full",
                              MOOD_DOT_CLASSES[moment.mood] ?? "bg-primary",
                            )}
                          />
                          {moodLabel}
                        </span>
                        {moment.pinned ? (
                          <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                            {socialCopy.moments.pinnedBadge}
                          </span>
                        ) : null}
                        {moment.kind === "milestone" ? (
                          <span className="rounded-full bg-amber-500/10 px-2 py-0.5 text-xs font-medium text-amber-600 dark:text-amber-400">
                            {socialCopy.moments.milestoneBadge}
                          </span>
                        ) : null}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {formatSocialTimestamp(
                          moment.created_at,
                          socialCopy,
                          locale,
                        )}
                      </div>
                    </div>
                  </div>
                  {moment.agent_id === agentId ? (
                    <button
                      type="button"
                      aria-label={socialCopy.moments.deleteMoment}
                      title={socialCopy.moments.deleteMoment}
                      onClick={() => void handleDelete(moment.id)}
                      className="rounded-md p-1 text-muted-foreground transition hover:bg-muted hover:text-destructive"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  ) : null}
                </div>

                <p className="mt-2.5 whitespace-pre-wrap text-sm leading-6 text-foreground">
                  {moment.content}
                </p>

                {moment.tags.length > 0 ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {moment.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded-md bg-muted/50 px-2 py-0.5 text-xs text-muted-foreground"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                ) : null}

                <div className="mt-3 flex items-center gap-4 border-t border-border/50 pt-2.5 text-xs">
                  <button
                    type="button"
                    onClick={() =>
                      void toggleLike.mutateAsync({
                        targetAgentId: moment.agent_id,
                        momentId: moment.id,
                      })
                    }
                    className={cn(
                      "inline-flex items-center gap-1.5 transition",
                      moment.liked_by_me
                        ? "font-medium text-rose-500"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    <Heart
                      className={cn(
                        "size-3.5",
                        moment.liked_by_me && "fill-current",
                      )}
                    />
                    <span>
                      {socialCopy.moments.like}
                      {moment.likes_count > 0 ? ` ${moment.likes_count}` : ""}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedComments((prev) => ({
                        ...prev,
                        [moment.id]: !commentsOpen,
                      }))
                    }
                    className="inline-flex items-center gap-1.5 text-muted-foreground transition hover:text-foreground"
                  >
                    <MessageCircle className="size-3.5" />
                    <span>
                      {socialCopy.moments.comment}
                      {moment.comments_count > 0
                        ? ` ${moment.comments_count}`
                        : ""}
                    </span>
                  </button>
                </div>

                {commentsOpen ? (
                  <div className="mt-2.5 space-y-2 rounded-lg bg-muted/35 p-2.5">
                    {moment.comments.map((cmt) => (
                      <div key={cmt.id} className="flex items-start gap-2 text-xs">
                        <span className="shrink-0 font-semibold text-foreground">
                          {cmt.author_name}:
                        </span>
                        <span className="min-w-0 flex-1 text-foreground/90">
                          {cmt.content}
                        </span>
                        <span className="shrink-0 text-micro text-muted-foreground">
                          {formatSocialTimestamp(
                            cmt.created_at,
                            socialCopy,
                            locale,
                          )}
                        </span>
                      </div>
                    ))}
                    <div className="flex items-center gap-1.5 pt-1">
                      <Input
                        value={commentInputs[moment.id] ?? ""}
                        onChange={(e) =>
                          setCommentInputs((prev) => ({
                            ...prev,
                            [moment.id]: e.target.value,
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            void handleCommentSubmit(moment);
                          }
                        }}
                        placeholder={socialCopy.moments.commentPlaceholder}
                        className="h-7 flex-1 bg-card text-xs"
                      />
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        className="h-7 px-2 text-xs"
                        disabled={
                          !(commentInputs[moment.id] ?? "").trim() ||
                          addComment.isPending
                        }
                        onClick={() => void handleCommentSubmit(moment)}
                      >
                        <Send className="mr-1 size-3" />
                        {socialCopy.moments.sendComment}
                      </Button>
                    </div>
                  </div>
                ) : null}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
