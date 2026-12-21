import {
  Grid2X2,
  HardDrive,
  Home,
  Monitor,
  Play,
  Puzzle,
  Sparkles,
  Tv,
} from "lucide-react";
import type { CapabilityInfo } from "@/core/agents/agent-world-api";
import type { EchoGlassIconId } from "@/core/icons/echo-glass-icons";
import type { CinemaSourcePlugin } from "@/core/tv/cinema";
import type { TVStoreCategoryId } from "./tv-store-curation";

export type StoreTab =
  | "featured"
  | "media"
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
  | TVStoreCategoryId
  | "desktop_extra";

export type InstalledSourceFilter = "all" | "cinema" | "marketplace" | "local";

export type SelectedPluginTarget =
  | { kind: "cinema"; id: string }
  | { kind: "capability"; id: string }
  | { kind: "local"; id: string };

export const PAGE_SIZE = 24;

/** Living-room 10-foot hot search terms (replacing desktop office/coding terms). */
export const HOT_SEARCH_TERMS = [
  "爱奇艺",
  "腾讯视频",
  "Emby",
  "Jellyfin",
  "IPTV",
  "网盘",
  "海报刮削",
  "智能家居",
  "天气",
  "投屏",
  "儿童",
] as const;

export const CATEGORY_ICONS: Record<StoreCategoryFilter, typeof Grid2X2> = {
  all: Grid2X2,
  media: Play,
  nas: HardDrive,
  smarthome: Home,
  voice_ai: Sparkles,
  connect: Tv,
  desktop_extra: Monitor,
};

export const LOCAL_CATEGORY_ICON = Puzzle;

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

export function matchesCinemaPluginQuery(
  plugin: CinemaSourcePlugin,
  rawQuery: string,
): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;
  return [
    plugin.id,
    plugin.name,
    plugin.summary,
    plugin.category,
    plugin.source_kind,
    ...(plugin.tags ?? []),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .includes(q);
}
