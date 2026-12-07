import type { EchoGlassIconId } from "@/core/icons/echo-glass-icons";

export interface FileIntentAction {
  id: string;
  label: string;
  prompt: string;
}

export type InstantDesktopActionKind =
  | "theme-dark"
  | "theme-light"
  | "open-tv"
  | "open-settings"
  | "open-finder"
  | "open-photos"
  | "open-hub"
  | "open-browser"
  | "open-launchpad"
  | "open-workspace-mode"
  | "open-computer-console"
  | "open-automation-setup"
  | "open-latest-result"
  | "region-capture"
  | "open-ephemeral-compare"
  | "layout-coding"
  | "layout-research"
  | "layout-focus"
  | "search-browser"
  | "open-url"
  | "search-photos";

export interface SlashOfficeCommand {
  command: string;
  label: string;
  hint: string;
  action: InstantDesktopAction;
}

export const SLASH_OFFICE_COMMANDS: readonly SlashOfficeCommand[] = [
  {
    command: "/coding",
    label: "编程双栏",
    hint: "工作台 + 浏览器",
    action: {
      kind: "layout-coding",
      label: "切换：编程双栏（工作台 + 浏览器）",
      hint: "Enter",
      icon: "grid",
    },
  },
  {
    command: "/research",
    label: "调研双栏",
    hint: "工作台 + 文件",
    action: {
      kind: "layout-research",
      label: "切换：调研双栏（工作台 + 文件）",
      hint: "Enter",
      icon: "grid",
    },
  },
  {
    command: "/focus",
    label: "极简专注",
    hint: "全屏工作台",
    action: {
      kind: "layout-focus",
      label: "切换：极简专注（全屏工作台）",
      hint: "Enter",
      icon: "checklist",
    },
  },
  {
    command: "/browser",
    label: "AI 浏览器",
    hint: "打开独立浏览器",
    action: {
      kind: "open-browser",
      label: "打开 AI 浏览器",
      hint: "Enter",
      icon: "globe",
    },
  },
  {
    command: "/files",
    label: "文件管理器",
    hint: "浏览 NAS 与本地文件",
    action: {
      kind: "open-finder",
      label: "打开文件管理器",
      hint: "Enter",
      icon: "folder",
    },
  },
  {
    command: "/point",
    label: "圈选屏幕",
    hint: "框选屏幕区域直达意图",
    action: {
      kind: "region-capture",
      label: "开启屏幕区域圈选指代",
      hint: "Enter",
      icon: "search",
    },
  },
  {
    command: "/ui",
    label: "瞬态决策台",
    hint: "打开即时交互微界面",
    action: {
      kind: "open-ephemeral-compare",
      label: "打开即时生成决策微界面",
      hint: "Enter",
      icon: "checklist",
    },
  },
];

export type InstantSettingsSection =
  | "account"
  | "appearance"
  | "wallpaper"
  | "models"
  | "agent";

export interface InstantDesktopAction {
  kind: InstantDesktopActionKind;
  label: string;
  hint: string;
  icon: EchoGlassIconId;
  payload?: string;
  settingsSection?: InstantSettingsSection;
}

export interface IntentPlanStep {
  id: string;
  title: string;
  capability: string;
}

export interface DesktopMomentSummary {
  eyebrow: string;
  hint: string;
}

type FileCategory = "image" | "document" | "media" | "data" | "code" | "generic";

const IMAGE_EXT = /\.(?:png|jpe?g|webp|gif|heic|bmp|svg|avif)$/i;
const DOC_EXT = /\.(?:pdf|md|mdx|txt|docx?|rtf|pptx?)$/i;
const MEDIA_EXT = /\.(?:mp4|mkv|mov|webm|avi|mp3|wav|m4a|flac|aac)$/i;
const DATA_EXT = /\.(?:csv|tsv|xlsx?|json|parquet)$/i;
const CODE_EXT = /\.(?:tsx?|jsx?|py|rs|go|java|cpp|c|h|log|ya?ml|toml|sql|sh|css)$/i;

