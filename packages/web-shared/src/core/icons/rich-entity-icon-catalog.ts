/**
 * Rich Liquid Glass entity icon resolver for HUB plugins, skills, and connectors.
 *
 * Assigns crisp semantic iconography across 97 curated glyphs x 12 Liquid Glass
 * palettes so 250+ skills and plugins avoid collapsing onto a handful of icons.
 */

export type RichPaletteKey =
  | "sky"
  | "ocean"
  | "indigo"
  | "violet"
  | "fuchsia"
  | "rose"
  | "coral"
  | "amber"
  | "emerald"
  | "teal"
  | "cyan"
  | "slate";

export interface RichPaletteSpec {
  stops: readonly [string, string, string];
  shadow: string;
}

export const RICH_GLASS_PALETTES: Record<RichPaletteKey, RichPaletteSpec> = {
  sky: { stops: ["#38BDF8", "#0284C7", "#075985"], shadow: "#082F49" },
  ocean: { stops: ["#60A5FA", "#2563EB", "#1D4ED8"], shadow: "#172554" },
  indigo: { stops: ["#818CF8", "#4F46E5", "#3730A3"], shadow: "#1E1B4B" },
  violet: { stops: ["#A78BFA", "#7C3AED", "#5B21B6"], shadow: "#2E1065" },
  fuchsia: { stops: ["#E879F9", "#C026D3", "#86198F"], shadow: "#4A044E" },
  rose: { stops: ["#FB7185", "#E11D48", "#9F1239"], shadow: "#4C0519" },
  coral: { stops: ["#FF8A65", "#EA4C56", "#B71C3B"], shadow: "#5A0B21" },
  amber: { stops: ["#FBBF24", "#E67E17", "#B44B09"], shadow: "#5C2406" },
  emerald: { stops: ["#34D399", "#059669", "#065F46"], shadow: "#022C22" },
  teal: { stops: ["#2DD4BF", "#0D9488", "#115E59"], shadow: "#042F2E" },
  cyan: { stops: ["#22D3EE", "#0891B2", "#155E75"], shadow: "#083344" },
  slate: { stops: ["#64748B", "#3B4758", "#1E293B"], shadow: "#0F172A" },
};

export const RICH_PALETTE_KEYS = Object.keys(
  RICH_GLASS_PALETTES,
) as readonly RichPaletteKey[];

export type RichGlyphKey =
  | "Activity"
  | "Aperture"
  | "BarChart3"
  | "Binary"
  | "Blocks"
  | "BookMarked"
  | "BookOpen"
  | "Bot"
  | "Box"
  | "Boxes"
  | "Brain"
  | "Bug"
  | "Cable"
  | "Calculator"
  | "Calendar"
  | "Camera"
  | "CandlestickChart"
  | "CheckSquare"
  | "CircuitBoard"
  | "Clapperboard"
  | "Clock"
  | "CloudUpload"
  | "Code2"
  | "Compass"
  | "Cpu"
  | "Database"
  | "Download"
  | "Eye"
  | "Feather"
  | "FileCode2"
  | "FileSpreadsheet"
  | "FileText"
  | "Film"
  | "FlaskConical"
  | "Focus"
  | "FolderOpen"
  | "Gauge"
  | "GitBranch"
  | "Glasses"
  | "Globe"
  | "GraduationCap"
  | "Handshake"
  | "HardDrive"
  | "Headphones"
  | "Heart"
  | "Hexagon"
  | "Image"
  | "Kanban"
  | "KeyRound"
  | "Languages"
  | "Layers"
  | "Lightbulb"
  | "LineChart"
  | "Link2"
  | "Lock"
  | "Mail"
  | "Megaphone"
  | "MessageSquare"
  | "MessageSquareCode"
  | "Mic"
  | "Microscope"
  | "Monitor"
  | "MousePointerClick"
  | "Music"
  | "Network"
  | "Orbit"
  | "Palette"
  | "PenLine"
  | "PenTool"
  | "Plug"
  | "Presentation"
  | "Puzzle"
  | "Radar"
  | "Radio"
  | "Scale"
  | "ScanEye"
  | "Search"
  | "Server"
  | "Settings2"
  | "Shapes"
  | "ShieldCheck"
  | "ShoppingBag"
  | "Sliders"
  | "Smartphone"
  | "Sparkles"
  | "Sun"
  | "Table2"
  | "Target"
  | "Terminal"
  | "TrendingUp"
  | "Upload"
  | "Video"
  | "Wand2"
  | "Webhook"
  | "Workflow"
  | "Wrench"
  | "Zap";

