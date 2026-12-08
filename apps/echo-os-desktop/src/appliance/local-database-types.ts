import type { LucideIcon } from "lucide-react";
import type { Translations } from "@/core/i18n/locales";
import type { NASFileAsset } from "@/core/storage/api";

export type LibraryKey =
  | "overview"
  | "apps"
  | "docs"
  | "images"
  | "videos"
  | "computer"
  | "sources";

export interface AppItem {
  id: string;
  name: string;
  type: string;
  path: string;
  status: string;
  icon: LucideIcon;
  tone: string;
  iconUrl?: string;
}

export interface DiskItem {
  name: string;
  path: string;
  resourceId?: string;
  type: string;
  size: string;
  icon: LucideIcon;
  active?: boolean;
  isDirectory?: boolean;
}

export interface FileItem {
  name: string;
  path: string;
  assetId?: string;
  resourceId?: string;
  kind: string;
  updated: string;
  size: string;
  icon: LucideIcon;
  tone: string;
}

export type StorageCopy = Translations["storage"];

export interface LibraryMeta {
  key: LibraryKey;
  label: string;
  detail: string;
  icon: LucideIcon;
}

export type VideoPlayerHit = {
  videoPath: string;
  timeSec: number;
};

export type VideoPlayerTarget = {
  video: NASFileAsset;
  hits: VideoPlayerHit[];
  index: number;
};

export type DocumentSmartFilter =
  | "all"
  | "recent"
  | "pdf"
  | "office"
  | "sheet"
  | "text";

export type ImageSmartFilter =
  | "all"
  | "screenshot"
  | "receipt"
  | "document"
  | "photo";

export type VideoTab = "videos" | "people" | "tags";

export type FilePreviewState = {
  loading: boolean;
  text: string | null;
  url: string | null;
  error: string | null;
};