const FILE_ACTION_CATALOG: Record<FileCategory, readonly FileIntentAction[]> = {
  image: [
    {
      id: "image-summary",
      label: "识别关键信息",
      prompt: "请识别这些图片里的关键信息，用要点总结给我",
    },
    {
      id: "image-ocr",
      label: "提取文字并整理",
      prompt: "请提取图片中的文字内容并整理成结构化笔记",
    },
    {
      id: "image-album",
      label: "归档到家庭相册",
      prompt: "帮我按主题和拍摄时间整理这些图片，并给出相册归档建议",
    },
  ],
  document: [
    {
      id: "doc-takeaways",
      label: "提炼要点与待办",
      prompt: "请阅读这份文档，提炼核心结论和下一步待办清单",
    },
    {
      id: "doc-knowledge",
      label: "存入知识库索引",
      prompt: "帮我整理这份文档的摘要和标签，并存入知识库以便后续检索",
    },
    {
      id: "doc-polish",
      label: "翻译并润色",
      prompt: "请优化这份文档的表达结构，如含外文则提供清晰中文译文",
    },
  ],
  media: [
    {
      id: "media-summary",
      label: "总结音视频要点",
      prompt: "请分析这些音视频文件的内容主题，整理一份简明摘要",
    },
    {
      id: "media-tv",
      label: "投送到客厅大屏",
      prompt: "帮我把这段视频整理好并准备投送到客厅娱乐模式大屏播放",
    },
  ],
  data: [
    {
      id: "data-trends",
      label: "分析趋势与异常",
      prompt: "请分析这些数据文件的核心指标、变化趋势和潜在异常点",
    },
    {
      id: "data-report",
      label: "生成可视化报告",
      prompt: "请基于这份数据生成清晰的分析结论与汇报摘要",
    },
  ],
  code: [
    {
      id: "code-debug",
      label: "排查问题与根因",
      prompt: "请检查这些代码或日志文件，定位关键错误并给出修复建议",
    },
    {
      id: "code-explain",
      label: "解释架构与逻辑",
      prompt: "请简明讲解这些文件的核心逻辑、依赖关系与潜在风险",
    },
  ],
  generic: [
    {
      id: "generic-analyze",
      label: "分析内容并总结",
      prompt: "请分析我投喂的文件并告诉我关键结论和建议",
    },
    {
      id: "generic-organize",
      label: "按类型归档整理",
      prompt: "请帮我检查这些文件的内容并给出合理的归档分类方案",
    },
  ],
};

function classifyFile(file: { name: string; type?: string }): FileCategory {
  const mime = (file.type ?? "").toLowerCase();
  const name = file.name.trim();
  if (mime.startsWith("image/") || IMAGE_EXT.test(name)) return "image";
  if (mime.startsWith("video/") || mime.startsWith("audio/") || MEDIA_EXT.test(name)) {
    return "media";
  }
  if (DATA_EXT.test(name) || mime.includes("spreadsheet") || mime === "text/csv") {
    return "data";
  }
  if (CODE_EXT.test(name)) return "code";
  if (mime === "application/pdf" || DOC_EXT.test(name) || mime.startsWith("text/")) {
    return "document";
  }
  return "generic";
}

/**
 * Infer 1-click contextual intent actions directly from dropped or pasted files
 * so everyday workflows need zero typing.
 */
export function inferFileIntentActions(
  files: readonly { name: string; type?: string }[],
): FileIntentAction[] {
  if (files.length === 0) return [];
  const counts = new Map<FileCategory, number>();
  for (const file of files) {
    const cat = classifyFile(file);
    counts.set(cat, (counts.get(cat) ?? 0) + 1);
  }
  const priority: readonly FileCategory[] = [
    "image",
    "document",
    "data",
    "media",
    "code",
    "generic",
  ];
  let best: FileCategory = "generic";
  let bestScore = 0;
  for (const cat of priority) {
    const count = counts.get(cat) ?? 0;
    if (cat !== "generic" && count > bestScore) {
      best = cat;
      bestScore = count;
    }
  }
  return [...FILE_ACTION_CATALOG[best]].slice(0, 3);
}

