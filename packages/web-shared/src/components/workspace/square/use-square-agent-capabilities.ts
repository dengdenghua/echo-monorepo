import { useEffect, useRef } from "react";

import type {
  SquareContentKindFilter,
  SquareMarketKindKey,
  SquareTopicKey,
} from "@/core/i18n/locales/square";
import { registerPageAgentCapability } from "@/core/page-agent-bridge";
import { isNumber, isString } from "@/core/utils/guards";

import { cleanPostTitle, isSquareTopic } from "./square-data";
import type { SquarePost } from "./square-types";

export type SquareAgentView = "inspiration" | "market";
export type SquareFeedSort = "latest" | "hot";

export interface SquareAgentBridgeState {
  view: SquareAgentView;
  marketKind: SquareMarketKindKey;
  query: string;
  topic: SquareTopicKey;
  sort: SquareFeedSort;
  kindFilter: SquareContentKindFilter;
  visiblePosts: readonly SquarePost[];
  savedPosts: readonly SquarePost[];
  switchView: (next: SquareAgentView, marketKind?: SquareMarketKindKey) => void;
  applySearch: (nextQuery: string) => void;
  setTopic: (nextTopic: SquareTopicKey) => void;
  setSort: (nextSort: SquareFeedSort) => void;
  setKindFilter: (nextFilter: SquareContentKindFilter) => void;
  openPost: (post: SquarePost) => void;
  toggleSave: (post: SquarePost) => void;
  triggerRefresh: () => void;
}

function isMarketKind(value: unknown): value is SquareMarketKindKey {
  return value === "skill" || value === "plugin" || value === "app";
}

function isContentKindFilter(value: unknown): value is SquareContentKindFilter {
  return (
    value === "all" ||
    value === "mini-app" ||
    value === "post" ||
    value === "saved"
  );
}

function resolveTargetPost(
  list: readonly SquarePost[],
  input?: Record<string, unknown>,
): SquarePost | undefined {
  if (!list.length) return undefined;
  const id = isString(input?.id) ? input.id.trim() : "";
  if (id) {
    return list.find((item) => item.id === id);
  }
  const needle = isString(input?.titleIncludes)
    ? input.titleIncludes.trim().toLowerCase()
    : "";
  if (needle) {
    return list.find(
      (item) =>
        item.title.toLowerCase().includes(needle) ||
        cleanPostTitle(item.title).toLowerCase().includes(needle),
    );
  }
  if (isNumber(input?.index)) {
    const idx = Math.max(0, Math.min(list.length - 1, Math.trunc(input.index)));
    return list[idx];
  }
  return list[0];
}