export interface RichEntityIconSpec {
  glyph: RichGlyphKey;
  palette: RichPaletteKey;
}

export interface RichEntityIconInput {
  id?: string | null;
  name?: string | null;
  category?: string | null;
  description?: string | null;
  tags?: readonly string[] | null;
  kind?: string | null;
  iconKey?: string | null;
}

/** Zero-collision overrides for PluginHub plugins, un-imaged capabilities, and flagship skills. */
export const EXACT_RICH_ICONS: Readonly<Record<string, RichEntityIconSpec>> = {
  // 15 PluginHub plugins
  computer_control: { glyph: "Monitor", palette: "ocean" },
  documents: { glyph: "FileText", palette: "ocean" },
  pdf: { glyph: "BookOpen", palette: "coral" },
  presentations: { glyph: "Presentation", palette: "amber" },
  spreadsheets: { glyph: "Table2", palette: "emerald" },
  project_wiki: { glyph: "BookMarked", palette: "teal" },
  browser_control: { glyph: "Globe", palette: "cyan" },
  clip_studio: { glyph: "Clapperboard", palette: "rose" },
  director_stage: { glyph: "Film", palette: "violet" },
  comfyui_bridge: { glyph: "Workflow", palette: "indigo" },
  github: { glyph: "GitBranch", palette: "slate" },
  knowledge_storage: { glyph: "Database", palette: "teal" },
  mx2025_viewer: { glyph: "MessageSquareCode", palette: "sky" },
  paper_trading_replica: { glyph: "CandlestickChart", palette: "emerald" },
  whale_eye: { glyph: "Radar", palette: "indigo" },

  // 25 CapabilityMarket items without custom icon images
  "coating-ai": { glyph: "Layers", palette: "indigo" },
  "projection-optics": { glyph: "Focus", palette: "cyan" },
  "lighttools-control": { glyph: "Sun", palette: "amber" },
  "solidworks-control": { glyph: "Box", palette: "coral" },
  "blender-control": { glyph: "Boxes", palette: "amber" },
  "kicad-control": { glyph: "CircuitBoard", palette: "emerald" },
  "zemax-control": { glyph: "Aperture", palette: "violet" },
  "lens-toolkit": { glyph: "Glasses", palette: "teal" },
  "rea-control": { glyph: "Binary", palette: "slate" },
  "unified-computer-use": { glyph: "MousePointerClick", palette: "ocean" },
  "neon-postgres": { glyph: "Database", palette: "emerald" },
  netlify: { glyph: "CloudUpload", palette: "teal" },
  render: { glyph: "Server", palette: "violet" },
  hubspot: { glyph: "Handshake", palette: "coral" },
  "hugging-face": { glyph: "Bot", palette: "amber" },
  deepnote: { glyph: "BarChart3", palette: "ocean" },
  hex: { glyph: "Hexagon", palette: "violet" },
  "codex-app-tools": { glyph: "Wrench", palette: "slate" },
  "codex-hotspot-client": { glyph: "Radio", palette: "sky" },
  "freebuff-cli": { glyph: "Terminal", palette: "indigo" },
  "freebuff2api-community": { glyph: "Cable", palette: "fuchsia" },
  "codex-marketplace:adobe@openai-curated": { glyph: "Palette", palette: "coral" },
  "codex-marketplace:lovable@openai-curated": { glyph: "Heart", palette: "rose" },
  "codex-marketplace:consensus@openai-curated": {
    glyph: "GraduationCap",
    palette: "ocean",
  },
  "codex-marketplace:higgsfield@openai-curated": {
    glyph: "Wand2",
    palette: "violet",
  },

  // Prominent local & cloud skill slugs
  "skill-creator": { glyph: "Wand2", palette: "indigo" },
  "plugin-creator": { glyph: "Plug", palette: "violet" },
  "app-creator": { glyph: "Blocks", palette: "sky" },
  "agent-generator": { glyph: "Bot", palette: "cyan" },
  "agent-visual-kit": { glyph: "Shapes", palette: "fuchsia" },
  docx: { glyph: "FileText", palette: "sky" },
  xlsx: { glyph: "FileSpreadsheet", palette: "emerald" },
  pptx: { glyph: "Presentation", palette: "coral" },
  "frontend-design": { glyph: "Palette", palette: "rose" },
  "api-doc-gen": { glyph: "BookOpen", palette: "indigo" },
  "api-and-interface-design": { glyph: "Webhook", palette: "cyan" },
  "api-shape-explorer": { glyph: "Compass", palette: "teal" },
  "academic-paper-expert": { glyph: "GraduationCap", palette: "ocean" },
  "ad-copywriter": { glyph: "Feather", palette: "coral" },
  "ad-creative": { glyph: "Megaphone", palette: "amber" },
  "auto-hypothesis-test": { glyph: "FlaskConical", palette: "violet" },
  "auto-stat-test": { glyph: "Activity", palette: "emerald" },
  "backend-building": { glyph: "Server", palette: "slate" },
  "agnes-image-generate": { glyph: "Image", palette: "fuchsia" },
  "agnes-video-generate": { glyph: "Video", palette: "rose" },
  "agnes-video-poll": { glyph: "Clock", palette: "sky" },
};

