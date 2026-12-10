import { untypedApi } from "@/core/api/request";
import { getBackendBaseURL } from "@/core/config";

export interface SmartTeamCandidateInput {
  id: string;
  name?: string;
  display_name?: string;
  description?: string;
  category?: string;
  profession?: string;
  tags?: string[];
  skills?: string[];
  key_skills?: string[];
  installed?: boolean;
  is_installed?: boolean;
  is_featured?: boolean;
  avatar_url?: string;
  icon?: string;
}

export interface SmartTeamPlugin {
  id: string;
  label?: string;
  reason: string;
  installed?: boolean;
  enabled?: boolean;
  readiness?: "ready" | "not_enabled" | "available";
}

export interface SmartTeamMemberDetail {
  id: string;
  display_name: string;
  assignedRole: string;
  roleSlot: string;
  reason: string;
  score: number;
  installed?: boolean;
}

export interface SmartTeamScenario {
  id: string;
  label: string;
  prompt: string;
  recommendedMode: "cluster" | "swarm";
  suggestedSize: number;
}

export interface SmartTeamPlan<
  T extends SmartTeamCandidateInput = SmartTeamCandidateInput,
> {
  members: T[];
  memberDetails: SmartTeamMemberDetail[];
  plugins: SmartTeamPlugin[];
  summary: string;
  topologyName: string;
  topologyReason: string;
  recommendedMode: "cluster" | "swarm";
  domains: string[];
}

interface DomainRule {
  id: string;
  label: string;
  keywords: readonly string[];
  plugins: readonly string[];
  topology: string;
  topologyReason: string;
  preferredMode: "cluster" | "swarm";
  roleTitles: readonly string[];
}

const PLUGIN_LABELS: Record<string, string> = {
  image: "图像生成",
  video: "视频生成",
  documents: "文档处理",
  finance: "金融数据",
  web_search: "联网搜索",
  github: "代码仓库",
  terminal: "终端执行",
  code_search: "代码检索",
  knowledge: "知识库",
  analytics: "数据分析",
  database: "数据库查询",
  browser: "网页浏览",
  calendar: "日程协同",
};

export const SMART_TEAM_SCENARIOS: SmartTeamScenario[] = [
  {
    id: "finance-research",
    label: "财报与估值研判",
    prompt:
      "分析公司最新财报、核心财务指标、行业估值水平与潜在投资风险，并输出结构化投研结论",
    recommendedMode: "swarm",
    suggestedSize: 4,
  },
  {
    id: "code-refactor",
    label: "架构重构与代码审查",
    prompt:
      "梳理核心模块架构债务，制定渐进式重构方案并执行代码审查、静态检查与回归测试验证",
    recommendedMode: "cluster",
    suggestedSize: 3,
  },
  {
    id: "short-drama",
    label: "短剧分镜与创意制作",
    prompt:
      "策划一部悬疑主题短剧剧本大纲、分镜脚本、视觉风格设定与视频制作执行方案",
    recommendedMode: "swarm",
    suggestedSize: 4,
  },
  {
    id: "competitor-survey",
    label: "竞品调研与产品 PRD",
    prompt:
      "开展行业竞品功能与商业化对比调研，沉淀用户痛点洞察并输出新版产品 PRD 与优先级规划",
    recommendedMode: "swarm",
    suggestedSize: 4,
  },
  {
    id: "incident-debug",
    label: "线上故障排查与加固",
    prompt:
      "定位系统性能瓶颈与偶发异常日志，排查鉴权与安全隐患并给出可验证的修复和压测方案",
    recommendedMode: "cluster",
    suggestedSize: 3,
  },
  {
    id: "contract-review",
    label: "合同审查与合规评估",
    prompt:
      "逐条审阅合作协议与商业合同条款，识别违约责任、数据隐私及知识产权风险并给出修订建议",
    recommendedMode: "cluster",
    suggestedSize: 3,
  },
];