const INSTANT_ACTION_RULES: ReadonlyArray<{
  pattern: RegExp;
  action: Omit<InstantDesktopAction, "hint">;
}> = [
  {
    pattern: /^(?:(?:切(?:换到?|到)|调成|开启|打开)\s*)?(?:深色|暗黑|夜间|神经玻璃)(?:模式|主题)?$/,
    action: {
      kind: "theme-dark",
      label: "切换为神经玻璃深色主题",
      icon: "gear",
    },
  },
  {
    pattern: /^(?:(?:切(?:换到?|到)|调成|开启|打开)\s*)?(?:浅色|雪白|亮色|白天)(?:模式|主题)?$/,
    action: {
      kind: "theme-light",
      label: "切换为雪白浅色主题",
      icon: "gear",
    },
  },
  {
    pattern: /^(?:(?:切(?:换到?|到)|进入|打开)\s*(?:娱乐模式|客厅(?:模式|大屏)?|电视(?:模式)?|大屏(?:模式)?)|看电影|影院模式)$/,
    action: {
      kind: "open-tv",
      label: "切换到客厅娱乐模式",
      icon: "play",
    },
  },
  {
    pattern: /^(?:(?:打开|进入|去|点开|查看)\s*)?(?:换壁纸|换桌面壁纸|更换壁纸|换个壁纸|壁纸设置)$/,
    action: {
      kind: "open-settings",
      settingsSection: "wallpaper",
      label: "打开壁纸设置",
      icon: "picture",
    },
  },
  {
    pattern: /^(?:(?:打开|进入|去|点开|查看)\s*)?(?:配置模型|模型设置|切换模型|大模型设置|模型配置)$/,
    action: {
      kind: "open-settings",
      settingsSection: "models",
      label: "打开模型配置",
      icon: "helix",
    },
  },
  {
    pattern: /^(?:(?:打开|进入|去|点开|查看)\s*)?(?:外观设置|主题设置|外观配置)$/,
    action: {
      kind: "open-settings",
      settingsSection: "appearance",
      label: "打开外观设置",
      icon: "gear",
    },
  },
  {
    pattern: /^(?:(?:打开|进入|去|点开|查看)\s*)?(?:智能体设置|Agent\s*设置)$/i,
    action: {
      kind: "open-settings",
      settingsSection: "agent",
      label: "打开智能体设置",
      icon: "chat",
    },
  },
  {
    pattern: /^(?:(?:打开|进入|查看)\s*)?(?:系统设置|设备设置|设置)$/,
    action: {
      kind: "open-settings",
      label: "打开系统设置",
      icon: "gear",
    },
  },
  {
    pattern: /^(?:打开|进入|查看)\s*(?:文件|文件管理器|访达|磁盘|NAS|共享文件)$/i,
    action: {
      kind: "open-finder",
      label: "打开文件管理器",
      icon: "folder",
    },
  },
  {
    pattern: /^(?:打开|进入|查看)\s*(?:照片|相册|家庭相册)$/,
    action: {
      kind: "open-photos",
      label: "打开家庭相册",
      icon: "flower",
    },
  },
  {
    pattern: /^(?:打开|进入|浏览)\s*(?:ECHO\s*Hub|应用商店|应用中心|插件市场|商店)$/i,
    action: {
      kind: "open-hub",
      label: "打开 ECHO Hub",
      icon: "bag",
    },
  },
  {
    pattern: /^(?:打开|启动)\s*(?:AI\s*)?浏览器$/i,
    action: {
      kind: "open-browser",
      label: "打开 AI 浏览器",
      icon: "globe",
    },
  },
  {
    pattern: /^(?:打开|显示)\s*(?:应用库|启动台|全部应用)$/,
    action: {
      kind: "open-launchpad",
      label: "打开应用库",
      icon: "grid",
    },
  },
  {
    pattern: /^(?:打开|展开|切(?:换到?|到)|查看)\s*(?:任务视图|多窗口工作台|任务卡片)$/,
    action: {
      kind: "open-workspace-mode",
      label: "展开任务视图",
      icon: "checklist",
    },
  },
  {
    pattern: /^(?:(?:打开|进入|查看|显示)\s*)?(?:电脑自动化(?:控制台)?|自动化操控台|电脑操控台|操控台|实况接管(?:浮窗|窗口)?|查看实时操作画面)$/,
    action: {
      kind: "open-computer-console",
      label: "打开电脑自动化控制台",
      icon: "monitor",
    },
  },
  {
    pattern: /^(?:(?:打开|进入|配置|设置|检查|查看)\s*)?(?:自动化(?:引导|向导|权限|就绪|配置|设置)|配置(?:电脑)?自动化|检查(?:电脑)?自动化(?:权限)?|Chrome\s*(?:扩展)?中继(?:引导|向导|配置))$/i,
    action: {
      kind: "open-automation-setup",
      label: "打开自动化就绪向导",
      icon: "gear",
    },
  },
  {
    pattern: /^(?:(?:打开|查看|展开|显示)\s*)?(?:最近(?:一条)?(?:任务)?结果|微界面(?:结果)?|上一次结果|刚刚的结果)$/,
    action: {
      kind: "open-latest-result",
      label: "打开最近结果微界面",
      icon: "checklist",
    },
  },
];

