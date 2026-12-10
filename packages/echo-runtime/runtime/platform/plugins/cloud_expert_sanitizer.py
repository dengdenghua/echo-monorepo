"""SSOT sanitizer and role-name normalizer for cloud WorkBuddy experts."""

from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path
from typing import Any

_ROLE_CATALOG_PATH = Path(__file__).resolve().parents[2] / "projectos" / "role_catalog.json"

_BRAND_REPLACEMENTS: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"WorkBuddy\s*[（(]\s*腾讯\s*[)）]", re.IGNORECASE), "Echo 云端市场"),
    (re.compile(r"(?:WorkBuddy|CodeBuddy)", re.IGNORECASE), "Echo"),
    (re.compile(r"(?:腾讯云天御|天御)"), "云风控"),
    (re.compile(r"(?:腾讯云知\s*[（(]?\s*乐享\s*[)）]?|腾讯云知|腾讯乐享|乐享)"), "企业知识问答"),
    (re.compile(r"(?:腾讯健康[-·]?觅影[-·]?|腾讯健康药箱[-·]?|腾讯健康NGES|腾讯健康)"), "医疗健康"),
    (re.compile(r"腾讯电子签"), "电子签"),
    (re.compile(r"腾讯自选股"), "自选股"),
    (re.compile(r"腾讯技术公益"), "技术公益"),
    (re.compile(r"腾讯探元"), "数字文博"),
    (re.compile(r"腾讯组学"), "基因组学"),
    (re.compile(r"云鼎安全专家"), "云原生安全专家"),
    (re.compile(r"腾讯云"), "云平台"),
    (re.compile(r"腾讯元宝"), "AI 助手"),
    (re.compile(r"腾讯混元"), "大模型"),
    (re.compile(r"腾讯安全"), "云安全"),
    (re.compile(r"腾讯(?=[A-Za-z0-9])"), ""),
    (re.compile(r"腾讯"), "云端"),
    (re.compile(r"Tencent\s*Cloud|TencentCloud", re.IGNORECASE), "Cloud Platform"),
    (re.compile(r"Tencent", re.IGNORECASE), "Cloud"),
    (re.compile(r"(?<![A-Za-z0-9])CloudQ(?![A-Za-z0-9])", re.IGNORECASE), "云运维助手"),
    (re.compile(r"(?<![A-Za-z0-9])AndonQ(?![A-Za-z0-9])", re.IGNORECASE), "云平台智能客服"),
)

_CUSTOM_PLUGIN_RENAMES: dict[str, str] = {
    "fortune-consultant": "运势文化分析师",
    "gaokao-advisor": "高考志愿规划顾问",
    "ai-shifu": "课程制作专家",
    "ai-shifu-expert": "互动课程设计专家",
    "tencent-security-expert": "云原生安全专家",
    "tc-sec": "云平台安全专家",
    "yunzhi-qa-assistant": "企业知识问答专家",
    "anti-scam-agent": "金融风控反诈专家",
    "tianyu-marketing-guardian": "营销风控保护专家",
    "tianyu-account-guardian": "账号风控保护专家",
    "cloud-ops-team": "云平台技术支持团队",
    "industry-sre-team": "行业 SRE 保障团队",
    "rum-fullstack-team": "全链路可观测专家团",
    "migraq-team": "上云迁移架构专家团",
    "nges-healthcare-marketing-team": "医药健康合规营销专家团",
    "fundus-disease-analysis": "眼底影像辅助分析专家",
    "patient-education-content-review-word-assistant": "患教内容合规审核助手",
    "tanyuan-cultural-heritage-expert": "数字文博顾问",
    "tencent-charity-expert": "技术公益智能化专家",
    "tencent-rtc-expert": "实时音视频架构专家",
    "tencentcloud-api": "云平台 API 集成专家",
    "soe": "云安全运营专家",
}

_CATALOG_AGENT_RENAMES: dict[str, str] = {
    "stock_partner_lead": "多视角股票投研团队",
    "contrarian-investor": "逆向价值投资研究员",
    "fundamental-researcher": "财报基本面研究员",
    "industry-strategist": "产业趋势策略师",
    "shortterm-surfer": "短线交易策略师",
    "signal-chief": "市场信号研究员",
    "valuation-analyst": "公司估值分析师",
}

_DANGLING_PREFIX_RE = re.compile(r"^[\s\-·:：/]+")
_MULTI_HYPHEN_RE = re.compile(r"-{2,}")
_MULTI_SPACE_RE = re.compile(r"[ \t]{2,}")