export function useSquareAgentCapabilities(
  state: SquareAgentBridgeState,
): void {
  const ref = useRef(state);
  ref.current = state;

  useEffect(() => {
    const cleanups: Array<() => void> = [];

    cleanups.push(
      registerPageAgentCapability({
        id: "square.switchView",
        label: "切换广场视图",
        description:
          "切换广场到灵感(inspiration)或市场(market)，市场视图下可同时指定 marketKind (skill | plugin | app)",
        risk: "low",
        riskReasons: [],
        requiresConfirmation: false,
        inputSchema: {
          view: "inspiration | market",
          marketKind: "skill | plugin | app?",
        },
        run: (input) => {
          const nextView: SquareAgentView =
            input?.view === "market" ? "market" : "inspiration";
          const nextMarketKind = isMarketKind(input?.marketKind)
            ? input.marketKind
            : undefined;
          ref.current.switchView(nextView, nextMarketKind);
          return {
            ok: true,
            view: nextView,
            marketKind: nextMarketKind ?? ref.current.marketKind,
          };
        },
      }),
    );

    cleanups.push(
      registerPageAgentCapability({
        id: "square.search",
        label: "搜索广场内容",
        description:
          "按关键词 query 搜索广场的玩法、教程、小程序以及市场中的技能与插件；传空字符串可清空搜索",
        risk: "low",
        riskReasons: [],
        requiresConfirmation: false,
        inputSchema: { query: "string" },
        run: (input) => {
          const nextQuery =
            typeof input?.query === "string" ? input.query.trim() : "";
          ref.current.applySearch(nextQuery);
          return { ok: true, query: nextQuery };
        },
      }),
    );

    cleanups.push(
      registerPageAgentCapability({
        id: "square.filterInspiration",
        label: "筛选广场灵感流",
        description:
          "按主题 topic(recommend|efficiency|life|learning|automation|device)、排序 sort(latest|hot) 或类型 kindFilter(all|mini-app|post|saved) 筛选灵感",
        risk: "low",
        riskReasons: [],
        requiresConfirmation: false,
        inputSchema: {
          topic: "recommend | automation | efficiency | life | learning | device?",
          sort: "latest | hot?",
          kindFilter: "all | mini-app | post | saved?",
        },
        run: (input) => {
          if (ref.current.view !== "inspiration") {
            ref.current.switchView("inspiration");
          }
          if (isString(input?.topic) && isSquareTopic(input.topic)) {
            ref.current.setTopic(input.topic);
          }
          if (input?.sort === "latest" || input?.sort === "hot") {
            ref.current.setSort(input.sort);
          }
          if (isContentKindFilter(input?.kindFilter)) {
            ref.current.setKindFilter(input.kindFilter);
          }
          return {
            ok: true,
            topic: isString(input?.topic) ? input.topic : ref.current.topic,
            sort:
              input?.sort === "latest" || input?.sort === "hot"
                ? input.sort
                : ref.current.sort,
            kindFilter: isContentKindFilter(input?.kindFilter)
              ? input.kindFilter
              : ref.current.kindFilter,
          };
        },
      }),
    );

    cleanups.push(
      registerPageAgentCapability({
        id: "square.openPost",
        label: "打开广场帖子或小程序详情",
        description:
          "按 id、titleIncludes 或当前列表索引 index 打开一篇广场教程或小程序的详情抽屉",
        risk: "low",
        riskReasons: [],
        requiresConfirmation: false,
        inputSchema: {
          id: "string?",
          titleIncludes: "string?",
          index: "number?",
        },
        run: (input) => {
          const target =
            resolveTargetPost(ref.current.visiblePosts, input) ??
            resolveTargetPost(ref.current.savedPosts, input);
          if (!target) {
            return { ok: false, error: "当前列表中没有找到匹配的帖子或小程序" };
          }
          ref.current.openPost(target);
          return {
            ok: true,
            opened: {
              id: target.id,
              title: cleanPostTitle(target.title),
              kind: target.kind,
              author: target.author,
            },
          };
        },
      }),
    );

    cleanups.push(
      registerPageAgentCapability({
        id: "square.toggleBookmark",
        label: "收藏或取消收藏广场内容",
        description:
          "将指定的广场帖子或小程序保存到桌面本地收藏夹（或从本地收藏夹移除）",
        risk: "low",
        riskReasons: [],
        requiresConfirmation: false,
        inputSchema: {
          id: "string?",
          titleIncludes: "string?",
          index: "number?",
        },
        run: (input) => {
          const target =
            resolveTargetPost(ref.current.visiblePosts, input) ??
            resolveTargetPost(ref.current.savedPosts, input);
          if (!target) {
            return { ok: false, error: "未找到可收藏的广场条目" };
          }
          const wasSaved = ref.current.savedPosts.some(
            (item) => item.id === target.id,
          );
          ref.current.toggleSave(target);
          return {
            ok: true,
            id: target.id,
            title: cleanPostTitle(target.title),
            saved: !wasSaved,
          };
        },
      }),
    );

    cleanups.push(
      registerPageAgentCapability({
        id: "square.refresh",
        label: "刷新广场内容",
        description: "重新从广场代理拉取最新灵感或市场目录",
        risk: "low",
        riskReasons: [],
        requiresConfirmation: false,
        run: () => {
          ref.current.triggerRefresh();
          return { ok: true, refreshed: true };
        },
      }),
    );

    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, []);
}