const DOMAINS: readonly DomainRule[] = [
  {
    id: "creative",
    label: "影视创意",
    keywords: [
      "短剧", "剧本", "影视", "视频", "导演", "分镜", "剪辑", "故事",
      "海报", "动画", "宣传片", "视觉叙事", "storyboard", "script",
      "video", "director",
    ],
    plugins: ["image", "video", "documents"],
    topology: "research_swarm_v1",
    topologyReason: "多专家并行创作与交叉评审",
    preferredMode: "swarm",
    roleTitles: ["导演 / 总控", "编剧策划", "视觉制作", "审校把关"],
  },
  {
    id: "finance",
    label: "金融投研",
    keywords: [
      "财报", "股票", "估值", "投资", "金融", "基金", "宏观", "研报",
      "财务", "风险", "资产", "并购", "审计", "商业估值", "finance",
      "stock", "valuation",
    ],
    plugins: ["finance", "web_search", "documents"],
    topology: "research_swarm_v1",
    topologyReason: "多维度投研并行检索与交叉校验",
    preferredMode: "swarm",
    roleTitles: ["主分析师", "风险审查", "行业研究员", "研报撰稿"],
  },
  {
    id: "engineering",
    label: "工程研发",
    keywords: [
      "代码", "架构", "重构", "开发", "调试", "排错", "接口", "后端",
      "前端", "算法", "测试", "审查", "bug", "debug", "refactor",
      "review", "schema", "api",
    ],
    plugins: ["github", "terminal", "code_search"],
    topology: "refactor_pair_v1",
    topologyReason: "架构分工与审查闭环交付",
    preferredMode: "cluster",
    roleTitles: ["架构负责人", "核心实现", "审查验证", "辅助调研"],
  },
  {
    id: "research",
    label: "深度调研",
    keywords: [
      "调研", "论文", "竞品", "分析", "报告", "资料", "总结", "行业",
      "市场", "综述", "对比", "research", "survey", "benchmark",
    ],
    plugins: ["web_search", "documents", "knowledge"],
    topology: "research_swarm_v1",
    topologyReason: "多专家并行检索与汇总成稿",
    preferredMode: "swarm",
    roleTitles: ["研究主理", "资料检索", "交叉核验", "报告撰稿"],
  },
  {
    id: "product",
    label: "产品增长",
    keywords: [
      "产品", "需求", "prd", "原型", "增长", "运营", "活动", "转化",
      "商业化", "推广", "策划", "文案", "marketing", "growth",
    ],
    plugins: ["documents", "web_search", "analytics"],
    topology: "research_swarm_v1",
    topologyReason: "产品策划与增长洞察协同共创",
    preferredMode: "swarm",
    roleTitles: ["产品负责人", "增长策划", "用户洞察", "内容执行"],
  },
  {
    id: "legal",
    label: "法务合规",
    keywords: [
      "合同", "法务", "合规", "条款", "协议", "监管", "隐私", "专利",
      "知识产权", "诉讼", "legal", "contract", "compliance",
    ],
    plugins: ["documents", "knowledge", "web_search"],
    topology: "code_review_team_v1",
    topologyReason: "严格逐条审核与风险复核流程",
    preferredMode: "cluster",
    roleTitles: ["合规主审", "条款分析", "风险复核", "文本起草"],
  },
  {
    id: "data",
    label: "数据建模",
    keywords: [
      "数据", "指标", "看板", "统计", "建模", "机器学习", "报表", "实验",
      "bi", "sql", "etl", "data", "analytics",
    ],
    plugins: ["database", "documents", "code_search"],
    topology: "research_swarm_v1",
    topologyReason: "多口径指标分析与校验",
    preferredMode: "cluster",
    roleTitles: ["数据负责人", "建模分析", "口径校验", "汇报呈现"],
  },
  {
    id: "design",
    label: "设计体验",
    keywords: [
      "设计", "视觉", "交互", "ui", "ux", "品牌", "规范", "排版",
      "界面", "风格", "figma", "design", "prototype",
    ],
    plugins: ["image", "documents", "browser"],
    topology: "research_swarm_v1",
    topologyReason: "视觉创意与交互体验多视角评审",
    preferredMode: "swarm",
    roleTitles: ["设计主理", "交互设计", "视觉规范", "体验走查"],
  },
  {
    id: "security",
    label: "安全审计",
    keywords: [
      "安全", "漏洞", "渗透", "鉴权", "权限", "加密", "攻防", "风控",
      "security", "vulnerability", "audit", "pentest",
    ],
    plugins: ["code_search", "terminal", "github"],
    topology: "code_review_team_v1",
    topologyReason: "安全审计与攻防验证双人复核",
    preferredMode: "cluster",
    roleTitles: ["安全负责人", "漏洞排查", "防御加固", "合规审计"],
  },
  {
    id: "ops",
    label: "运维发布",
    keywords: [
      "部署", "运维", "监控", "告警", "发布", "容器", "性能", "压测",
      "故障", "devops", "docker", "k8s", "sre",
    ],
    plugins: ["terminal", "github", "browser"],
    topology: "debug_team_v1",
    topologyReason: "定位排障与验证回滚闭环",
    preferredMode: "cluster",
    roleTitles: ["发布负责人", "故障排查", "性能压测", "回滚验证"],
  },
  {
    id: "education",
    label: "教研培训",
    keywords: [
      "教学", "课程", "培训", "讲义", "教案", "学习", "题库", "考试",
      "辅导", "course", "curriculum", "training",
    ],
    plugins: ["documents", "knowledge", "web_search"],
    topology: "research_swarm_v1",
    topologyReason: "课程设计、案例编写与质量审校",
    preferredMode: "swarm",
    roleTitles: ["主讲策划", "大纲编排", "案例编写", "质量审校"],
  },
  {
    id: "office",
    label: "办公协同",
    keywords: [
      "会议", "纪要", "汇报", "周报", "日程", "邮件", "协同", "演示",
      "ppt", "report", "meeting",
    ],
    plugins: ["documents", "knowledge", "calendar"],
    topology: "research_swarm_v1",
    topologyReason: "高效结构化纪要与行动项协同",
    preferredMode: "cluster",
    roleTitles: ["协同主理", "纪要提炼", "材料整编", "行动项追踪"],
  },
];

