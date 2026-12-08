"""Exclusions and deduplication helpers for third-party Codex plugins.

Filters ChatGPT/Codex host-exclusive plugins, packages superseded by Echo's
own built-in plugins, and cloud marketplace entries that duplicate native Echo
connectors or plugins.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Any

ECHO_HOST_EXCLUSIVE_CODEX_PLUGINS: frozenset[str] = frozenset(
    {
        "browser",
        "chrome",
        "computer-use",
        "unified-computer-use",
        "codex-app-tools",
        "plugin-management",
        "work-pets",
        "pages",
        "sites",
    }
)

ECHO_BUNDLED_SHADOWED_CODEX_PLUGINS: frozenset[str] = frozenset(
    {
        "documents",
        "spreadsheets",
        "presentations",
        "pdf",
    }
)

ECHO_PRO_ENGINEERING_CODEX_PLUGINS: frozenset[str] = frozenset(
    {
        "zemax-control",
        "lighttools-control",
        "lens-toolkit",
        "optics-workbench",
        "projection-optics",
        "kicad-control",
        "solidworks-control",
        "blender-control",
    }
)

ECHO_SUPERSEDED_CODEX_PLUGINS: frozenset[str] = (
    ECHO_HOST_EXCLUSIVE_CODEX_PLUGINS | ECHO_BUNDLED_SHADOWED_CODEX_PLUGINS
)

ECHO_CURATED_HIDDEN_PLUGINS: frozenset[str] = frozenset(
    {
        # Vertical ToB medical / charity / education SaaS
        "tencent-health-nges",
        "archive-hospital-mcp",
        "gongyi-open-mcp",
        "teacher-assistant",
        # Vertical ToB HR / CRM / customer service / tax / enterprise SaaS
        "moka",
        "beisen-cli",
        "neo-crm",
        "salestouch",
        "salesnail-instructor",
        "tencent-qidian-cs",
        "youshu-bd-mate",
        "yzf-invoice-mcp-server",
        "lemonclaw",
        "shanglv-mcp-gateway",
        "ezjoin-meeting",
        "fanruan-growth-advisor",
        "dknowc-mcp",
        # Ads / e-commerce ERP / course shops
        "tencentads",
        "tec-do",
        "woscli",
        "linkfox-product-selection",
        "xiaoe-cloud-cli",
        "zsxq",
        # Legal / trademark / enterprise risk data vendors
        "yuandian-mcp",
        "wk-workbuddy",
        "qcc-legal",
        "xingtu-claw-risk",
        "mzl-trademark",
        # Tencent-internal / enterprise ops infra
        "ioa",
        "tencent-tchouse-c",
        "emr-query",
        "tapd",
        "cnb-api",
        "lexiang",
        # Duplicates of primary Echo entries
        "tencent-docs-oa",
        "canva-ai",
        # Niche proxies / specialized tools
        "freebuff-cli",
        "freebuff2api-community",
        "ai-hive",
        "codex-hotspot-client",
        "jinshuju",
        "bazhuayu",
        # OpenAI templates & Codex doc-only packages
        "template-creator",
        "openai-templates",
        "circleci",
        "coderabbit",
        "product-design",
        "render",
        "sentry",
        "temporal",
        # Redundant finance fund research tools
        "tongzhou-fin-research",
        "yingmi-mcp",
        "morningstar",
    }
)

ECHO_CURATED_HIDDEN_SKILLS: frozenset[str] = frozenset(
    {
        # Bilingual twin duplicates (retaining local built-in or primary Chinese entry)
        "ad-copywriter",
        "route-to-openapi",
        "api-shape-explorer",
        "auto-hypothesis-test",
        "chart-gen",
        "deep-module-refactor",
        "code-safety-audit",
        "web-security-audit",
        "cv-tailor",
        "data-viz-renderer",
        "database-scout",
        "design-system-builder",
        "edge-tts",
        "git-repo-audit",
        "gitlab-cli-guide",
        "gitlab-cli-skills",
        "http-load-profiler",
        "product-spec-writer",
        "incident-review-guide",
        "mock-interview-drill",
        "kubectl",
        "log-error-digest",
        "playwright-scraper-skill",
        "seo-analysis",
        "seo-analyzer",
        "sql-insight",
        "tdd-coach",
        "imap-smtp-email",
        # Echo internal multi-way overlaps
        "browse",
        "fast-browser-use",
        "rust-browser-pilot",
        "agnes-image-generate",
        "agnes-video-generate",
        "agnes-video-poll",
        "general-writing",
        "frontend-dev",
        "legal-contract-gen",
        # Off-topic / unconfigured external-service-bound (all zero role usage)
        "sun-path",
        "sunlight-analysis",
        "whatsapp-integration",
        "terraform-deploy-pitfalls",
        "r2-upload",
        "md-to-html",
        "westock-data",
        "westock-tool",
        "cn-finance-data",
        "capability-evolver",
    }
)


def normalize_capability_base_id(raw_id: object) -> str:
    """Normalize a capability or connector ID by stripping `-mcp` / `-ai` suffixes."""

    value = str(raw_id or "").strip().lower()
    for suffix in ("-mcp", "-ai"):
        if value.endswith(suffix) and len(value) > len(suffix):
            return value[: -len(suffix)]
    return value


def is_host_exclusive_codex_plugin(plugin_id: object) -> bool:
    """Return whether a Codex plugin targets ChatGPT/Codex host internals only."""

    return str(plugin_id or "").strip().lower() in ECHO_HOST_EXCLUSIVE_CODEX_PLUGINS


def is_superseded_codex_plugin(plugin_id: object) -> bool:
    """Return whether a Codex plugin is host-exclusive or superseded by Echo built-ins."""

    return str(plugin_id or "").strip().lower() in ECHO_SUPERSEDED_CODEX_PLUGINS


def is_pro_engineering_codex_plugin(plugin_id: object) -> bool:
    """Return whether a Codex plugin belongs to the specialized engineering channel."""

    return str(plugin_id or "").strip().lower() in ECHO_PRO_ENGINEERING_CODEX_PLUGINS


def is_curated_hidden_plugin(plugin_id: object) -> bool:
    """Return whether an external plugin is excluded from the curated Echo HUB list."""

    return str(plugin_id or "").strip().lower() in ECHO_CURATED_HIDDEN_PLUGINS


def is_curated_hidden_skill(skill_id: object) -> bool:
    """Return whether a cloud skill is excluded from the curated Echo HUB list."""

    return str(skill_id or "").strip().lower() in ECHO_CURATED_HIDDEN_SKILLS


def _matches_skill_search(item: Mapping[str, Any], query: str) -> bool:
    q = query.lower()
    return (
        q in str(item.get("name", "")).lower()
        or q in str(item.get("name_zh", "")).lower()
        or q in str(item.get("description", "")).lower()
        or q in str(item.get("id", "")).lower()
    )


def list_cloud_skills(
    cat: Any,
    *,
    source: str | None = None,
    search: str | None = None,
    offset: int = 0,
    limit: int = 300,
) -> dict[str, Any]:
    """List cloud catalog skills, applying curated Echo filtering when ``source == 'echo'``."""

    if source == "echo":
        items = [
            item
            for item in cat.items()
            if not is_curated_hidden_skill(item.get("name") or item.get("id"))
        ]
        if search:
            items = [item for item in items if _matches_skill_search(item, search)]
        meta = dict(cat.meta())
        meta["curated_hidden_skills"] = sorted(ECHO_CURATED_HIDDEN_SKILLS)
        return {"items": items[offset : offset + limit], "total": len(items), "meta": meta}
    out = cat.list(search=search, offset=offset, limit=limit)
    out["meta"] = cat.meta()
    return out


def filter_conflicting_remote_codex_plugins(
    local_items: Iterable[Mapping[str, Any]],
    remote_items: Iterable[Mapping[str, Any]],
) -> list[dict[str, Any]]:
    """Drop remote Codex plugins that are superseded or duplicate local connectors."""

    connector_bases = {
        normalize_capability_base_id(item.get("provider_id") or item.get("id"))
        for item in local_items
        if item.get("source") == "connector"
    }
    filtered: list[dict[str, Any]] = []
    for plugin in remote_items:
        provider = (
            str(plugin.get("provider_id") or plugin.get("plugin_name") or plugin.get("id") or "")
            .strip()
            .lower()
        )
        if is_superseded_codex_plugin(provider):
            continue
        if normalize_capability_base_id(provider) in connector_bases:
            continue
        filtered.append(dict(plugin))
    return filtered
