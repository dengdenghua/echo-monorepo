/**
 * Names, labels and the local-inventory fallback for the HUB Skills tab
 * (``CloudSkillsPanel``).
 */
import {
  fetchUnifiedAssets,
  type CloudSkillItem,
  type UnifiedAsset,
} from "@/core/agents/agent-world-api";
import type { Locale } from "@/core/i18n/locale";
import { SKILL_CATALOG_COPY } from "@/core/i18n/locales/skill-catalog";
import { listSkills } from "@/core/skills/api";
import type { SkillInfo } from "@/core/skills/types";

import { skillCategories } from "./skill-categories";

export const SKILL_NAMES: Record<string, string> = {
  "academic-paper-expert": "学术论文助手",
  "ad-copywriter": "广告文案",
  "ad-creative": "广告创意",
  "agent-generator": "智能体生成器",
  "skill-creator": "技能创建器",
  "plugin-creator": "插件创建器",
  "app-creator": "应用创建器",
  "agent-visual-kit": "智能体视觉设计",
  "agnes-image-generate": "AI 图像生成",
  "agnes-video-generate": "AI 视频生成",
  "agnes-video-poll": "视频生成进度查询",
  "api-and-interface-design": "API 与接口设计",
  "api-doc-gen": "API 文档生成",
  "api-shape-explorer": "API 方案探索",
  "auto-hypothesis-test": "统计假设检验",
  "auto-stat-test": "自动统计检验",
  "backend-building": "后端开发",
};

const namesByLocale: Record<Locale, Record<string, string>> = {
  "zh-CN": SKILL_NAMES,
  "en-US": {
    "academic-paper-expert": "Academic paper assistant",
    "ad-copywriter": "Ad copywriter",
    "ad-creative": "Ad creative",
    "agent-generator": "Agent generator",
    "skill-creator": "Skill creator",
    "plugin-creator": "Plugin creator",
    "app-creator": "App creator",
    "agent-visual-kit": "Agent visual design",
    "agnes-image-generate": "AI image generation",
    "agnes-video-generate": "AI video generation",
    "agnes-video-poll": "Video generation status",
    "api-and-interface-design": "API design",
    "api-doc-gen": "API documentation",
    "api-shape-explorer": "API explorer",
    "auto-hypothesis-test": "Statistical tests",
    "auto-stat-test": "Automated statistical tests",
    "backend-building": "Backend development",
  },
  "ja-JP": {
    "academic-paper-expert": "論文アシスタント",
    "ad-copywriter": "広告コピー",
    "ad-creative": "広告クリエイティブ",
    "agent-generator": "エージェント生成",
    "skill-creator": "スキル作成",
    "plugin-creator": "プラグイン作成",
    "app-creator": "アプリ作成",
    "agent-visual-kit": "エージェントのデザイン",
    "agnes-image-generate": "AI 画像生成",
    "agnes-video-generate": "AI 動画生成",
    "agnes-video-poll": "動画生成の進捗",
    "api-and-interface-design": "API 設計",
    "api-doc-gen": "API ドキュメント",
    "api-shape-explorer": "API の検討",
    "auto-hypothesis-test": "統計検定",
    "auto-stat-test": "自動統計検定",
    "backend-building": "バックエンド開発",
  },
  "ko-KR": {
    "academic-paper-expert": "학술 논문 도우미",
    "ad-copywriter": "광고 문구 작성",
    "ad-creative": "광고 디자인",
    "agent-generator": "에이전트 생성기",
    "skill-creator": "스킬 생성기",
    "plugin-creator": "플러그인 생성기",
    "app-creator": "앱 생성기",
    "agent-visual-kit": "에이전트 디자인",
    "agnes-image-generate": "AI 이미지 생성",
    "agnes-video-generate": "AI 동영상 생성",
    "agnes-video-poll": "동영상 생성 진행 상황",
    "api-and-interface-design": "API 설계",
    "api-doc-gen": "API 문서 생성",
    "api-shape-explorer": "API 탐색",
    "auto-hypothesis-test": "통계 검정",
    "auto-stat-test": "자동 통계 검정",
    "backend-building": "백엔드 개발",
  },
};

export function skillDisplayName(entry: SkillEntry, locale: Locale) {
  const names = namesByLocale[locale];
  const explicit = entry.cloud?.display_name?.trim();
  const localNames: Partial<Record<Locale, string | undefined>> = {
    "zh-CN": entry.local?.name_zh,
  };
  const localName = localNames[locale]?.trim();
  if (localName) return localName;
  if (explicit && explicit !== entry.name) return explicit;
  return (
    names[entry.name] ||
    entry.cloud?.aliases?.map((alias) => names[alias]).find(Boolean) ||
    explicit ||
    entry.name.replace(/[-_]+/g, " ")
  );
}

