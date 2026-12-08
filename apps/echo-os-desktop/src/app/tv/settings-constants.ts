import {
  BookOpen,
  Home,
  Monitor,
  Puzzle,
  Sparkles,
  Volume2,
} from "lucide-react";
import type { Locale } from "@/core/i18n/locale";
import type { TVAmbienceMode, TVProfileId } from "@/core/tv/preferences";
import type {
  HAEntity,
  HASceneAction,
  TVSceneConfig,
} from "@/core/tv/tv-os";

export const DEFAULT_TV_SCENES: TVSceneConfig[] = [
  {
    id: "cinema",
    name: "观影模式",
    description: "影院暗场氛围并可联动客厅灯光与窗帘 Webhook",
    ambience: "cinema",
    display_brightness: 45,
    auto_on_play: false,
    webhook_url: "",
    webhook_method: "POST",
    has_webhook_token: false,
    webhook_body: { scene: "cinema", mode: "movie" },
  },
  {
    id: "bright",
    name: "明亮会客",
    description: "恢复客厅日常亮度与标准画面色彩",
    ambience: "normal",
    display_brightness: 85,
    auto_on_play: false,
    webhook_url: "",
    webhook_method: "POST",
    has_webhook_token: false,
    webhook_body: { scene: "bright", mode: "living_room" },
  },
  {
    id: "night",
    name: "深夜护眼",
    description: "低蓝光暖色调屏幕氛围，保护夜间观影视力",
    ambience: "night",
    display_brightness: 25,
    auto_on_play: false,
    webhook_url: "",
    webhook_method: "POST",
    has_webhook_token: false,
    webhook_body: { scene: "night", mode: "sleep" },
  },
];

export const PROFILE_MODES: Array<{
  id: TVProfileId;
  label: string;
  hint: string;
}> = [
  { id: "owner", label: "标准模式", hint: "完整片库与桌面联动" },
  { id: "elder", label: "长辈关怀", hint: "大字号、高亮焦点与语音播报" },
  { id: "kids", label: "儿童守护", hint: "过滤成人内容与家长锁定" },
];

export const AMBIENCE_OPTIONS: Array<{ id: TVAmbienceMode; label: string }> = [
  { id: "normal", label: "标准" },
  { id: "cinema", label: "影院暗调" },
  { id: "night", label: "深夜护眼" },
];

export const TV_LANGUAGE_OPTIONS: Array<{ value: Locale; label: string }> = [
  { value: "zh-CN", label: "简体中文" },
  { value: "en-US", label: "English" },
  { value: "ja-JP", label: "日本語" },
  { value: "ko-KR", label: "한국어" },
];

export function detectHostPlatformLabel(infoPlatform?: string): string {
  const raw =
    infoPlatform?.trim() ||
    (typeof window !== "undefined" ? window.echo?.platform : undefined);
  if (raw === "win32" || /^windows$/i.test(raw || "")) return "Windows";
  if (raw === "darwin" || /^(mac|darwin|macos)$/i.test(raw || "")) return "macOS";
  if (raw === "linux" || /^linux$/i.test(raw || "")) return "Linux";
  if (raw) return raw;
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  if (/Windows/i.test(ua)) return "Windows";
  if (/Mac/i.test(ua)) return "macOS";
  if (/Linux/i.test(ua)) return "Linux";
  return "浏览器";
}

export type TVSettingsSection =
  | "general"
  | "smart-home"
  | "device"
  | "models"
  | "sources"
  | "plugins";

export const TV_SETTINGS_SECTIONS = [
  {
    id: "general",
    label: "画面与操作",
    icon: Monitor,
    description: "壁纸、画质、语音与家庭守护",
  },
  {
    id: "smart-home",
    label: "智能家居",
    icon: Home,
    description: "Home Assistant 与客厅场景联动",
  },
  {
    id: "device",
    label: "声音与设备",
    icon: Volume2,
    description: "音量亮度、解码内核与音频硬件",
  },
  {
    id: "models",
    label: "模型与账号",
    icon: Sparkles,
    description: "连接你喜欢的智能",
  },
  {
    id: "sources",
    label: "资料来源",
    icon: BookOpen,
    description: "媒体目录、网络共享与索引",
  },
  {
    id: "plugins",
    label: "插件",
    icon: Puzzle,
    description: "扩展大屏的更多可能",
  },
] as const;

export function defaultHaActionForScene(
  entity: HAEntity,
  sceneId: string,
): HASceneAction {
  if (entity.domain === "cover") {
    return {
      domain: "cover",
      service: sceneId === "bright" ? "open_cover" : "close_cover",
      entity_id: entity.entity_id,
    };
  }
  if (
    entity.domain === "light" ||
    entity.domain === "switch" ||
    entity.domain === "fan"
  ) {
    return {
      domain: entity.domain,
      service: sceneId === "bright" ? "turn_on" : "turn_off",
      entity_id: entity.entity_id,
    };
  }
  return {
    domain: entity.domain,
    service: "turn_on",
    entity_id: entity.entity_id,
  };
}

export const PICTURE_SLIDERS: ReadonlyArray<{
  key: "brightness" | "contrast" | "saturation" | "warmth";
  label: string;
  min: number;
  max: number;
  step: number;
  format: (value: number) => string;
}> = [
  {
    key: "brightness",
    label: "亮度",
    min: 70,
    max: 130,
    step: 5,
    format: (v) => `${v}%`,
  },
  {
    key: "contrast",
    label: "对比度",
    min: 70,
    max: 130,
    step: 5,
    format: (v) => `${v}%`,
  },
  {
    key: "saturation",
    label: "饱和度",
    min: 50,
    max: 150,
    step: 5,
    format: (v) => `${v}%`,
  },
  {
    key: "warmth",
    label: "色温",
    min: -30,
    max: 30,
    step: 5,
    format: (v) => (v > 0 ? `+${v} 暖` : v < 0 ? `${v} 冷` : "中性"),
  },
];