const ROLE_SLOT_KEYWORDS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["leader", ["director", "architect", "lead", "leader", "pm", "导演", "架构", "负责人", "主理", "总控"]],
  ["reviewer", ["review", "risk", "audit", "qa", "security", "法律", "法务", "风控", "审计", "审查", "测试", "校对"]],
  ["researcher", ["research", "analyst", "survey", "insight", "data", "分析", "研究", "调研", "检索", "洞察"]],
  ["creator", ["writer", "design", "visual", "video", "ui", "ux", "编剧", "文案", "设计", "视觉", "视频", "创意"]],
  ["builder", ["engineer", "dev", "coder", "ops", "sre", "开发", "实现", "工程", "运维", "后端", "前端"]],
];

export function extractKeywords(text: string): Set<string> {
  const normalized = text.trim().toLowerCase();
  const tokens = new Set<string>();
  if (!normalized) return tokens;

  const asciiMatches = normalized.match(/[a-z0-9_+-]{2,}/g) ?? [];
  for (const word of asciiMatches) {
    tokens.add(word);
  }

  const cjkRuns = normalized.match(/[\u4e00-\u9fff]+/g) ?? [];
  for (const run of cjkRuns) {
    if (run.length >= 2) tokens.add(run);
    const maxLen = Math.min(run.length, 48);
    for (let i = 0; i < maxLen; i += 1) {
      if (i + 2 <= run.length) tokens.add(run.slice(i, i + 2));
      if (i + 3 <= run.length) tokens.add(run.slice(i, i + 3));
    }
  }
  return tokens;
}