export function normalizeSkillName(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-");
}

export function localSkillAliases(asset: UnifiedAsset) {
  return [asset.id, asset.name, asset.name_zh]
    .filter((value): value is string => Boolean(value?.trim()))
    .map(normalizeSkillName);
}

/** Runtime skill registry rows (what the composer lists) as local assets. */
function runtimeSkillAsAsset(skill: SkillInfo): UnifiedAsset {
  return {
    id: skill.name,
    kind: "skill",
    source: "local",
    name: skill.name,
    description: skill.description,
    category: skill.category,
  };
}

/**
 * Local skills when the installed-status answer did not carry them. The
 * unified asset index answers 404 until someone runs POST /api/assets/sync,
 * so a miss there is expected and falls through to the runtime skill
 * registry, the list the composer's skills menu reads.
 */
export async function loadFallbackLocalSkills(): Promise<UnifiedAsset[]> {
  try {
    const unified = await fetchUnifiedAssets({
      kind: "skill",
      limit: 500,
      offset: 0,
    });
    if (unified.items.length > 0) return unified.items;
  } catch {
    // Index not built yet; use the runtime registry below.
  }
  try {
    return (await listSkills())
      .filter((skill) => !/^(android|ios)\./.test(skill.name))
      .map(runtimeSkillAsAsset);
  } catch {
    return [];
  }
}

export interface SkillEntry {
  key: string;
  name: string;
  description: string;
  version?: string;
  author?: string;
  source?: string;
  cloud: CloudSkillItem | null;
  local: UnifiedAsset | null;
}

export type SkillInstallFilter = "all" | "installed" | "custom" | "builtin";

export const SKILL_INSTALL_FILTERS: ReadonlyArray<
  readonly [SkillInstallFilter, string]
> = [
  ["all", "全部"],
  ["installed", "已安装"],
  ["custom", "自定义安装"],
  ["builtin", "系统内置"],
];

export const ECHO_SKILL_SOURCE_OPTIONS: ReadonlyArray<
  readonly [string, string]
> = [
  ["", "全部来源"],
  ["echo", "内置"],
  ["local", "本地"],
];

export const ALL_SKILL_SOURCE_OPTIONS: ReadonlyArray<
  readonly [string, string]
> = [
  ["", "全部来源"],
  ["echo", "内置"],
  ["openai", "OpenAI"],
  ["anthropic", "Anthropic"],
  ["vercel", "Vercel"],
  ["minimax-design", "MiniMax Design · 官方精选"],
  ["skills.sh", "Skills.sh"],
  ["local", "本地"],
];

export function isBuiltinSkillEntry(
  entry: SkillEntry,
  state?: { can_uninstall?: boolean },
): boolean {
  return Boolean(
    entry.local && entry.local.source === "builtin" && !state?.can_uninstall,
  );
}

export function isUserInstalledSkillEntry(
  entry: SkillEntry,
  installed: boolean,
  state?: { can_uninstall?: boolean },
): boolean {
  return installed && !isBuiltinSkillEntry(entry, state);
}

export function matchesSkillInstallFilter(
  filter: SkillInstallFilter,
  installed: boolean,
  isBuiltin: boolean,
): boolean {
  if (filter === "installed") return installed;
  if (filter === "builtin") return isBuiltin;
  if (filter === "custom") return installed && !isBuiltin;
  return true;
}

export function entryCategories(entry: SkillEntry): string[] {
  const name = entry.cloud?.original_name || entry.name;
  return [
    "skill-creator",
    "app-creator",
    "plugin-creator",
    "agent-generator",
  ].includes(name)
    ? ["开发工具"]
    : skillCategories(entry.cloud?.tags);
}

export function sourceLabel(source?: string, locale: Locale = "zh-CN") {
  const copy = SKILL_CATALOG_COPY[locale];
  const labels: Record<string, string> = {
    builtin: copy.builtin,
    local: copy.localSource,
    imported: copy.imported,
    echo: copy.builtinShort,
    "echo-repository": copy.builtinShort,
    openai: copy.openai,
    anthropic: copy.anthropic,
    vercel: copy.vercel,
    "minimax-design": "MiniMax Design",
    "skills.sh": copy.community,
  };
  return source?.trim() ? labels[source] || source : copy.missing;
}

export function authorLabel(author?: string, source?: string, locale: Locale = "zh-CN") {
  if (author?.trim() && !/^(echo-ai|echo)$/i.test(author.trim())) return author.trim();
  if (author?.trim() || source === "echo" || source === "echo-repository") return "Echo";
  return SKILL_CATALOG_COPY[locale].missing;
}
