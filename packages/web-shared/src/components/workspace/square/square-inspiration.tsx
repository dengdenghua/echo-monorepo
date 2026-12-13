import {
  ArrowRightIcon,
  FileTextIcon,
  LayoutGridIcon,
  PuzzleIcon,
  Trash2Icon,
  ZapIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type {
  SquareContentKindFilter,
  SquareCopy,
  SquareMarketKindKey,
} from "@/core/i18n/locales/square";
import { cn } from "@/lib/utils";

import {
  FEED_PAGE_SIZE,
  SQUARE_TOPICS,
  excerpt,
  fitsDesktop,
  isMiniAppPost,
  isPostSaved,
  localizeMarketCategory,
  readCachedFeed,
  readLocalDrafts,
  relativeTime,
  removeLocalDraft,
  writeCachedFeed,
  type SquareLocalDraft,
} from "./square-data";
import { fetchSquareFeed, fetchSquareMarket } from "./square-host";
import { SquarePostCard } from "./square-post-card";
import {
  SquareEmpty,
  SquareLoading,
  SquareOffline,
  SquarePill,
} from "./square-states";
import type {
  SquareMarketItem,
  SquarePost,
  SquareTopicKey,
} from "./square-types";

type FeedSort = "latest" | "hot";

const CONTENT_KINDS: readonly SquareContentKindFilter[] = [
  "all",
  "mini-app",
  "post",
  "saved",
];

const MARKET_KINDS: readonly SquareMarketKindKey[] = ["skill", "plugin", "app"];

interface CrossMarketMatch {
  kind: SquareMarketKindKey;
  item: SquareMarketItem;
}

type FeedState =
  | { status: "loading" }
  | { status: "offline" }
  | { status: "ready"; posts: SquarePost[]; hasMore: boolean; stale: boolean };

/**
 * 广场 · 灵感: unified 1-row toolbar (topic pills with counts + kind filter + sort),
 * local bookmarks, cross-section market search results, and real Square feed cards.
 */
export function SquareInspiration({
  copy,
  locale,
  query,
  reloadKey,
  topic: controlledTopic,
  onTopicChange,
  sort: controlledSort,
  onSortChange,
  kindFilter: controlledKindFilter,
  onKindFilterChange,
  savedPosts = [],
  onToggleSave,
  onOpenPost,
  onOpenAuthor,
  onVisiblePostsChange,
  onSwitchToMarket,
}: {
  copy: SquareCopy;
  locale: string;
  /** Committed search text; empty for the plain feed. */
  query: string;
  /** Bumped by the page's refresh button. */
  reloadKey: number;
  topic?: SquareTopicKey;
  onTopicChange?: (next: SquareTopicKey) => void;
  sort?: FeedSort;
  onSortChange?: (next: FeedSort) => void;
  kindFilter?: SquareContentKindFilter;
  onKindFilterChange?: (next: SquareContentKindFilter) => void;
  savedPosts?: readonly SquarePost[];
  onToggleSave?: (post: SquarePost) => void;
  onOpenPost: (post: SquarePost) => void;
  onOpenAuthor: (post: SquarePost) => void;
  onVisiblePostsChange?: (posts: readonly SquarePost[]) => void;
  onSwitchToMarket?: (kind: SquareMarketKindKey, initialFilter?: string) => void;
}) {
  const [internalSort, setInternalSort] = useState<FeedSort>("latest");
  const [internalTopic, setInternalTopic] =
    useState<SquareTopicKey>("recommend");
  const [internalKindFilter, setInternalKindFilter] =
    useState<SquareContentKindFilter>("all");

  const sort = controlledSort ?? internalSort;
  const topic = controlledTopic ?? internalTopic;
  const kindFilter = controlledKindFilter ?? internalKindFilter;

  const setSort = onSortChange ?? setInternalSort;
  const setTopic = onTopicChange ?? setInternalTopic;
  const setKindFilter = onKindFilterChange ?? setInternalKindFilter;

  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<FeedState>({ status: "loading" });
  const [topicCounts, setTopicCounts] = useState<Record<string, number> | null>(
    null,
  );
  const [marketMatches, setMarketMatches] = useState<CrossMarketMatch[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const moreController = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    moreController.current?.abort();
    const initialCached = query ? null : readCachedFeed(topic, sort);
    setState(
      initialCached
        ? {
            status: "ready",
            posts: initialCached.posts,
            hasMore: false,
            stale: false,
          }
        : { status: "loading" },
    );
    setMoreFailed(false);
    fetchSquareFeed(
      { topic, sort, q: query, offset: 0, limit: FEED_PAGE_SIZE },
      controller.signal,
    )
      .then((feed) => {
        if (controller.signal.aborted) return;
        if (!query) {
          writeCachedFeed(topic, sort, feed);
          if (topic === "recommend") {
            const counts: Record<string, number> = {
              recommend: feed.posts.length,
              automation: 0,
              efficiency: 0,
              life: 0,
              learning: 0,
              device: 0,
            };
            for (const post of feed.posts) {
              if (post.topic && post.topic !== "recommend") {
                counts[post.topic] = (counts[post.topic] ?? 0) + 1;
              }
            }
            setTopicCounts(counts);
          }
        }
        setState({
          status: "ready",
          posts: feed.posts,
          hasMore: feed.has_more,
          stale: false,
        });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        const cached = query ? null : readCachedFeed(topic, sort);
        setState(
          cached
            ? {
                status: "ready",
                posts: cached.posts,
                hasMore: false,
                stale: true,
              }
            : { status: "offline" },
        );
      });
    return () => controller.abort();
  }, [topic, sort, query, attempt, reloadKey]);

  useEffect(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) {
      setMarketMatches([]);
      return;
    }
    const controller = new AbortController();
    Promise.all(
      MARKET_KINDS.map((kind) =>
        Promise.resolve(fetchSquareMarket(kind, "downloads", controller.signal))
          .then((res) => {
            if (!res || !Array.isArray(res.items)) return [];
            const candidates =
              kind === "app" ? res.items : res.items.filter(fitsDesktop);
            return candidates
              .filter(
                (item) =>
                  item.name.toLowerCase().includes(needle) ||
                  item.slug.toLowerCase().includes(needle) ||
                  item.description.toLowerCase().includes(needle) ||
                  item.category.toLowerCase().includes(needle),
              )
              .map((item): CrossMarketMatch => ({ kind, item }));
          })
          .catch(() => []),
      ),
    )
      .then((groups) => {
        if (controller.signal.aborted) return;
        setMarketMatches(groups.flat());
      })
      .catch(() => {
        if (!controller.signal.aborted) setMarketMatches([]);
      });
    return () => controller.abort();
  }, [query, reloadKey]);

  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  const loadMore = useCallback(() => {
    if (state.status !== "ready" || loadingMore) return;
    const controller = new AbortController();
    moreController.current = controller;
    setLoadingMore(true);
    setMoreFailed(false);
    fetchSquareFeed(
      {
        topic,
        sort,
        q: query,
        offset: state.posts.length,
        limit: FEED_PAGE_SIZE,
      },
      controller.signal,
    )
      .then((feed) => {
        if (controller.signal.aborted) return;
        setState((current) => {
          if (current.status !== "ready") return current;
          const seen = new Set(current.posts.map((post) => post.id));
          return {
            ...current,
            posts: [
              ...current.posts,
              ...feed.posts.filter((post) => !seen.has(post.id)),
            ],
            hasMore: feed.has_more,
          };
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) setMoreFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingMore(false);
      });
  }, [state, loadingMore, topic, sort, query]);

  const filteredPosts = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!query && kindFilter === "saved") {
      if (!needle) return [...savedPosts];
      return savedPosts.filter(
        (post) =>
          post.title.toLowerCase().includes(needle) ||
          post.content.toLowerCase().includes(needle),
      );
    }
    if (state.status !== "ready") return [];
    if (query || kindFilter === "all") return state.posts;
    if (kindFilter === "mini-app") return state.posts.filter(isMiniAppPost);
    if (kindFilter === "post") {
      return state.posts.filter((post) => !isMiniAppPost(post));
    }
    return state.posts;
  }, [kindFilter, query, savedPosts, state]);

  useEffect(() => {
    onVisiblePostsChange?.(filteredPosts);
  }, [filteredPosts, onVisiblePostsChange]);

  const heading = query
    ? copy.searchResults(query)
    : kindFilter === "saved"
      ? `${copy.kinds.saved} · ${savedPosts.length}`
      : copy.heading(
          topic === "recommend" ? null : copy.topics[topic],
          sort === "hot",
        );

  const showingSaved = !query && kindFilter === "saved";
  const topMarketMatches = marketMatches.slice(0, 6);
  const firstMarketMatch = topMarketMatches[0];

  return (
    <div className="flex flex-col gap-3">
      {!query && (
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {SQUARE_TOPICS.map((key) => {
              const count =
                topicCounts && key !== "recommend"
                  ? topicCounts[key]
                  : undefined;
              return (
                <SquarePill
                  key={key}
                  active={topic === key && kindFilter !== "saved"}
                  count={count}
                  dimmed={count === 0}
                  ariaLabel={copy.topics[key]}
                  onClick={() => {
                    if (kindFilter === "saved") setKindFilter("all");
                    setTopic(key);
                  }}
                >
                  {copy.topics[key]}
                </SquarePill>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label={copy.kindFilterLabel}
              className="flex items-center gap-1 rounded-sm border border-border-subtle bg-muted/40 p-0.5"
            >
              {CONTENT_KINDS.map((kind) => (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={kindFilter === kind}
                  onClick={() => setKindFilter(kind)}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-xs px-2 py-1 text-xs transition-colors duration-150",
                    kindFilter === kind
                      ? "bg-background font-medium text-foreground shadow-xs ring-1 ring-border/70 dark:bg-card dark:ring-border"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span>{copy.kinds[kind]}</span>
                  {kind === "saved" && savedPosts.length > 0 && (
                    <span className="font-mono text-xs tabular-nums text-core">
                      {savedPosts.length}
                    </span>
                  )}
                </button>
              ))}
            </div>

            {kindFilter !== "saved" && (
              <div
                role="tablist"
                aria-label={copy.sortGroupLabel}
                className="flex items-center gap-0.5 rounded-sm border border-border-subtle bg-muted/40 p-0.5"
              >
                {(["latest", "hot"] as const).map((key) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={sort === key}
                    onClick={() => setSort(key)}
                    className={cn(
                      "rounded-xs px-2.5 py-1 text-xs transition-colors duration-150",
                      sort === key
                        ? "bg-background font-medium text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {copy.tabs[key]}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <h2 className="text-xs font-medium text-muted-foreground">{heading}</h2>

      {!query && <LocalDrafts copy={copy} locale={locale} />}

      {showingSaved ? (
        filteredPosts.length === 0 ? (
          <SquareEmpty>{copy.savedEmpty}</SquareEmpty>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
            {filteredPosts.map((post) => (
              <SquarePostCard
                key={post.id}
                post={post}
                copy={copy}
                locale={locale}
                saved={isPostSaved(savedPosts, post.id)}
                onOpen={onOpenPost}
                onOpenAuthor={onOpenAuthor}
                onToggleSave={onToggleSave}
              />
            ))}
          </div>
        )
      ) : (
        <>
          {state.status === "loading" && <SquareLoading label={copy.loading} />}
          {state.status === "offline" && (
            <SquareOffline
              title={copy.offlineTitle}
              description={copy.offlineDesc}
              retryLabel={copy.retry}
              onRetry={retry}
            />
          )}
          {state.status === "ready" && (
            <>
              {state.stale && (
                <div
                  role="status"
                  className="flex items-center justify-between gap-3 rounded-sm border border-border-subtle px-3 py-2 text-xs text-muted-foreground"
                >
                  <span>{copy.staleNotice}</span>
                  <button
                    type="button"
                    onClick={retry}
                    className="shrink-0 text-foreground underline underline-offset-2"
                  >
                    {copy.retry}
                  </button>
                </div>
              )}
              {filteredPosts.length === 0 ? (
                <SquareEmpty>
                  {query
                    ? copy.searchEmpty(query)
                    : kindFilter !== "all"
                      ? copy.kindFilteredEmpty
                      : copy.feedEmpty}
                </SquareEmpty>
              ) : (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-3">
                  {filteredPosts.map((post) => (
                    <SquarePostCard
                      key={post.id}
                      post={post}
                      copy={copy}
                      locale={locale}
                      saved={isPostSaved(savedPosts, post.id)}
                      onOpen={onOpenPost}
                      onOpenAuthor={onOpenAuthor}
                      onToggleSave={onToggleSave}
                    />
                  ))}
                </div>
              )}
              {state.hasMore && (
                <div className="flex flex-col items-center gap-2 py-2">
                  {loadingMore ? (
                    <SquareLoading label={copy.loading} className="min-h-12" />
                  ) : (
                    <button
                      type="button"
                      onClick={loadMore}
                      className="rounded-sm border border-border-default px-4 py-1.5 text-sm text-foreground transition-colors duration-150 hover:bg-muted"
                    >
                      {moreFailed ? copy.retry : copy.loadMore}
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}

      {query && topMarketMatches.length > 0 && (
        <section
          aria-label={copy.crossSearch.marketMatches(marketMatches.length)}
          className="mt-2 space-y-2.5 rounded-lg border border-border-subtle bg-card/60 p-3.5"
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-medium text-muted-foreground">
              {copy.crossSearch.marketMatches(marketMatches.length)}
            </h3>
            {onSwitchToMarket && firstMarketMatch && (
              <button
                type="button"
                onClick={() =>
                  onSwitchToMarket(firstMarketMatch.kind, query)
                }
                className="inline-flex items-center gap-1 text-xs font-medium text-foreground transition-colors duration-150 hover:text-core"
              >
                {copy.crossSearch.viewInMarket}
                <ArrowRightIcon
                  aria-hidden="true"
                  strokeWidth={1.6}
                  className="size-3.5"
                />
              </button>
            )}
          </div>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-2">
            {topMarketMatches.map(({ kind, item }) => {
              const Icon =
                kind === "skill"
                  ? ZapIcon
                  : kind === "plugin"
                    ? PuzzleIcon
                    : LayoutGridIcon;
              const desc = excerpt(item.description);
              const cat = localizeMarketCategory(item.category, copy);
              return (
                <li key={`${kind}:${item.id}`}>
                  <button
                    type="button"
                    onClick={() => onSwitchToMarket?.(kind, item.name || query)}
                    className="flex h-full w-full items-start gap-2.5 rounded-md border border-border-subtle bg-card p-2.5 text-left transition-colors duration-150 hover:border-border-default"
                  >
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-sm bg-muted">
                      <Icon
                        aria-hidden="true"
                        strokeWidth={1.5}
                        className="size-4 text-foreground"
                      />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-xs font-medium text-foreground">
                          {item.name || item.slug}
                        </span>
                        <span className="shrink-0 rounded-xs bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                          {copy.market.kinds[kind]}
                        </span>
                      </span>
                      {desc && (
                        <span className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
                          {desc}
                        </span>
                      )}
                      {cat && (
                        <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                          {cat}
                        </span>
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}

/** Drafts an older desktop build kept locally; labelled as never published. */
function LocalDrafts({ copy, locale }: { copy: SquareCopy; locale: string }) {
  const [drafts, setDrafts] = useState<SquareLocalDraft[]>(() =>
    readLocalDrafts(),
  );
  if (drafts.length === 0) return null;
  return (
    <details
      data-square-drafts=""
      className="rounded-md border border-border-subtle px-3 py-2"
    >
      <summary className="cursor-pointer text-sm text-foreground">
        {copy.drafts.title(drafts.length)}
      </summary>
      <p className="mt-1 text-xs text-muted-foreground">{copy.drafts.note}</p>
      <ul className="mt-2 space-y-2">
        {drafts.map((draft) => (
          <li
            key={draft.id}
            className="flex items-start gap-2 rounded-sm bg-muted/40 px-2 py-1.5"
          >
            <FileTextIcon
              aria-hidden="true"
              strokeWidth={1.5}
              className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
            />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm text-foreground">{draft.title}</p>
              {draft.content && (
                <p className="line-clamp-2 text-xs text-muted-foreground">
                  {draft.content}
                </p>
              )}
              {draft.createdAt > 0 && (
                <p className="text-xs text-muted-foreground">
                  {relativeTime(draft.createdAt, locale)}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setDrafts(removeLocalDraft(draft.id))}
              aria-label={copy.drafts.removeLabel(draft.title)}
              title={copy.drafts.remove}
              className="shrink-0 rounded-xs p-1 text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground"
            >
              <Trash2Icon
                aria-hidden="true"
                strokeWidth={1.5}
                className="size-3.5"
              />
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}