function candidateText(agent: SmartTeamCandidateInput): string {
  return [
    agent.id,
    agent.name ?? "",
    agent.display_name ?? "",
    agent.description ?? "",
    agent.category ?? "",
    agent.profession ?? "",
    ...(agent.tags ?? []),
    ...(agent.skills ?? []),
    ...(agent.key_skills ?? []),
  ]
    .join(" ")
    .toLowerCase();
}

function inferRoleSlot(text: string): string {
  for (const [slot, markers] of ROLE_SLOT_KEYWORDS) {
    if (markers.some((m) => text.includes(m))) return slot;
  }
  return "generalist";
}

function isCandidateInstalled(agent: SmartTeamCandidateInput): boolean {
  return Boolean(agent.installed ?? agent.is_installed);
}

export function buildSmartTeamPlan<
  T extends SmartTeamCandidateInput = SmartTeamCandidateInput,
>(
  task: string,
  agents: readonly T[],
  limit = 4,
  options?: { mode?: "cluster" | "swarm" },
): SmartTeamPlan<T> {
  const clampedLimit = Math.max(1, Math.min(8, limit));
  const taskClean = task.trim();
  const taskLower = taskClean.toLowerCase();
  const taskTokens = extractKeywords(taskClean);

  const matchedDomains = DOMAINS.map((domain) => {
    const hits = domain.keywords.filter(
      (kw) => taskLower.includes(kw) || taskTokens.has(kw),
    );
    return { domain, hits, count: hits.length };
  })
    .filter((entry) => entry.count > 0)
    .sort((a, b) => b.count - a.count);

  const scoredPool = agents.map((agent) => {
    const text = candidateText(agent);
    const candTokens = extractKeywords(text);
    const overlap = [...taskTokens].filter((tok) => candTokens.has(tok));
    overlap.sort((a, b) => b.length - a.length);

    let score = overlap.length * 2;
    const matchedKeywords: string[] = [];
    for (const tok of overlap) {
      if (tok.length >= 2 && matchedKeywords.length < 3) {
        matchedKeywords.push(tok);
      }
    }

    for (let i = 0; i < Math.min(3, matchedDomains.length); i += 1) {
      const domEntry = matchedDomains[i];
      if (!domEntry) continue;
      const weight = i === 0 ? 3 : 2;
      const domHits = domEntry.domain.keywords.filter((kw) => text.includes(kw));
      if (domHits.length > 0) {
        score += domHits.length * weight;
        for (const kw of domHits.slice(0, 2)) {
          if (!matchedKeywords.includes(kw)) matchedKeywords.push(kw);
        }
      }
    }

    const displayName = (agent.display_name || agent.name || "").trim();
    if (displayName && taskLower.includes(displayName.toLowerCase())) {
      score += 6;
      matchedKeywords.unshift(displayName);
    }

    if (score > 0 && isCandidateInstalled(agent)) score += 1;
    if (score > 0 && agent.is_featured) score += 0.5;

    return {
      agent,
      baseScore: score,
      hits: matchedKeywords.slice(0, 4),
      roleSlot: inferRoleSlot(text),
    };
  });

  const remaining = [...scoredPool];
  const selected: typeof scoredPool = [];
  const slotCounts = new Map<string, number>();
  const catCounts = new Map<string, number>();

  while (remaining.length > 0 && selected.length < clampedLimit) {
    let bestIdx = 0;
    let bestEffective = Number.NEGATIVE_INFINITY;

    for (let i = 0; i < remaining.length; i += 1) {
      const item = remaining[i];
      if (!item) continue;
      const cat = (item.agent.category ?? "").trim().toLowerCase();
      const slotCount = slotCounts.get(item.roleSlot) ?? 0;
      const catPenalty = cat ? 2.0 * (catCounts.get(cat) ?? 0) : 0;
      const installedBias = isCandidateInstalled(item.agent) ? 0.25 : 0;
      const dampedScore =
        item.baseScore * Math.pow(0.45, slotCount) - 2.0 * slotCount;
      const effective = dampedScore + installedBias - catPenalty;
      if (effective > bestEffective) {
        bestEffective = effective;
        bestIdx = i;
      }
    }

    const [chosen] = remaining.splice(bestIdx, 1);
    if (!chosen) break;
    if (
      selected.length > 0 &&
      chosen.baseScore <= 0 &&
      selected.length >= Math.min(2, clampedLimit)
    ) {
      break;
    }

    selected.push(chosen);
    slotCounts.set(chosen.roleSlot, (slotCounts.get(chosen.roleSlot) ?? 0) + 1);
    const cat = (chosen.agent.category ?? "").trim().toLowerCase();
    if (cat) catCounts.set(cat, (catCounts.get(cat) ?? 0) + 1);
  }

  const primary = matchedDomains[0]?.domain;
  const roleTitles = primary?.roleTitles ?? [
    "团队主理",
    "执行专家",
    "复核专员",
    "辅助支持",
  ];
  const domainLabels = matchedDomains.slice(0, 3).map((d) => d.domain.label);

  const members: T[] = [];
  const memberDetails: SmartTeamMemberDetail[] = [];

  for (let i = 0; i < selected.length; i += 1) {
    const entry = selected[i];
    if (!entry) continue;
    const assignedRole = roleTitles[i] ?? `协作专家 ${i + 1}`;
    const reasonParts: string[] = [];
    if (primary) reasonParts.push(`匹配领域：${primary.label}`);
    if (entry.hits.length > 0) {
      reasonParts.push(`命中词：${entry.hits.slice(0, 3).join("、")}`);
    }
    reasonParts.push(`补齐「${assignedRole}」位`);

    members.push(entry.agent);
    memberDetails.push({
      id: entry.agent.id,
      display_name:
        entry.agent.display_name || entry.agent.name || entry.agent.id,
      assignedRole,
      roleSlot: entry.roleSlot,
      reason: reasonParts.join("；"),
      score: Math.round(entry.baseScore * 100) / 100,
      installed: isCandidateInstalled(entry.agent),
    });
  }

  const seenPlugins = new Set<string>();
  const plugins: SmartTeamPlugin[] = [];
  for (const domEntry of matchedDomains.slice(0, 3)) {
    for (const pid of domEntry.domain.plugins) {
      if (seenPlugins.has(pid)) continue;
      seenPlugins.add(pid);
      plugins.push({
        id: pid,
        label: PLUGIN_LABELS[pid] ?? pid,
        reason: `${domEntry.domain.label}推荐能力：${pid}`,
        readiness: "available",
      });
    }
  }
  if (plugins.length === 0) {
    plugins.push(
      {
        id: "web_search",
        label: PLUGIN_LABELS.web_search,
        reason: "通用协作默认能力",
        readiness: "available",
      },
      {
        id: "documents",
        label: PLUGIN_LABELS.documents,
        reason: "通用协作默认能力",
        readiness: "available",
      },
    );
  }

  let topologyName = primary?.topology ?? "research_swarm_v1";
  let topologyReason = primary?.topologyReason ?? "多专家协同并行推进";
  if (
    taskLower.includes("review") ||
    taskLower.includes("审查") ||
    taskLower.includes("审计") ||
    taskLower.includes("合规")
  ) {
    topologyName = "code_review_team_v1";
    topologyReason = "多角色交叉审查与合规复核";
  } else if (
    taskLower.includes("debug") ||
    taskLower.includes("排查") ||
    taskLower.includes("故障") ||
    taskLower.includes("异常")
  ) {
    topologyName = "debug_team_v1";
    topologyReason = "故障定位、验证修复与回归保障";
  }

  const recommendedMode: "cluster" | "swarm" =
    options?.mode ??
    (members.length >= 3 || primary?.preferredMode === "swarm"
      ? "swarm"
      : "cluster");

  const lead = members[0];
  const leadName = lead
    ? lead.display_name || lead.name || lead.id
    : "默认主控";
  const domainSuffix =
    domainLabels.length > 0 ? `（${domainLabels.join(" / ")}）` : "";
  const summary =
    members.length > 0
      ? `围绕需求匹配 ${members.length} 位角色互补专家${domainSuffix}，由「${leadName}」担任主控，建议 ${recommendedMode.toUpperCase()} 模式。`
      : "暂未找到高度匹配专家，可从候选列表中手动补充或直接由通用助理启动。";

  return {
    members,
    memberDetails,
    plugins,
    summary,
    topologyName,
    topologyReason,
    recommendedMode,
    domains: domainLabels,
  };
}

