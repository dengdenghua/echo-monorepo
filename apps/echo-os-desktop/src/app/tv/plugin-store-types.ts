import {
  Briefcase,
  Code2,
  Grid2X2,
  Layers,
  Palette,
  Puzzle,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import type { CapabilityCategoryId } from "@/components/store/capability-categories";
import type { CapabilityInfo } from "@/core/agents/agent-world-api";
import type { EchoGlassIconId } from "@/core/icons/echo-glass-icons";

export type StoreTab =
  | "featured"
  | "apps"
  | "categories"
  | "installed"
  | "search";

export type TVBuiltinAppItem = {
  id: string;
  title: string;
  subtitle: string;
  icon: EchoGlassIconId;
  toneClass?: string;
  onOpen: () => void;
};

export type StoreCategoryFilter =
  | "all"
  | Exclude<CapabilityCategoryId, "installed">
  | "local";

export type InstalledSourceFilter = "all" | "marketplace" | "local";

export type SelectedPluginTarget =
  | { kind: "capability"; id: string }
  | { kind: "local"; id: string };

export const PAGE_SIZE = 24;

export const HOT_SEARCH_TERMS = [
  "飞书",
  "钉钉",
  "企业微信",
  "腾讯文档",
  "Figma",
  "GitHub",
  "Notion",
  "Linear",
  "安卓控制",
  "腾讯会议",
  "剪辑",
] as const;

export const CATEGORY_ICONS: Record<StoreCategoryFilter, typeof Grid2X2> = {
  all: Grid2X2,
  featured: Sparkles,
  productivity: Briefcase,
  creative: Palette,
  developer: Code2,
  business: TrendingUp,
  other: Layers,
  local: Puzzle,
};

export function matchesCapabilityQuery(
  cap: CapabilityInfo,
  rawQuery: string,
): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  return [
    cap.id,
    cap.name,
    cap.name_zh,
    cap.description,
    cap.description_zh,
    cap.author,
    cap.category,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .includes(q);
}
