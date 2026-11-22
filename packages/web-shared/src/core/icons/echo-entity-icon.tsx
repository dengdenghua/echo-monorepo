import { memo, useEffect, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";
import { EchoAppIcon } from "./echo-app-icons";
import type { EchoGlassIconId, EchoGlassTone } from "./echo-glass-icons";

/**
 * Shared 7 functional Liquid Glass palettes (aligned across OS, AI Web, and Mobile).
 */
export const ECHO_GLASS_TONE_PALETTES: Record<
  EchoGlassTone,
  { stops: readonly [string, string, string]; shadow: string }
> = {
  brand: { stops: ["#5AE6FF", "#1898D6", "#0C5696"], shadow: "#072B54" },
  ocean: { stops: ["#4CB4FF", "#1B72E8", "#0E41A6"], shadow: "#07225A" },
  lagoon: { stops: ["#4AE2C8", "#13A69E", "#0A626D"], shadow: "#06343B" },
  coral: { stops: ["#FF8E72", "#EC4A5E", "#B51D44"], shadow: "#5A0B21" },
  amber: { stops: ["#FFD166", "#F58F29", "#C45312"], shadow: "#5C2406" },
  violet: { stops: ["#B58BFF", "#764AE6", "#4622A8"], shadow: "#220E59" },
  graphite: { stops: ["#68778C", "#3A4454", "#1E242E"], shadow: "#0C0F14" },
};

export type EchoEntityKind =
  | "app"
  | "plugin"
  | "connector"
  | "mcp"
  | "skill"
  | "tool"
  | "engine"
  | "agent"
  | "miniapp";

export type EchoEntityIconSpec = {
  icon: EchoGlassIconId;
  tone: EchoGlassTone;
};

export interface EchoEntityIconInput {
  id?: string | null;
  name?: string | null;
  category?: string | null;
  tags?: readonly string[] | null;
  kind?: EchoEntityKind | string | null;
  iconKey?: string | null;
}

const EXACT_ENTITY_MAP: Record<string, EchoEntityIconSpec> = {
  // Workbench built-ins
  "local-database": { icon: "database", tone: "lagoon" },
  database: { icon: "database", tone: "lagoon" },
  mail: { icon: "mail", tone: "ocean" },
  projects: { icon: "kanban", tone: "violet" },
  "paper-trading": { icon: "chart", tone: "lagoon" },
  paper_trading: { icon: "chart", tone: "lagoon" },
  paper_trading_replica: { icon: "chart", tone: "lagoon" },
  trading: { icon: "chart", tone: "lagoon" },
  design: { icon: "pen", tone: "coral" },
  narrative: { icon: "quill", tone: "amber" },
  narrative_studio: { icon: "quill", tone: "amber" },
  evolution: { icon: "helix", tone: "brand" },
  self_evolution: { icon: "helix", tone: "brand" },
  intelligence: { icon: "bolt", tone: "amber" },
  community: { icon: "people", tone: "ocean" },

  // Core / bundled plugins & Hub iconKeys
  knowledge_storage: { icon: "database", tone: "lagoon" },
  knowledge: { icon: "database", tone: "lagoon" },
  clip_studio: { icon: "play-file", tone: "coral" },
  director_stage: { icon: "play", tone: "coral" },
  comfyui_bridge: { icon: "bolt", tone: "violet" },
  mx2025_viewer: { icon: "chat", tone: "ocean" },
  whale_eye: { icon: "search", tone: "lagoon" },
  github: { icon: "terminal", tone: "graphite" },
  project_wiki: { icon: "book", tone: "lagoon" },
  photos: { icon: "flower", tone: "amber" },
  media: { icon: "play", tone: "coral" },
  sync: { icon: "link", tone: "lagoon" },
  home: { icon: "bolt", tone: "amber" },
  download: { icon: "downloads", tone: "ocean" },
  downloads: { icon: "downloads", tone: "ocean" },
  cloud: { icon: "drive", tone: "ocean" },
  documents: { icon: "book", tone: "lagoon" },
  ai: { icon: "echo-brand", tone: "brand" },
};

const SEMANTIC_RULES: ReadonlyArray<{
  match: RegExp;
  spec: EchoEntityIconSpec;
}> = [
  {
    match: /email|imap|smtp|\bmail|gmail|outlook|邮件|邮箱/i,
    spec: { icon: "mail", tone: "ocean" },
  },
  {
    match:
      /security|safety|vuln|\bo?auth\b|authentication|authorization|legal|contract|privacy|trust|shield|安全|隐私|法律|合同|权限/i,
    spec: { icon: "shield", tone: "amber" },
  },
  {
    match:
      /video|film|cinema|media|movie|music|audio|voice|speech|\btts\b|podcast|\bclip|director|dubbing|剪辑|影视|动画|视频|影音|音频|音乐|配音/i,
    spec: { icon: "play", tone: "coral" },
  },
  {
    match:
      /image|photo|picture|gallery|poster|pixel|wallpaper|seedream|inpaint|图片|相册|照片|海报|壁纸/i,
    spec: { icon: "picture", tone: "amber" },
  },
  {
    match:
      /database|\bsql\b|storage|\bdrive\b|\bnas\b|backup|\bsync\b|cloud|\bfiles?\b|folder|数据库|存储|云盘|备份|同步|文件/i,
    spec: { icon: "database", tone: "lagoon" },
  },
  {
    match:
      /\bdata\b|chart|\bstats?\b|statistics|finance|financial|equity|stock|trading|quant|\bdcf\b|valuation|metric|dashboard|分析|统计|金融|股票|交易|数据/i,
    spec: { icon: "chart", tone: "lagoon" },
  },
  {
    match:
      /browser|browse|scrap|crawl|playwright|\bseo\b|\bweb\b|http|\burl\b|search|\bfetch\b|浏览|爬虫|网页|搜索/i,
    spec: { icon: "globe", tone: "lagoon" },
  },
  {
    match:
      /research|paper|wiki|knowledge|science|\bdocs?\b|\bpdf\b|\bdocx\b|\bxlsx\b|\bpptx\b|report|writing|writer|\bnotes?\b|notion|education|course|tutor|学术|论文|研究|知识|文档|写作|报告|教育|课程/i,
    spec: { icon: "book", tone: "lagoon" },
  },
  {
    match:
      /design|figma|canva|visual|brand|palette|creative|canvas|sketch|illustration|uiux|设计|视觉|创意|画布/i,
    spec: { icon: "pen", tone: "coral" },
  },
  {
    match:
      /project|kanban|sprint|\bokr\b|\btasks?\b|\btodos?\b|planner|\bjira\b|linear|calendar|meeting|项目|任务|计划|日程|会议/i,
    spec: { icon: "kanban", tone: "violet" },
  },
  {
    match:
      /workflow|pipeline|automation|routine|trigger|\bcron\b|\bn8n\b|zapier|homeassistant|工作流|自动化|定时|编排/i,
    spec: { icon: "bolt", tone: "amber" },
  },
  {
    match:
      /\bcode\b|coding|\bgit\b|github|gitlab|devops|\bk8s\b|docker|\bcli\b|terminal|shell|\bssh\b|\bapis?\b|frontend|backend|typescript|python|\btests?\b|debug|shizuku|\badb\b|编程|开发|代码|终端|部署|运维|调试/i,
    spec: { icon: "terminal", tone: "graphite" },
  },
  {
    match:
      /\bchat\b|message|slack|discord|telegram|feishu|lark|dingtalk|wechat|community|social|\bteam\b|marketing|\bcopy\b|copywrit|社区|广场|聊天|协作|团队|营销/i,
    spec: { icon: "people", tone: "ocean" },
  },
  {
    match:
      /agent|\bbot\b|swarm|\bllm\b|model|openai|gemini|claude|codex|opencode|evolution|\bai\b|智能体|模型|进化/i,
    spec: { icon: "echo-brand", tone: "brand" },
  },
];

function normalizeSearchText(parts: Array<string | null | undefined>): string {
  return parts
    .filter(Boolean)
    .join(" ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .toLowerCase();
}

function defaultSpecForKind(kind?: string | null): EchoEntityIconSpec {
  switch ((kind ?? "").trim().toLowerCase()) {
    case "skill":
    case "tool":
      return { icon: "bolt", tone: "brand" };
    case "app":
    case "miniapp":
    case "personal-app":
      return { icon: "grid", tone: "ocean" };
    case "engine":
      return { icon: "terminal", tone: "graphite" };
    case "agent":
      return { icon: "echo-brand", tone: "brand" };
    case "plugin":
    case "connector":
    case "mcp":
    default:
      return { icon: "puzzle", tone: "violet" };
  }
}

export function resolveEchoEntityIcon({
  id,
  name,
  category,
  tags,
  kind,
  iconKey,
}: EchoEntityIconInput): EchoEntityIconSpec {
  for (const candidate of [iconKey, id]) {
    const key = candidate?.trim().toLowerCase();
    if (key && EXACT_ENTITY_MAP[key]) {
      return EXACT_ENTITY_MAP[key]!;
    }
  }

  const primaryText = normalizeSearchText([id, name, iconKey]);
  if (primaryText) {
    const matched = SEMANTIC_RULES.find(({ match }) => match.test(primaryText));
    if (matched) return matched.spec;
  }

  const secondaryText = normalizeSearchText([category, ...(tags ?? [])]);
  if (secondaryText) {
    const matched = SEMANTIC_RULES.find(({ match }) =>
      match.test(secondaryText),
    );
    if (matched) return matched.spec;
  }

  return defaultSpecForKind(kind);
}

const SIZE_CLASSES = {
  xs: "size-6",
  sm: "size-8",
  md: "size-9",
  lg: "size-10",
  xl: "size-12",
} as const;

export type EchoEntityIconSize = keyof typeof SIZE_CLASSES;

export interface EchoEntityIconProps extends EchoEntityIconInput {
  iconUrl?: string | null;
  brandSlot?: ReactNode;
  size?: EchoEntityIconSize;
  className?: string;
  imgTestId?: string;
}

export const EchoEntityIcon = memo(function EchoEntityIcon({
  id,
  name,
  category,
  tags,
  kind,
  iconKey,
  iconUrl,
  brandSlot,
  size = "md",
  className,
  imgTestId,
}: EchoEntityIconProps) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [iconUrl]);

  const resolved = resolveEchoEntityIcon({
    id,
    name,
    category,
    tags,
    kind,
    iconKey,
  });

  const showImage = !brandSlot && Boolean(iconUrl) && !imgFailed;
  const showFrostedPlate = Boolean(brandSlot) || showImage;

  return (
    <span
      aria-hidden="true"
      data-slot="echo-entity-icon"
      data-echo-glass-icon={resolved.icon}
      data-echo-tone={resolved.tone}
      className={cn(
        "relative inline-grid shrink-0 place-items-center overflow-hidden rounded-[22.5%] select-none",
        "shadow-[0_1px_2px_rgba(0,0,0,0.14),0_4px_10px_-3px_rgba(0,0,0,0.22)]",
        SIZE_CLASSES[size],
        showFrostedPlate &&
          "bg-gradient-to-br from-white/95 to-slate-100/90 ring-1 ring-inset ring-black/10 dark:from-slate-800/95 dark:to-slate-900/95 dark:ring-white/15",
        className,
      )}
    >
      {showFrostedPlate && (
        <span className="pointer-events-none absolute inset-x-[12%] top-0 h-[1px] bg-gradient-to-r from-transparent via-white/80 to-transparent dark:via-white/35" />
      )}
      {brandSlot ? (
        <span className="relative z-10 grid size-full place-items-center p-[14%]">
          {brandSlot}
        </span>
      ) : showImage ? (
        <img
          src={iconUrl ?? undefined}
          alt=""
          data-testid={imgTestId}
          className="relative z-10 size-full object-contain p-[14%]"
          loading="lazy"
          onError={() => setImgFailed(true)}
        />
      ) : (
        <EchoAppIcon
          icon={resolved.icon}
          variant="square"
          className="block size-full"
        />
      )}
    </span>
  );
});