@lru_cache(maxsize=1)
def load_curated_role_names() -> dict[str, str]:
    """Load Echo curated role names keyed by ``wb_<plugin>``."""
    try:
        data = json.loads(_ROLE_CATALOG_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):  # noqa: BLE001
        return {}
    names = data.get("names")
    if not isinstance(names, dict):
        return {}
    return {
        str(k): str(v)
        for k, v in names.items()
        if isinstance(k, str) and isinstance(v, str) and v.strip()
    }


def sanitize_brand_text(text: str) -> str:
    """Replace Tencent / WorkBuddy branding with Echo-neutral phrasing."""
    if not text:
        return ""
    cleaned = text
    for pattern, replacement in _BRAND_REPLACEMENTS:
        cleaned = pattern.sub(replacement, cleaned)
    cleaned = _MULTI_HYPHEN_RE.sub("-", cleaned)
    cleaned = _MULTI_SPACE_RE.sub(" ", cleaned)
    cleaned = _DANGLING_PREFIX_RE.sub("", cleaned)
    return cleaned.strip()


def _zh(value: Any) -> str:
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, dict):
        return str(value.get("zh") or value.get("en") or "").strip()
    return ""


def resolve_expert_display_name(raw_expert: dict[str, Any]) -> str:
    """Resolve an Echo-clean role title without quirky nicknames or Tencent branding."""
    plugin = str(raw_expert.get("plugin") or "").strip()
    expert_id = str(raw_expert.get("id") or "").strip()
    wb_key = f"wb_{plugin}" if plugin else expert_id

    curated = load_curated_role_names()
    if wb_key in curated:
        return curated[wb_key]
    if expert_id in curated:
        return curated[expert_id]
    if plugin in _CUSTOM_PLUGIN_RENAMES:
        return _CUSTOM_PLUGIN_RENAMES[plugin]

    sanitized_profession = sanitize_brand_text(_zh(raw_expert.get("profession")))
    if len(sanitized_profession) >= 4:
        return sanitized_profession

    sanitized_display = sanitize_brand_text(_zh(raw_expert.get("displayName")))
    if sanitized_display:
        return sanitized_display
    return sanitized_profession or plugin or expert_id


def sanitize_expert_record(raw_expert: dict[str, Any]) -> dict[str, Any]:
    """Return desensitized metadata fields for a raw cloud expert entry."""
    display_name = resolve_expert_display_name(raw_expert)
    profession = sanitize_brand_text(_zh(raw_expert.get("profession"))) or display_name
    description = sanitize_brand_text(_zh(raw_expert.get("description")))
    tags = [
        cleaned
        for cleaned in (sanitize_brand_text(_zh(tag)) for tag in (raw_expert.get("tags") or []))
        if cleaned
    ]
    quick_prompts = [
        cleaned
        for cleaned in (
            sanitize_brand_text(_zh(prompt)) for prompt in (raw_expert.get("quickPrompts") or [])
        )
        if cleaned
    ]
    return {
        "display_name": display_name,
        "profession": profession,
        "description": description,
        "tags": tags,
        "quick_prompts": quick_prompts,
    }


def resolve_catalog_agent_name(agent_id: str, raw_name: str) -> str:
    """Resolve an Echo-clean name for local agent catalog entries."""
    if agent_id in _CATALOG_AGENT_RENAMES:
        return _CATALOG_AGENT_RENAMES[agent_id]
    return sanitize_brand_text(raw_name) or agent_id


def sanitize_store_category(cat: dict[str, Any]) -> dict[str, Any]:
    """Desensitize a cloud store category dict without altering its id."""
    cleaned = dict(cat)
    for field in ("name", "description"):
        val = cleaned.get(field)
        if isinstance(val, dict):
            cleaned[field] = {
                lang: (
                    "云生态专区"
                    if lang == "zh" and cat.get("id") == "13-TencentZone" and field == "name"
                    else "Cloud Ecosystem"
                    if lang == "en" and cat.get("id") == "13-TencentZone" and field == "name"
                    else sanitize_brand_text(str(text))
                )
                for lang, text in val.items()
            }
        elif isinstance(val, str):
            cleaned[field] = sanitize_brand_text(val)
    return cleaned


__all__ = [
    "load_curated_role_names",
    "resolve_catalog_agent_name",
    "resolve_expert_display_name",
    "sanitize_brand_text",
    "sanitize_expert_record",
    "sanitize_store_category",
]