interface RichSemanticRule {
  match: RegExp;
  glyphs: readonly RichGlyphKey[];
  palettes: readonly RichPaletteKey[];
}

const RICH_SEMANTIC_RULES: readonly RichSemanticRule[] = [
  // Optics, photonics, 3D CAD, PCB, and hardware engineering
  {
    match:
      /\b(zemax|lighttools|optic|optics|lens|coating|photonics|raytrace)\b|光学|镀膜|透镜|镜头|光路/,
    glyphs: ["Aperture", "Focus", "Sun", "Glasses", "Layers"],
    palettes: ["cyan", "indigo", "amber", "violet", "teal"],
  },
  {
    match:
      /\b(kicad|pcb|schematic|circuit|fpga|hardware|embedded)\b|电路|主板|硬件|单片机/,
    glyphs: ["CircuitBoard", "Cpu", "Binary"],
    palettes: ["emerald", "teal", "slate"],
  },
  {
    match:
      /\b(solidworks|blender|cad|3d|mesh|shader|webgl|threejs)\b|三维|建模|渲染|机械/,
    glyphs: ["Box", "Boxes", "Hexagon", "Shapes"],
    palettes: ["coral", "amber", "violet", "cyan"],
  },
  // Security, compliance, legal
  {
    match:
      /\b(security|audit|auth|oauth|jwt|crypto|encrypt|vuln|cve|privacy|firewall|secret|rbac)\b|安全|审计|鉴权|加密|漏洞|隐私|风控/,
    glyphs: ["ShieldCheck", "Lock", "KeyRound"],
    palettes: ["amber", "rose", "slate", "emerald"],
  },
  {
    match:
      /\b(legal|contract|compliance|policy|patent|license|gdpr)\b|法务|合同|合规|条款|专利|协议/,
    glyphs: ["Scale", "ShieldCheck", "FileText"],
    palettes: ["slate", "indigo", "amber"],
  },
  // Version control & QA / testing
  {
    match:
      /\b(git|github|gitlab|pr|commit|branch|merge|changelog|release)\b|仓库|分支|提交/,
    glyphs: ["GitBranch", "Code2", "FileCode2"],
    palettes: ["slate", "indigo", "ocean"],
  },
  {
    match:
      /\b(test|qa|playwright|pytest|vitest|jest|bug|debug|lint|bench|eval|e2e)\b|测试|排错|调试|压测|评测|验收/,
    glyphs: ["Bug", "CheckSquare", "Gauge", "ScanEye"],
    palettes: ["emerald", "teal", "amber", "cyan"],
  },
  // API, Webhook, MCP, Connectors & Protocols
  {
    match:
      /\b(mcp|webhook|api|sdk|rest|graphql|grpc|rpc|bridge|connector|oauth|endpoint)\b|接口|协议|连接器|桥接/,
    glyphs: ["Webhook", "Cable", "Plug", "Link2"],
    palettes: ["cyan", "indigo", "fuchsia", "sky"],
  },
  // DevOps, cloud infra, containers, CLI & terminals
  {
    match:
      /\b(docker|k8s|kubernetes|cloud|deploy|vercel|netlify|render|terraform|ci|cd|server|nginx|linux|ssh|cli|bash|powershell|terminal|shell)\b|部署|运维|容器|云端|终端|命令行|脚本/,
    glyphs: ["Terminal", "Server", "CloudUpload", "HardDrive", "Wrench"],
    palettes: ["slate", "indigo", "teal", "ocean"],
  },
  // Software engineering, frontend/backend/fullstack
  {
    match:
      /\b(react|vue|nextjs|typescript|python|rust|golang|frontend|backend|fullstack|refactor|architecture|ast|compiler|code|dev)\b|前端|后端|全栈|重构|架构|代码|编程|开发/,
    glyphs: ["FileCode2", "Code2", "Blocks", "Cpu", "Settings2"],
    palettes: ["indigo", "ocean", "sky", "violet"],
  },
  // Databases, knowledge, RAG, storage & files
  {
    match:
      /\b(sql|postgres|postgresql|mysql|sqlite|mongo|redis|supabase|neon|database|db|rag|vector|embedding|knowledge|memory)\b|数据库|知识库|记忆|向量|检索|存储/,
    glyphs: ["Database", "HardDrive", "Layers", "FolderOpen"],
    palettes: ["teal", "emerald", "ocean", "cyan"],
  },
  // Finance, trading, quant, billing
  {
    match:
      /\b(stock|trading|quant|finance|portfolio|forex|crypto|etf|sec|earnings|invoice|tax|accounting|finops)\b|股票|交易|量化|金融|财报|理财|账单|财务|投资/,
    glyphs: ["CandlestickChart", "TrendingUp", "Calculator"],
    palettes: ["emerald", "teal", "amber"],
  },
  // Spreadsheets, CSV, tables
  {
    match:
      /\b(excel|xlsx|csv|spreadsheet|sheet|pandas|airtable|table)\b|表格|电子表格/,
    glyphs: ["FileSpreadsheet", "Table2", "Calculator"],
    palettes: ["emerald", "teal", "cyan"],
  },
  // Analytics, BI, telemetry, statistics
  {
    match:
      /\b(analytics|metrics|stat|statistics|hypothesis|kpi|bi|dashboard|chart|plot|visualization|report|telemetry)\b|统计|分析|报表|图表|指标|看板|可视化/,
    glyphs: ["BarChart3", "LineChart", "Activity", "Gauge"],
    palettes: ["ocean", "sky", "indigo", "emerald"],
  },
  // Presentations & pitch decks
  {
    match:
      /\b(ppt|pptx|slide|slides|keynote|presentation|deck)\b|幻灯片|演示|汇报|路演/,
    glyphs: ["Presentation", "Layers", "Shapes"],
    palettes: ["amber", "coral", "indigo"],
  },
  // Academic, science, R&D, experiments
  {
    match:
      /\b(academic|arxiv|paper|latex|bibtex|citation|scholar|research|science|biology|chemistry|physics|med|clinical|consensus)\b|论文|学术|科研|文献|综述|实验|科学/,
    glyphs: ["FlaskConical", "Microscope", "GraduationCap", "BookOpen"],
    palettes: ["ocean", "indigo", "teal", "violet"],
  },
  // Documentation, wiki, handbook, notes
  {
    match:
      /\b(pdf|docx|doc|wiki|notion|obsidian|markdown|readme|docs|handbook|manual|notes|book)\b|文档|百科|手册|笔记|知识卡片|归档/,
    glyphs: ["BookOpen", "BookMarked", "FileText", "FolderOpen"],
    palettes: ["ocean", "teal", "coral", "sky"],
  },
  // Copywriting, creative writing, narrative, SEO content
  {
    match:
      /\b(copywriting|copywriter|writer|writing|article|blog|essay|novel|story|script|screenplay|poem|wechat|xiaohongshu|newsletter)\b|写作|文案|文章|小说|故事|剧本|公众号|小红书|知乎|软文/,
    glyphs: ["Feather", "PenLine", "FileText", "Sparkles"],
    palettes: ["coral", "rose", "amber", "violet"],
  },
  // Translation, i18n, OCR
  {
    match: /\b(translate|i18n|l10n|ocr|language|multilingual)\b|翻译|多语言|本地化|识别/,
    glyphs: ["Languages", "ScanEye", "BookOpen"],
    palettes: ["sky", "teal", "indigo"],
  },
  // Video, film, animation, storyboard
  {
    match:
      /\b(video|drama|clip|film|movie|ffmpeg|remotion|storyboard|subtitle|caption|sora|runway|kling|higgsfield|vidu)\b|视频|短剧|剪辑|影视|分镜|字幕|动画|漫剧/,
    glyphs: ["Clapperboard", "Film", "Video", "Camera"],
    palettes: ["rose", "coral", "violet", "amber"],
  },
  // Audio, speech, music, podcasts
  {
    match:
      /\b(audio|voice|speech|tts|asr|whisper|podcast|music|sound|sfx|voiceover)\b|音频|语音|配音|播客|音乐|音效|声学/,
    glyphs: ["Mic", "Headphones", "Music", "Radio"],
    palettes: ["fuchsia", "rose", "violet", "coral"],
  },
  // Image generation, CV, photos, vision
  {
    match:
      /\b(image|photo|poster|avatar|midjourney|seedream|flux|comfyui|stable\s*diffusion|vision|screenshot|thumbnail|portrait)\b|图像|生图|图片|海报|摄影|修图|视觉|截图|头像/,
    glyphs: ["Image", "Camera", "Eye", "ScanEye", "Wand2"],
    palettes: ["amber", "fuchsia", "coral", "rose", "sky"],
  },
  // UI/UX, brand design, CSS, SVG, canvas
  {
    match:
      /\b(figma|design|ui|ux|css|tailwind|brand|theme|typography|svg|canvas|icon|palette|adobe|lovable|illustration)\b|设计|排版|配色|品牌|界面|交互|插画|矢量/,
    glyphs: ["Palette", "PenTool", "Shapes", "Layers", "Sparkles"],
    palettes: ["coral", "rose", "fuchsia", "violet", "indigo"],
  },
  // Web scraping, browsing, search, SEO, news, radar
  {
    match:
      /\b(browser|chrome|crawl|scrape|scraper|puppeteer|selenium|search|seo|rss|news|monitor|fetch|web)\b|网页|浏览器|爬虫|抓取|搜索|资讯|新闻|热点|监控/,
    glyphs: ["Globe", "Compass", "Search", "Radar", "Link2"],
    palettes: ["cyan", "sky", "teal", "ocean"],
  },
  // Email & outreach
  {
    match: /\b(email|mail|gmail|smtp|imap|outlook|inbox)\b|邮件|邮箱|发信/,
    glyphs: ["Mail", "Megaphone"],
    palettes: ["ocean", "sky", "indigo"],
  },
  // Calendar, scheduling, reminders, cron
  {
    match: /\b(calendar|schedule|cron|reminder|meeting|timer|agenda)\b|日程|日历|定时|提醒|会议/,
    glyphs: ["Calendar", "Clock"],
    palettes: ["sky", "amber", "teal"],
  },
  // Messaging, team collaboration, social platforms
  {
    match:
      /\b(slack|discord|telegram|feishu|lark|dingtalk|teams|whatsapp|wechat|chat|im|social)\b|飞书|钉钉|企业微信|聊天|社群|客服|私信|消息/,
    glyphs: ["MessageSquare", "MessageSquareCode", "Radio", "Network"],
    palettes: ["sky", "ocean", "teal", "indigo"],
  },
  // Marketing, ecommerce, CRM, sales
  {
    match:
      /\b(marketing|ads|ad|growth|ecommerce|shopify|hubspot|crm|sales|seo|funnel|conversion|product)\b|营销|广告|电商|增长|客户|转化|运营|选品/,
    glyphs: ["Megaphone", "ShoppingBag", "Handshake", "Target"],
    palettes: ["amber", "coral", "rose", "emerald"],
  },
  // Project management, tasks, workflows
  {
    match:
      /\b(jira|linear|trello|kanban|sprint|agile|task|todo|backlog|roadmap|pm|project)\b|看板|任务|项目|待办|迭代|排期/,
    glyphs: ["Kanban", "CheckSquare", "Target", "Sliders"],
    palettes: ["violet", "indigo", "ocean", "teal"],
  },
  // Desktop, mobile, GUI automation
  {
    match:
      /\b(android|ios|mobile|flutter|desktop|macos|windows|computer|gui|mouse)\b|手机|移动端|桌面|电脑/,
    glyphs: ["Smartphone", "Monitor", "MousePointerClick"],
    palettes: ["ocean", "cyan", "slate"],
  },
  // Automation, n8n, AI agents, prompts, orchestration
  {
    match:
      /\b(n8n|zapier|workflow|automation|agent|swarm|orchestrat|llm|openai|claude|gemini|prompt|rag|ai|ml|huggingface|model)\b|自动化|工作流|智能体|提示词|模型|推理|编排|协同/,
    glyphs: ["Workflow", "Bot", "Brain", "Orbit", "Network", "Zap"],
    palettes: ["indigo", "violet", "cyan", "sky", "fuchsia"],
  },
  // Import, export, sync
  {
    match: /\b(import|export|sync|backup|download|upload|archive)\b|导入|导出|同步|备份|下载/,
    glyphs: ["Download", "Upload", "FolderOpen"],
    palettes: ["teal", "sky", "emerald"],
  },
];

