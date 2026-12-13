"""Tests for GET /api/evolution/* report endpoints wired into Observability router."""

from __future__ import annotations

from typing import Any

from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.sensing.gateway.observability_router import create_observability_router


class _StubJournal:
    def recent(self, limit: int = 50) -> list[Any]:
        return []


class _StubRegistry:
    def list_skills(self) -> list[Any]:
        return []


def test_observability_evolution_reports_return_200_and_expected_schemas() -> None:
    app = FastAPI()
    app.include_router(
        create_observability_router(
            journal=_StubJournal(),
            registry=_StubRegistry(),
            require_auth=False,
        )
    )
    client = TestClient(app)

    expected = [
        ("/api/evolution/subagent-fitness?limit=2000", "echo.subagent_fitness.v1"),
        ("/api/evolution/auto-verifier-metrics?limit=20", "echo.auto_verifier_metrics.v1"),
        ("/api/evolution/browser-desktop-quality", "echo.browser_desktop_quality.v1"),
        (
            "/api/evolution/automation-policy-rule-drafts?limit=100",
            "echo.automation_policy_rule_drafts.v1",
        ),
        ("/api/evolution/automation-radar?target_score=9.5", "echo.automation_radar.v1"),
        (
            "/api/evolution/browser-desktop-repair-recipes?limit=1000&min_occurrences=1",
            "echo.browser_desktop_repair_recipes.v1",
        ),
        (
            "/api/evolution/browser-desktop-repair-recipes/verifications?limit=1000",
            "echo.browser_desktop_repair_recipe_verifications.v1",
        ),
        ("/api/evolution/repair-route-quality?limit=1000", "echo.repair_route_quality.v1"),
        ("/api/evolution/agent-scorecard?target_score=9.5", "echo.agent_competitor_scorecard.v1"),
        (
            "/api/evolution/e2e-surpass-certification?target_score=9.5",
            "echo.e2e_surpass_certification.v1",
        ),
    ]

    for url, schema in expected:
        res = client.get(url)
        assert res.status_code == 200, f"{url} returned {res.status_code}"
        assert res.json()["schema"] == schema
