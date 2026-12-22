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
  "brand-name-forge": "品牌命名工坊",
  "browse": "网页浏览自动化",
  "browser-testing-with-devtools": "DevTools 浏览器测试",
  "browser-use": "浏览器自动化操控",
  "business-copy-expert": "商业营销文案",
  "business-plan-ppt": "商业计划书 PPT",
  "capability-evolver": "能力进化助手",
  "chart-gen": "数据图表生成",
  "chart-image": "科研图表绘制",
  "cn-finance-data": "中国金融数据查询",
  "code-arch-optimizer": "代码架构优化",
  "code-mentor": "AI 编程导师",
  "code-quality": "代码质量审查",
  "code-safety-audit": "代码安全审计",
  "code-vuln-audit": "代码漏洞扫描",
  "competitive-seo-intel": "竞品 SEO 情报分析",
  "content-writing": "通用内容创作",
  "creative-3d-animation": "3D 动画短片策划",
  "creative-anime-pv": "动画 PV 策划",
  "creative-anime-style-forge": "原创动画风格工坊",
  "creative-audiobook": "多角色有声书制作",
  "creative-beat-sync-edit": "音乐卡点剪辑策划",
  "creative-brand-film": "品牌宣传片制作",
  "creative-brand-flow-mg": "品牌流线 MG 动效",
  "creative-broll-planner": "B-roll 镜头规划",
  "creative-character-performance": "角色微表情表演设计",
  "creative-cinematic-shot-cards": "电影镜头卡生成",
  "creative-cinematic-style-extractor": "影视风格规则提炼",
  "creative-comfyui-workflow": "ComfyUI 工作流编排",
  "creative-course-landing-page": "课程详情页设计",
  "creative-digital-product-film": "数字产品宣传片",
  "creative-director-stage": "3D 导演台分镜预演",
  "creative-documentary": "纪录片策划编排",
  "creative-dodge-game-video": "躲闪游戏挑战视频",
  "creative-dotmatrix-brand-motion": "点阵品牌动态字效",
  "creative-dreamcore-space": "梦核空间场景设计",
  "creative-dual-player-intro": "双人游戏开场策划",
  "creative-dynamic-poster": "一镜到底动态海报",
  "creative-ecommerce-images": "电商主图与场景规划",
  "creative-editor-export": "剪辑工程交付打包",
  "creative-education-video": "科普教学视频脚本",
  "algorithmic-art": "算法艺术生成",
  "brand-guidelines": "品牌视觉规范",
  "canvas-design": "画布海报设计",
  "doc-coauthoring": "文档协同撰写",
  "docx": "Word 文档处理",
  "frontend-design": "前端界面设计",
  "internal-comms": "内部沟通写作",
  "mcp-builder": "MCP 服务构建",
  "pdf": "PDF 文档处理",
  "pptx": "PPT 演示文稿",
  "slack-gif-creator": "GIF 动图制作",
  "theme-factory": "主题风格工厂",
  "web-artifacts-builder": "网页制品构建",
  "webapp-testing": "Web 应用测试",
  "xlsx": "Excel 表格处理",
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
  const mapped =
    names[entry.name] ||
    entry.cloud?.aliases?.map((alias) => names[alias]).find(Boolean);
  const localNames: Partial<Record<Locale, string | undefined>> = {
    "zh-CN": entry.local?.name_zh,
  };
  const localName = localNames[locale]?.trim();
  if (localName) return localName;
  if (locale === "zh-CN" && mapped) {
    if (explicit && /[\u4e00-\u9fff]/.test(explicit)) return explicit;
    return mapped;
  }
  if (explicit && explicit !== entry.name) return explicit;
  return mapped || explicit || entry.name.replace(/[-_]+/g, " ");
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