const FALLBACK_GLYPHS: readonly RichGlyphKey[] = [
  "Sparkles",
  "Zap",
  "Wand2",
  "Lightbulb",
  "Compass",
  "Layers",
  "Blocks",
  "Shapes",
  "Hexagon",
  "Orbit",
  "Target",
  "Sliders",
  "Settings2",
  "Wrench",
  "Puzzle",
  "Cpu",
];

function fnv1a32(value: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function normalizeSearchText(parts: Array<string | null | undefined>): string {
  return parts
    .filter(Boolean)
    .join(" ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_/:-]+/g, " ")
    .toLowerCase();
}

function pickFromRule(rule: RichSemanticRule, seed: string): RichEntityIconSpec {
  const glyphIdx = fnv1a32(seed) % rule.glyphs.length;
  const paletteIdx = fnv1a32(`${seed}::palette`) % rule.palettes.length;
  return {
    glyph: rule.glyphs[glyphIdx]!,
    palette: rule.palettes[paletteIdx]!,
  };
}

export function resolveRichEntityIcon({
  id,
  name,
  category,
  description,
  tags,
  iconKey,
}: RichEntityIconInput): RichEntityIconSpec {
  for (const candidate of [iconKey, id, name]) {
    const key = candidate?.trim().toLowerCase();
    const exact = key ? EXACT_RICH_ICONS[key] : undefined;
    if (exact) {
      return exact;
    }
  }

  const seed = (id || iconKey || name || "entity").trim().toLowerCase();

  const primaryText = normalizeSearchText([id, iconKey, name]);
  if (primaryText) {
    const matched = RICH_SEMANTIC_RULES.find((rule) =>
      rule.match.test(primaryText),
    );
    if (matched) return pickFromRule(matched, seed);
  }

  const secondaryText = normalizeSearchText([
    category,
    ...(tags ?? []),
    description,
  ]);
  if (secondaryText) {
    const matched = RICH_SEMANTIC_RULES.find((rule) =>
      rule.match.test(secondaryText),
    );
    if (matched) return pickFromRule(matched, seed);
  }

  const glyphIdx = fnv1a32(seed) % FALLBACK_GLYPHS.length;
  const paletteIdx = fnv1a32(`${seed}::palette`) % RICH_PALETTE_KEYS.length;
  return {
    glyph: FALLBACK_GLYPHS[glyphIdx]!,
    palette: RICH_PALETTE_KEYS[paletteIdx]!,
  };
}