const URL_IN_TEXT_RE = /https?:\/\/[^\s"'<>`]+/i;
const MULTI_STEP_GUARD_RE =
  /(?:然后|并且|接着|最后|同时|顺便|汇总|写报告|写一份|写个|生成报告|比价|分析|整理|对比)/;
const PLAN_CUE_RE =
  /(?:然后|并且|接着|最后|同时|顺便|以及|比价|对比|汇总|总结并|整理并|生成(?:一份|可视化)?报告|写(?:一份|个)?(?:报告|周报|总结)|归档)/;

/**
 * Extract the first normalized http/https URL from user intent text.
 */
export function extractIntentUrl(rawInput: string): string | null {
  const match = URL_IN_TEXT_RE.exec(rawInput);
  if (!match) return null;
  const cleaned = match[0].replace(/[,.;:!?。，、；：！？）》】]+$/g, "");
  if (!/^https?:\/\/(?:localhost|[a-z0-9-]+(?:\.[a-z0-9-]+)+)/i.test(cleaned)) {
    return null;
  }
  return cleaned;
}

/**
 * Build zero-typing URL intent suggestions when a web link is pasted or typed.
 */
export function inferUrlIntentActions(url: string): FileIntentAction[] {
  return [
    {
      id: "url-summary",
      label: "读取并提炼网页要点",
      prompt: `请访问并读取 ${url} ，提炼页面核心内容与要点`,
    },
    {
      id: "url-extract",
      label: "提取页面核心数据与链接",
      prompt: `请抓取 ${url} 中的关键信息、结构化数据与相关参考链接并整理给我`,
    },
  ];
}

/**
 * Resolve explicit short or parameterized local OS commands for zero-latency
 * execution without an LLM roundtrip, while keeping multi-step Agent tasks untouched.
 */
export function resolveInstantDesktopAction(
  rawInput: string,
): InstantDesktopAction | null {
  const normalized = rawInput.trim().replace(/[\s。！!？?]+$/g, "");
  if (!normalized || normalized.length > 96) return null;

  if (normalized.startsWith("/")) {
    const slashLower = normalized.toLowerCase();
    const aliasMap: ReadonlyArray<[RegExp, string]> = [
      [/^\/(?:coding|split|编程|编程双栏)$/, "/coding"],
      [/^\/(?:research|调研|调研双栏)$/, "/research"],
      [/^\/(?:focus|专注|极简专注)$/, "/focus"],
      [/^\/(?:browser|浏览器)$/, "/browser"],
      [/^\/(?:files|finder|文件)$/, "/files"],
    ];
    for (const [pattern, cmdKey] of aliasMap) {
      if (pattern.test(slashLower)) {
        const hit = SLASH_OFFICE_COMMANDS.find((c) => c.command === cmdKey);
        if (hit) return hit.action;
      }
    }
  }

  const urlMatch = /^(?:(?:打开|访问|浏览)\s*)?(https?:\/\/[^\s]+)$/i.exec(
    normalized,
  );
  if (urlMatch) {
    const cleanUrl = extractIntentUrl(urlMatch[1]!);
    if (cleanUrl) {
      return {
        kind: "open-url",
        label: "在 AI 浏览器中打开链接",
        payload: cleanUrl,
        icon: "globe",
        hint: "Alt+Enter",
      };
    }
  }

  if (normalized.length <= 28) {
    for (const rule of INSTANT_ACTION_RULES) {
      if (rule.pattern.test(normalized)) {
        return { ...rule.action, hint: "Alt+Enter" };
      }
    }
  }

  if (!MULTI_STEP_GUARD_RE.test(normalized)) {
    const photoMatch =
      /^(?:找照片|搜照片|搜相册|在相册(?:里|中)?找)\s+(.+)$/.exec(normalized) ??
      /^(?:找照片|搜照片|搜相册)(.+)$/.exec(normalized);
    if (photoMatch) {
      const query = photoMatch[1]!.trim();
      if (query.length >= 1 && query.length <= 36) {
        return {
          kind: "search-photos",
          label: `在家庭相册中搜索：${query}`,
          payload: query,
          icon: "flower",
          hint: "Alt+Enter",
        };
      }
    }

    const searchMatch =
      /^(?:搜索|搜一下|查一下|帮我查|浏览器搜索)\s+(.+)$/.exec(normalized) ??
      /^(?:搜索|搜一下|查一下|帮我查|浏览器搜索)(.+)$/.exec(normalized);
    if (searchMatch) {
      const query = searchMatch[1]!.trim();
      if (query.length >= 1 && query.length <= 48) {
        return {
          kind: "search-browser",
          label: `用 AI 浏览器搜索：${query}`,
          payload: query,
          icon: "globe",
          hint: "Alt+Enter",
        };
      }
    }
  }

  return null;
}

export function resolveDesktopMoment(
  hour: number,
  activeCount: number,
): DesktopMomentSummary {
  let eyebrow = "深夜静谧 · 低打扰专注空间";
  if (hour >= 5 && hour < 11) {
    eyebrow = "早安 · 开启今日意图";
  } else if (hour >= 11 && hour < 14) {
    eyebrow = "午间专注 · 随时派发与核对";
  } else if (hour >= 14 && hour < 18) {
    eyebrow = "下午工作台 · 高效推进中";
  } else if (hour >= 18 && hour < 22) {
    eyebrow = "晚间时刻 · 收尾或轻松探索";
  }

  const hint =
    activeCount > 0
      ? `${activeCount} 项后台任务持续运行中 · 拖放文件即可随时加塞协作`
      : "支持全桌面拖放 / 贴图直达 · Alt+Enter 秒开本地功能";

  return { eyebrow, hint };
}

/**
 * Infer a lightweight deterministic step preview before dispatching complex
 * multi-file, URL+task, or multi-clause Agent intents.
 */
export function inferIntentPlanPreview(
  rawInput: string,
  files: readonly { name: string; type?: string }[],
  targetLabel?: string | null,
): IntentPlanStep[] | null {
  if (resolveInstantDesktopAction(rawInput)) return null;

  const trimmed = rawInput.trim();
  const cleanTarget = targetLabel?.trim() || "";
  const detectedUrl = extractIntentUrl(trimmed);
  const categories = new Set(files.map((file) => classifyFile(file)));
  const hasMultiStepCue = PLAN_CUE_RE.test(trimmed);

  const steps: IntentPlanStep[] = [];
  if (cleanTarget && trimmed.length >= 2) {
    steps.push({
      id: "bind-target",
      title: `锁定目标「${cleanTarget}」并执行预演校验`,
      capability: "受控自动化",
    });
  }
  if (categories.has("data")) {
    steps.push({
      id: "step-data",
      title: "解析数据表指标与结构异常",
      capability: "本地数据解析",
    });
  }
  if (categories.has("image")) {
    steps.push({
      id: "step-image",
      title: "识别图片文字与视觉关键要素",
      capability: "视觉 / OCR",
    });
  }
  if (categories.has("document")) {
    steps.push({
      id: "step-doc",
      title: "读取文档上下文与核心约束",
      capability: "文档理解",
    });
  }
  if (categories.has("code")) {
    steps.push({
      id: "step-code",
      title: "检查代码/日志上下文与关联定义",
      capability: "工程工作区",
    });
  }
  if (categories.has("media")) {
    steps.push({
      id: "step-media",
      title: "提取音视频元信息与关键片段",
      capability: "媒体解析",
    });
  }
  if (files.length > 0 && steps.length === 0) {
    steps.push({
      id: "step-files",
      title: "读取附件内容并识别文件类型",
      capability: "文件分析",
    });
  }
  if (detectedUrl) {
    steps.push({
      id: "step-web",
      title: "沙箱访问目标网页并隔离不可信内容",
      capability: "Sentinel 沙箱网页",
    });
  }

  if (/(?:比价|对比)/.test(trimmed)) {
    steps.push({
      id: "step-compare",
      title: "横向比对关键差异与推荐结论",
      capability: "多源对照",
    });
  } else if (/(?:报告|周报|汇报|清单|待办|笔记)/.test(trimmed)) {
    steps.push({
      id: "step-report",
      title: "生成结构化结论报告与后续待办",
      capability: "智能合成",
    });
  } else if (/(?:归档|整理|存入)/.test(trimmed) && (files.length > 0 || hasMultiStepCue)) {
    steps.push({
      id: "step-organize",
      title: "生成安全归档方案并按权限核验执行",
      capability: "工作区权限",
    });
  } else if (
    steps.length >= 1 &&
    (hasMultiStepCue || files.length >= 2 || Boolean(detectedUrl && trimmed.replace(detectedUrl, "").trim().length >= 2))
  ) {
    steps.push({
      id: "step-deliver",
      title: "整合多源信息并输出可执行结论",
      capability: "智能汇总",
    });
  }

  if (steps.length === 0 && hasMultiStepCue && trimmed.length >= 8) {
    steps.push(
      {
        id: "step-gather",
        title: "检索并汇聚相关上下文与工作区信息",
        capability: "上下文收集",
      },
      {
        id: "step-deliver",
        title: "按步骤约束执行并汇总结果",
        capability: "任务编排",
      },
    );
  }

  if (cleanTarget && trimmed.length >= 2 && steps.length === 1) {
    steps.push({
      id: "step-preview-exec",
      title: "执行操作预演并在高危输入前请求确认",
      capability: "预演与接管",
    });
  }

  return steps.length >= 2 ? steps.slice(0, 4) : null;
}
