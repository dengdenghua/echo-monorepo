"""Smart Team task-matching, topology selection, and plugin-readiness planner."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

from runtime.safety.organization.builtin_topologies import BUILTIN_TOPOLOGIES

_MAX_TEAM_LIMIT = 8
_ASCII_TOKEN_RE = re.compile(r"[a-z0-9_+-]{2,}")
_CJK_RUN_RE = re.compile(r"[\u4e00-\u9fff]+")

_PLUGIN_LABELS: dict[str, str] = {
    "image": "图像生成",
    "video": "视频生成",
    "documents": "文档处理",
    "finance": "金融数据",
    "web_search": "联网搜索",
    "github": "代码仓库",
    "terminal": "终端执行",
    "code_search": "代码检索",
    "knowledge": "知识库",
    "analytics": "数据分析",
    "database": "数据库查询",
    "browser": "网页浏览",
    "calendar": "日程协同",
}

SMART_TEAM_SCENARIOS: list[dict[str, Any]] = [
    {
        "id": "finance-research",
        "label": "财报与估值研判",
        "prompt": "分析公司最新财报、核心财务指标、行业估值水平与潜在投资风险，并输出结构化投研结论",
        "recommendedMode": "swarm",
        "suggestedSize": 4,
    },
    {
        "id": "code-refactor",
        "label": "架构重构与代码审查",
        "prompt": "梳理核心模块架构债务，制定渐进式重构方案并执行代码审查、静态检查与回归测试验证",
        "recommendedMode": "cluster",
        "suggestedSize": 3,
    },
    {
        "id": "short-drama",
        "label": "短剧分镜与创意制作",
        "prompt": "策划一部悬疑主题短剧剧本大纲、分镜脚本、视觉风格设定与视频制作执行方案",
        "recommendedMode": "swarm",
        "suggestedSize": 4,
    },
    {
        "id": "competitor-survey",
        "label": "竞品调研与产品 PRD",
        "prompt": "开展行业竞品功能与商业化对比调研，沉淀用户痛点洞察并输出新版产品 PRD 与优先级规划",
        "recommendedMode": "swarm",
        "suggestedSize": 4,
    },
    {
        "id": "incident-debug",
        "label": "线上故障排查与加固",
        "prompt": "定位系统性能瓶颈与偶发异常日志，排查鉴权与安全隐患并给出可验证的修复和压测方案",
        "recommendedMode": "cluster",
        "suggestedSize": 3,
    },
    {
        "id": "contract-review",
        "label": "合同审查与合规评估",
        "prompt": "逐条审阅合作协议与商业合同条款，识别违约责任、数据隐私及知识产权风险并给出修订建议",
        "recommendedMode": "cluster",
        "suggestedSize": 3,
    },
]


@dataclass(frozen=True)
class DomainRule:
    """Keyword, plugin, topology, and role-slot configuration for a task domain."""

    id: str
    label: str
    keywords: tuple[str, ...]
    plugins: tuple[str, ...]
    topology: str
    preferred_mode: str
    role_titles: tuple[str, ...]


SMART_TEAM_DOMAINS: tuple[DomainRule, ...] = (
    DomainRule(
        id="creative",
        label="影视创意",
        keywords=(
            "短剧",
            "剧本",
            "影视",
            "视频",
            "导演",
            "分镜",
            "剪辑",
            "故事",
            "海报",
            "动画",
            "宣传片",
            "视觉叙事",
            "storyboard",
            "script",
            "video",
            "director",
        ),
        plugins=("image", "video", "documents"),
        topology="research_swarm_v1",
        preferred_mode="swarm",
        role_titles=("导演 / 总控", "编剧策划", "视觉制作", "审校把关"),
    ),
    DomainRule(
        id="finance",
        label="金融投研",
        keywords=(
            "财报",
            "股票",
            "估值",
            "投资",
            "金融",
            "基金",
            "宏观",
            "研报",
            "财务",
            "风险",
            "资产",
            "并购",
            "审计",
            "商业估值",
            "finance",
            "stock",
            "valuation",
        ),
        plugins=("finance", "web_search", "documents"),
        topology="research_swarm_v1",
        preferred_mode="swarm",
        role_titles=("主分析师", "风险审查", "行业研究员", "研报撰稿"),
    ),
    DomainRule(
        id="engineering",
        label="工程研发",
        keywords=(
            "代码",
            "架构",
            "重构",
            "开发",
            "调试",
            "排错",
            "接口",
            "后端",
            "前端",
            "算法",
            "测试",
            "审查",
            "bug",
            "debug",
            "refactor",
            "review",
            "schema",
            "api",
        ),
        plugins=("github", "terminal", "code_search"),
        topology="refactor_pair_v1",
        preferred_mode="cluster",
        role_titles=("架构负责人", "核心实现", "审查验证", "辅助调研"),
    ),
    DomainRule(
        id="research",
        label="深度调研",
        keywords=(
            "调研",
            "论文",
            "竞品",
            "分析",
            "报告",
            "资料",
            "总结",
            "行业",
            "市场",
            "综述",
            "对比",
            "research",
            "survey",
            "benchmark",
        ),
        plugins=("web_search", "documents", "knowledge"),
        topology="research_swarm_v1",
        preferred_mode="swarm",
        role_titles=("研究主理", "资料检索", "交叉核验", "报告撰稿"),
    ),
    DomainRule(
        id="product",
        label="产品增长",
        keywords=(
            "产品",
            "需求",
            "prd",
            "原型",
            "增长",
            "运营",
            "活动",
            "转化",
            "商业化",
            "推广",
            "策划",
            "文案",
            "marketing",
            "growth",
        ),
        plugins=("documents", "web_search", "analytics"),
        topology="research_swarm_v1",
        preferred_mode="swarm",
        role_titles=("产品负责人", "增长策划", "用户洞察", "内容执行"),
    ),
    DomainRule(
        id="legal",
        label="法务合规",
        keywords=(
            "合同",
            "法务",
            "合规",
            "条款",
            "协议",
            "监管",
            "隐私",
            "专利",
            "知识产权",
            "诉讼",
            "legal",
            "contract",
            "compliance",
        ),
        plugins=("documents", "knowledge", "web_search"),
        topology="code_review_team_v1",
        preferred_mode="cluster",
        role_titles=("合规主审", "条款分析", "风险复核", "文本起草"),
    ),
    DomainRule(
        id="data",
        label="数据建模",
        keywords=(
            "数据",
            "指标",
            "看板",
            "统计",
            "建模",
            "机器学习",
            "报表",
            "实验",
            "bi",
            "sql",
            "etl",
            "data",
            "analytics",
        ),
        plugins=("database", "documents", "code_search"),
        topology="research_swarm_v1",
        preferred_mode="cluster",
        role_titles=("数据负责人", "建模分析", "口径校验", "汇报呈现"),
    ),
    DomainRule(
        id="design",
        label="设计体验",
        keywords=(
            "设计",
            "视觉",
            "交互",
            "ui",
            "ux",
            "品牌",
            "规范",
            "排版",
            "界面",
            "风格",
            "figma",
            "design",
            "prototype",
        ),
        plugins=("image", "documents", "browser"),
        topology="research_swarm_v1",
        preferred_mode="swarm",
        role_titles=("设计主理", "交互设计", "视觉规范", "体验走查"),
    ),
    DomainRule(
        id="security",
        label="安全审计",
        keywords=(
            "安全",
            "漏洞",
            "渗透",
            "鉴权",
            "权限",
            "加密",
            "攻防",
            "风控",
            "security",
            "vulnerability",
            "audit",
            "pentest",
        ),
        plugins=("code_search", "terminal", "github"),
        topology="code_review_team_v1",
        preferred_mode="cluster",
        role_titles=("安全负责人", "漏洞排查", "防御加固", "合规审计"),
    ),
    DomainRule(
        id="ops",
        label="运维发布",
        keywords=(
            "部署",
            "运维",
            "监控",
            "告警",
            "发布",
            "容器",
            "性能",
            "压测",
            "故障",
            "devops",
            "docker",
            "k8s",
            "sre",
        ),
        plugins=("terminal", "github", "browser"),
        topology="debug_team_v1",
        preferred_mode="cluster",
        role_titles=("发布负责人", "故障排查", "性能压测", "回滚验证"),
    ),
    DomainRule(
        id="education",
        label="教研培训",
        keywords=(
            "教学",
            "课程",
            "培训",
            "讲义",
            "教案",
            "学习",
            "题库",
            "考试",
            "辅导",
            "course",
            "curriculum",
            "training",
        ),
        plugins=("documents", "knowledge", "web_search"),
        topology="research_swarm_v1",
        preferred_mode="swarm",
        role_titles=("主讲策划", "大纲编排", "案例编写", "质量审校"),
    ),
    DomainRule(
        id="office",
        label="办公协同",
        keywords=(
            "会议",
            "纪要",
            "汇报",
            "周报",
            "日程",
            "邮件",
            "协同",
            "演示",
            "ppt",
            "report",
            "meeting",
        ),
        plugins=("documents", "knowledge", "calendar"),
        topology="research_swarm_v1",
        preferred_mode="cluster",
        role_titles=("协同主理", "纪要提炼", "材料整编", "行动项追踪"),
    ),
)

_ROLE_SLOT_KEYWORDS: tuple[tuple[str, tuple[str, ...]], ...] = (
    (
        "leader",
        ("director", "architect", "lead", "leader", "pm", "导演", "架构", "负责人", "主理", "总控"),
    ),
    (
        "reviewer",
        (
            "review",
            "risk",
            "audit",
            "qa",
            "security",
            "法律",
            "法务",
            "风控",
            "审计",
            "审查",
            "测试",
            "校对",
        ),
    ),
    (
        "researcher",
        (
            "research",
            "analyst",
            "survey",
            "insight",
            "data",
            "分析",
            "研究",
            "调研",
            "检索",
            "洞察",
        ),
    ),
    (
        "creator",
        (
            "writer",
            "design",
            "visual",
            "video",
            "ui",
            "ux",
            "编剧",
            "文案",
            "设计",
            "视觉",
            "视频",
            "创意",
        ),
    ),
    (
        "builder",
        ("engineer", "dev", "coder", "ops", "sre", "开发", "实现", "工程", "运维", "后端", "前端"),
    ),
)


def extract_keywords(text: str) -> set[str]:
    """Extract ASCII words plus overlapping 2-char and 3-char CJK n-grams."""
    normalized = text.strip().lower()
    if not normalized:
        return set()
    tokens: set[str] = set(_ASCII_TOKEN_RE.findall(normalized))
    for run in _CJK_RUN_RE.findall(normalized):
        if len(run) >= 2:
            tokens.add(run)
        limit = min(len(run), 48)
        for idx in range(limit):
            if idx + 2 <= len(run):
                tokens.add(run[idx : idx + 2])
            if idx + 3 <= len(run):
                tokens.add(run[idx : idx + 3])
    return tokens


def _candidate_text(agent: dict[str, Any]) -> str:
    tags = agent.get("tags") or []
    skills = agent.get("skills") or agent.get("key_skills") or []
    parts = [
        str(agent.get("id", "")),
        str(agent.get("name", "")),
        str(agent.get("display_name", "")),
        str(agent.get("description", "")),
        str(agent.get("category", "")),
        str(agent.get("profession", "")),
        " ".join(str(t) for t in tags),
        " ".join(str(s) for s in skills),
    ]
    return " ".join(parts).lower()


def _infer_role_slot(candidate_text: str) -> str:
    for slot, markers in _ROLE_SLOT_KEYWORDS:
        if any(marker in candidate_text for marker in markers):
            return slot
    return "generalist"


def _match_domains(
    task_lower: str, task_tokens: set[str]
) -> list[tuple[DomainRule, list[str], int]]:
    scored: list[tuple[DomainRule, list[str], int]] = []
    for domain in SMART_TEAM_DOMAINS:
        hits = [kw for kw in domain.keywords if kw in task_lower or kw in task_tokens]
        if hits:
            scored.append((domain, hits, len(hits)))
    scored.sort(key=lambda item: item[2], reverse=True)
    return scored


def _select_topology(
    task_lower: str, matched_domains: list[tuple[DomainRule, list[str], int]]
) -> tuple[str, str]:
    by_name = {top.name: top for top in BUILTIN_TOPOLOGIES}
    chosen_name = "research_swarm_v1"
    if matched_domains:
        primary = matched_domains[0][0]
        if any(kw in task_lower for kw in ("review", "审计", "审查", "漏洞", "合规")):
            chosen_name = "code_review_team_v1"
        elif any(kw in task_lower for kw in ("debug", "排查", "故障", "报错", "异常")):
            chosen_name = "debug_team_v1"
        else:
            chosen_name = primary.topology
    top = by_name.get(chosen_name)
    if top is None:
        return chosen_name, "多专家协同并行推进"
    description = str(top.metadata.get("description") or "多专家协同并行推进")
    return top.name, description


def _build_plugins(
    matched_domains: list[tuple[DomainRule, list[str], int]],
    capability_map: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    seen: set[str] = set()
    plugins: list[dict[str, Any]] = []
    for domain, _, _ in matched_domains[:3]:
        for pid in domain.plugins:
            if pid in seen:
                continue
            seen.add(pid)
            cap = _lookup_capability(pid, capability_map)
            installed = bool(cap.get("installed")) if cap else False
            enabled = bool(cap.get("enabled")) if cap else False
            readiness = "ready" if enabled else ("not_enabled" if cap else "available")
            plugins.append(
                {
                    "id": pid,
                    "label": _PLUGIN_LABELS.get(pid, pid),
                    "reason": f"{domain.label}推荐能力：{pid}",
                    "installed": installed,
                    "enabled": enabled,
                    "readiness": readiness,
                }
            )
    if not plugins:
        for pid in ("web_search", "documents"):
            cap = _lookup_capability(pid, capability_map)
            installed = bool(cap.get("installed")) if cap else False
            enabled = bool(cap.get("enabled")) if cap else False
            readiness = "ready" if enabled else ("not_enabled" if cap else "available")
            plugins.append(
                {
                    "id": pid,
                    "label": _PLUGIN_LABELS.get(pid, pid),
                    "reason": "通用协作默认能力",
                    "installed": installed,
                    "enabled": enabled,
                    "readiness": readiness,
                }
            )
    return plugins


def _lookup_capability(
    plugin_id: str, capability_map: dict[str, dict[str, Any]]
) -> dict[str, Any] | None:
    if plugin_id in capability_map:
        return capability_map[plugin_id]
    alt = plugin_id.replace("_", "-")
    if alt in capability_map:
        return capability_map[alt]
    return None


def _score_candidate(
    agent: dict[str, Any],
    task_lower: str,
    task_tokens: set[str],
    matched_domains: list[tuple[DomainRule, list[str], int]],
) -> tuple[float, list[str], str]:
    text = _candidate_text(agent)
    cand_tokens = extract_keywords(text)
    overlap = sorted((task_tokens & cand_tokens), key=len, reverse=True)
    score = float(len(overlap) * 2)
    matched_keywords: list[str] = [tok for tok in overlap[:3] if len(tok) >= 2]

    for idx, (domain, _, _) in enumerate(matched_domains[:3]):
        weight = 3 if idx == 0 else 2
        domain_hits = [kw for kw in domain.keywords if kw in text]
        if domain_hits:
            score += float(len(domain_hits) * weight)
            for kw in domain_hits[:2]:
                if kw not in matched_keywords:
                    matched_keywords.append(kw)

    name_lower = str(agent.get("display_name") or agent.get("name") or "").lower()
    if name_lower and name_lower in task_lower:
        score += 6.0
        matched_keywords.insert(0, str(agent.get("display_name") or agent.get("name")))

    if score > 0 and (agent.get("installed") or agent.get("is_installed")):
        score += 1.0
    if score > 0 and agent.get("is_featured"):
        score += 0.5

    return score, matched_keywords[:4], _infer_role_slot(text)


def plan_smart_team(
    task: str,
    candidates: list[dict[str, Any]],
    *,
    limit: int = 4,
    mode: str | None = None,
    capabilities: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    """Build a structured Smart Team recommendation from task text and candidates."""
    clamped_limit = max(1, min(_MAX_TEAM_LIMIT, limit))
    task_clean = task.strip()
    task_lower = task_clean.lower()
    task_tokens = extract_keywords(task_clean)
    matched_domains = _match_domains(task_lower, task_tokens)

    cap_map: dict[str, dict[str, Any]] = {}
    for item in capabilities or []:
        cid = str(item.get("id", "")).strip().lower()
        if cid:
            cap_map[cid] = item

    scored_pool: list[tuple[dict[str, Any], float, list[str], str]] = []
    for cand in candidates:
        if not cand or not str(cand.get("id", "")).strip():
            continue
        base_score, hits, slot = _score_candidate(cand, task_lower, task_tokens, matched_domains)
        scored_pool.append((cand, base_score, hits, slot))

    selected_entries: list[tuple[dict[str, Any], float, list[str], str]] = []
    remaining = list(scored_pool)
    slot_counts: dict[str, int] = {}
    cat_counts: dict[str, int] = {}

    while remaining and len(selected_entries) < clamped_limit:
        best_idx = 0
        best_effective = -1e9
        for idx, (cand, base_score, _, slot) in enumerate(remaining):
            cat = str(cand.get("category", "")).strip().lower()
            slot_count = slot_counts.get(slot, 0)
            cat_penalty = 2.0 * cat_counts.get(cat, 0) if cat else 0.0
            installed_bias = 0.25 if (cand.get("installed") or cand.get("is_installed")) else 0.0
            damped_score = base_score * (0.45**slot_count) - (2.0 * slot_count)
            effective = damped_score + installed_bias - cat_penalty
            if effective > best_effective:
                best_effective = effective
                best_idx = idx

        chosen = remaining.pop(best_idx)
        chosen_cand, chosen_base, _, chosen_slot = chosen
        if selected_entries and chosen_base <= 0 and len(selected_entries) >= min(2, clamped_limit):
            break
        selected_entries.append(chosen)
        slot_counts[chosen_slot] = slot_counts.get(chosen_slot, 0) + 1
        cat = str(chosen_cand.get("category", "")).strip().lower()
        if cat:
            cat_counts[cat] = cat_counts.get(cat, 0) + 1

    primary_domain = matched_domains[0][0] if matched_domains else None
    role_titles = (
        primary_domain.role_titles
        if primary_domain
        else ("团队主理", "执行专家", "复核专员", "辅助支持")
    )
    domain_labels = [d.label for d, _, _ in matched_domains[:3]]

    member_details: list[dict[str, Any]] = []
    members: list[dict[str, Any]] = []
    for idx, (cand, base_score, hits, slot) in enumerate(selected_entries):
        assigned_role = role_titles[idx] if idx < len(role_titles) else f"协作专家 {idx + 1}"
        reason_parts: list[str] = []
        if primary_domain:
            reason_parts.append(f"匹配领域：{primary_domain.label}")
        if hits:
            reason_parts.append(f"命中词：{'、'.join(hits[:3])}")
        reason_parts.append(f"补齐「{assigned_role}」位")
        reason = "；".join(reason_parts)

        members.append(cand)
        member_details.append(
            {
                "id": str(cand.get("id", "")),
                "display_name": str(
                    cand.get("display_name") or cand.get("name") or cand.get("id") or ""
                ),
                "assignedRole": assigned_role,
                "roleSlot": slot,
                "reason": reason,
                "score": round(base_score, 2),
                "installed": bool(cand.get("installed") or cand.get("is_installed")),
            }
        )

    topology_name, topology_reason = _select_topology(task_lower, matched_domains)
    plugins = _build_plugins(matched_domains, cap_map)

    if mode in ("cluster", "swarm"):
        recommended_mode = mode
    elif len(members) >= 3 or (primary_domain and primary_domain.preferred_mode == "swarm"):
        recommended_mode = "swarm"
    else:
        recommended_mode = "cluster"

    if members:
        lead_name = str(
            members[0].get("display_name") or members[0].get("name") or members[0].get("id")
        )
        domain_text = f"（{' / '.join(domain_labels)}）" if domain_labels else ""
        summary = f"围绕需求匹配 {len(members)} 位角色互补专家{domain_text}，由「{lead_name}」担任主控，建议 {recommended_mode.upper()} 模式。"
    else:
        summary = "暂未找到高度匹配专家，可从右侧候选补充成员或直接以通用助理发起。"

    return {
        "members": members,
        "memberDetails": member_details,
        "plugins": plugins,
        "summary": summary,
        "topologyName": topology_name,
        "topologyReason": topology_reason,
        "recommendedMode": recommended_mode,
        "domains": domain_labels,
    }


__all__ = [
    "SMART_TEAM_DOMAINS",
    "SMART_TEAM_SCENARIOS",
    "extract_keywords",
    "plan_smart_team",
]
