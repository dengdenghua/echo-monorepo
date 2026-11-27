import {
  BookmarkIcon,
  HeartIcon,
  MessageCircleIcon,
} from "lucide-react";
import { useState } from "react";

import type { SquareCopy } from "@/core/i18n/locales/square";
import { cn } from "@/lib/utils";

import { SquareSemanticCover } from "./square-cover";
import {
  cleanPostTitle,
  excerpt,
  formatCount,
  isMiniAppPost,
} from "./square-data";
import type { SquarePost } from "./square-types";

export function SquareAvatar({
  initial,
  className,
}: {
  initial: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold text-foreground/80",
        className,
      )}
    >
      {initial || "?"}
    </span>
  );
}

/** One Square post: unified 16:10 cover, cleaned title, plain-text excerpt, author & actions. */
export function SquarePostCard({
  post,
  copy,
  locale,
  saved = false,
  onOpen,
  onOpenAuthor,
  onToggleSave,
}: {
  post: SquarePost;
  copy: SquareCopy;
  locale: string;
  saved?: boolean;
  onOpen: (post: SquarePost) => void;
  onOpenAuthor?: (post: SquarePost) => void;
  onToggleSave?: (post: SquarePost) => void;
}) {
  const [coverBroken, setCoverBroken] = useState(false);
  const miniApp = isMiniAppPost(post);
  const showCover = Boolean(post.cover_url) && !coverBroken;
  const body = excerpt(post.content);
  const displayTitle = cleanPostTitle(post.title || copy.untitled);
  const kindBadge = miniApp ? copy.miniApp : post.tag || copy.tutorial;

  return (
    <article
      data-square-post={post.id}
      className="group flex flex-col overflow-hidden rounded-lg border border-border-subtle bg-card transition-all duration-150 hover:border-border-default hover:shadow-sm"
    >
      <button
        type="button"
        onClick={() => onOpen(post)}
        aria-label={displayTitle}
        className="flex flex-1 flex-col text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-core/60"
      >
        <div className="relative aspect-[16/10] w-full overflow-hidden bg-muted">
          {showCover ? (
            <img
              src={post.cover_url}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setCoverBroken(true)}
              className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
            />
          ) : (
            <SquareSemanticCover post={post} />
          )}
          {kindBadge && (
            <span className="pointer-events-none absolute left-2 top-2 rounded-xs bg-background/90 px-2 py-0.5 text-xs font-medium text-foreground shadow-xs backdrop-blur-xs">
              {kindBadge}
            </span>
          )}
        </div>
        <div className="flex flex-1 flex-col gap-1.5 p-3">
          <h3 className="line-clamp-2 text-sm font-medium leading-snug text-foreground">
            {displayTitle}
          </h3>
          {body && (
            <p className="line-clamp-2 text-xs leading-relaxed text-muted-foreground">
              {body}
            </p>
          )}
          {post.app_ref && (
            <div className="mt-auto pt-1">
              <span className="inline-flex items-center rounded-xs bg-muted px-1.5 py-0.5 text-xs font-medium text-muted-foreground">
                {post.price_credits > 0
                  ? copy.credits(post.price_credits)
                  : copy.free}
              </span>
            </div>
          )}
        </div>
      </button>
      <div className="flex items-center gap-2 border-t border-border-subtle px-3 py-2">
        <button
          type="button"
          onClick={() => onOpenAuthor?.(post)}
          disabled={!onOpenAuthor || !post.author_id}
          aria-label={copy.openAuthor(post.author)}
          className="flex min-w-0 items-center gap-1.5 rounded-xs text-left enabled:hover:text-foreground disabled:cursor-default"
        >
          <SquareAvatar initial={post.author_initial} className="size-5" />
          <span className="truncate text-xs text-muted-foreground">
            {post.author}
          </span>
        </button>
        <span
          className="ml-auto flex shrink-0 items-center gap-1 font-mono text-xs tabular-nums text-muted-foreground"
          aria-label={copy.likes(post.likes_count)}
        >
          <HeartIcon
            aria-hidden="true"
            strokeWidth={1.5}
            className="size-3.5"
          />
          {formatCount(post.likes_count, locale)}
        </span>
        {post.kind !== "mini-app" && (
          <span
            className="flex shrink-0 items-center gap-1 font-mono text-xs tabular-nums text-muted-foreground"
            aria-label={copy.comments(post.comments_count)}
          >
            <MessageCircleIcon
              aria-hidden="true"
              strokeWidth={1.5}
              className="size-3.5"
            />
            {formatCount(post.comments_count, locale)}
          </span>
        )}
        {onToggleSave && (
          <button
            type="button"
            onClick={() => onToggleSave(post)}
            aria-pressed={saved}
            aria-label={
              saved
                ? copy.unsaveLabel(displayTitle)
                : copy.saveLabel(displayTitle)
            }
            title={saved ? copy.saved : copy.save}
            className={cn(
              "shrink-0 rounded-xs p-1 transition-colors duration-150 hover:bg-muted",
              saved
                ? "text-core"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <BookmarkIcon
              aria-hidden="true"
              strokeWidth={1.6}
              className={cn("size-3.5", saved && "fill-current")}
            />
          </button>
        )}
      </div>
    </article>
  );
}