export async function fetchSmartTeamScenarios(): Promise<SmartTeamScenario[]> {
  try {
    const res = await untypedApi.get<{ scenarios?: SmartTeamScenario[] }>(
      "/api/smart-team/scenarios",
      {
        baseUrl: getBackendBaseURL(),
        reason: "获取智能组队快捷场景预设",
      },
    );
    if (Array.isArray(res?.scenarios) && res.scenarios.length > 0) {
      return res.scenarios;
    }
  } catch {
    // Graceful fallback to built-in scenarios
  }
  return SMART_TEAM_SCENARIOS;
}

export async function fetchSmartTeamPlan<
  T extends SmartTeamCandidateInput = SmartTeamCandidateInput,
>(params: {
  task: string;
  agents: readonly T[];
  limit?: number;
  mode?: "cluster" | "swarm";
  signal?: AbortSignal;
}): Promise<SmartTeamPlan<T>> {
  const localPlan = buildSmartTeamPlan(
    params.task,
    params.agents,
    params.limit ?? 4,
    { mode: params.mode },
  );
  try {
    const compactCandidates = params.agents.slice(0, 120).map((a) => ({
      id: a.id,
      name: a.name ?? "",
      display_name: a.display_name ?? "",
      description: a.description ?? "",
      category: a.category ?? "",
      profession: a.profession ?? "",
      tags: a.tags ?? [],
      skills: a.skills ?? a.key_skills ?? [],
      installed: isCandidateInstalled(a),
      is_featured: Boolean(a.is_featured),
    }));
    const remote = await untypedApi.post<SmartTeamPlan<SmartTeamCandidateInput>>(
      "/api/smart-team/plan",
      {
        baseUrl: getBackendBaseURL(),
        body: {
          task: params.task,
          limit: params.limit ?? 4,
          mode: params.mode,
          candidates: compactCandidates,
        },
        signal: params.signal,
        reason: "智能组队服务端规划与插件就绪度校验",
      },
    );
    if (!remote || !Array.isArray(remote.members)) {
      return localPlan;
    }
    const byId = new Map<string, T>(params.agents.map((a) => [a.id, a]));
    const resolvedMembers = remote.members
      .map((m) => byId.get(m.id))
      .filter((m): m is T => Boolean(m));

    return {
      members: resolvedMembers.length > 0 ? resolvedMembers : localPlan.members,
      memberDetails:
        Array.isArray(remote.memberDetails) && remote.memberDetails.length > 0
          ? remote.memberDetails
          : localPlan.memberDetails,
      plugins:
        Array.isArray(remote.plugins) && remote.plugins.length > 0
          ? remote.plugins
          : localPlan.plugins,
      summary: remote.summary || localPlan.summary,
      topologyName: remote.topologyName || localPlan.topologyName,
      topologyReason: remote.topologyReason || localPlan.topologyReason,
      recommendedMode:
        remote.recommendedMode === "cluster" || remote.recommendedMode === "swarm"
          ? remote.recommendedMode
          : localPlan.recommendedMode,
      domains: Array.isArray(remote.domains) ? remote.domains : localPlan.domains,
    };
  } catch {
    return localPlan;
  }
}
