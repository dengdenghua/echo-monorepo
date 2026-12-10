from __future__ import annotations

from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.safety.organization.smart_team_planner import (
    SMART_TEAM_SCENARIOS,
    extract_keywords,
    plan_smart_team,
)
from runtime.sensing.gateway.smart_team_router import create_smart_team_router

SAMPLE_CANDIDATES = [
    {
        "id": "director",
        "name": "director",
        "display_name": "短剧导演",
        "description": "负责短剧剧本、分镜策划与影视视频制作统筹",
        "category": "creative",
        "tags": ["短剧", "剧本", "分镜", "director"],
        "installed": True,
    },
    {
        "id": "semiconductor_analyst",
        "name": "semiconductor_analyst",
        "display_name": "行业研究员",
        "description": "财报分析、股票估值与产业研究专家",
        "category": "finance",
        "tags": ["财报", "估值", "股票", "投资"],
        "installed": True,
    },
    {
        "id": "risk_expert",
        "name": "risk_expert",
        "display_name": "风险评估专家",
        "description": "财务风险、资产安全与合规审计复核专家",
        "category": "finance",
        "tags": ["风险", "审计", "合规"],
        "installed": False,
    },
    {
        "id": "architect_lead",
        "name": "architect_lead",
        "display_name": "系统架构师",
        "description": "负责核心模块架构设计与重构规划",
        "category": "coding",
        "tags": ["架构", "重构", "代码", "architect"],
        "installed": True,
    },
    {
        "id": "security_reviewer",
        "name": "security_reviewer",
        "display_name": "安全审查员",
        "description": "负责漏洞排查、鉴权审计与代码审查",
        "category": "security",
        "tags": ["安全", "漏洞", "审查", "audit"],
        "installed": False,
    },
    {
        "id": "backend_dev_a",
        "name": "backend_dev_a",
        "display_name": "后端工程师 A",
        "description": "后端接口开发与重构实现",
        "category": "coding",
        "tags": ["开发", "工程", "api"],
        "installed": True,
    },
    {
        "id": "backend_dev_b",
        "name": "backend_dev_b",
        "display_name": "后端工程师 B",
        "description": "后端接口开发与重构实现",
        "category": "coding",
        "tags": ["开发", "工程", "api"],
        "installed": False,
    },
]


def test_extract_keywords_produces_cjk_ngrams_and_ascii_tokens() -> None:
    tokens = extract_keywords("分析新能源汽车财报与API估值")
    assert "api" in tokens
    assert "财报" in tokens
    assert "新能源" in tokens
    assert "估值" in tokens


def test_plan_smart_team_selects_diverse_roles_and_topology() -> None:
    plan = plan_smart_team(
        "重构后端接口代码架构并进行安全漏洞审查",
        SAMPLE_CANDIDATES,
        limit=3,
        capabilities=[
            {"id": "github", "installed": True, "enabled": True},
            {"id": "terminal", "installed": True, "enabled": False},
        ],
    )
    member_ids = [m["id"] for m in plan["members"]]
    assert len(member_ids) == 3
    assert "architect_lead" in member_ids
    assert "security_reviewer" in member_ids
    assert plan["topologyName"] == "code_review_team_v1"
    assert len(plan["memberDetails"]) == 3
    assert all(detail["reason"] for detail in plan["memberDetails"])

    plugins_by_id = {p["id"]: p for p in plan["plugins"]}
    assert plugins_by_id["github"]["readiness"] == "ready"
    assert plugins_by_id["terminal"]["readiness"] == "not_enabled"
    assert plugins_by_id["code_search"]["readiness"] == "available"


def test_plan_smart_team_penalizes_duplicate_builder_slots() -> None:
    plan = plan_smart_team(
        "后端开发工程架构重构和审查",
        SAMPLE_CANDIDATES,
        limit=3,
    )
    ids = [m["id"] for m in plan["members"]]
    assert "architect_lead" in ids
    # Should prefer diverse slots over picking both duplicate builders first
    assert not (
        "backend_dev_a" in ids and "backend_dev_b" in ids and "security_reviewer" not in ids
    )


def test_smart_team_router_endpoints() -> None:
    app = FastAPI()
    app.include_router(create_smart_team_router(require_auth=False))
    client = TestClient(app)

    scenarios_resp = client.get("/api/smart-team/scenarios")
    assert scenarios_resp.status_code == 200
    assert scenarios_resp.json()["scenarios"] == SMART_TEAM_SCENARIOS

    plan_resp = client.post(
        "/api/smart-team/plan",
        json={
            "task": "排查线上故障与异常报错日志",
            "limit": 2,
            "candidates": SAMPLE_CANDIDATES,
        },
    )
    assert plan_resp.status_code == 200
    body = plan_resp.json()
    assert len(body["members"]) == 2
    assert body["topologyName"] == "debug_team_v1"
    assert body["recommendedMode"] in ("cluster", "swarm")
