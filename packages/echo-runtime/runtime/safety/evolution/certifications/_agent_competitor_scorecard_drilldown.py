from __future__ import annotations

from typing import Any


def _operator_drilldown(
    *,
    dimension_id: str,
    evidence_ids: tuple[str, ...],
    certified_floor: int,
) -> dict[str, Any]:
    links = [
        {
            "id": "queue_gap",
            "label": "Queue scorecard gap",
            "method": "POST",
            "href": "/api/evolution/agent-scorecard/gaps/queue",
            "body": {
                "target_score": 95,
                "limit": 1,
                "dimension_id": dimension_id,
                "reason": "operator scorecard drill-down remediation",
            },
        },
        {
            "id": "review_queue",
            "label": "Review queued remediation",
            "method": "GET",
            "href": (
                "/api/agent-trace/review-queue?"
                f"target_bucket=scorecard_gap_backlog&candidate_kind=scorecard_gap:{dimension_id}"
            ),
        },
        {
            "id": "promotion_audit",
            "label": "Promotion audit",
            "method": "GET",
            "href": "/api/agent-trace/review-queue/promotions/audit/summary",
        },
    ]
    evidence_links = _operator_evidence_links(dimension_id, evidence_ids)
    return {
        "schema": "echo.scorecard_operator_drilldown.v1",
        "dimension_id": dimension_id,
        "certified_floor": certified_floor,
        "links": links + evidence_links,
        "source_refs": [
            {
                "kind": "review_queue",
                "candidate_kind": f"scorecard_gap:{dimension_id}",
                "target_bucket": "scorecard_gap_backlog",
            },
            {
                "kind": "audit",
                "target": "approval_policy" if "approvals_sandbox_security" in evidence_ids else "",
            },
        ],
    }


_OPERATOR_EVIDENCE_LINK_GROUPS: tuple[
    tuple[frozenset[str], frozenset[str], tuple[dict[str, str], ...]],
    ...,
] = (
    (
        frozenset({"general_agent_loop"}),
        frozenset(),
        (
            {
                "id": "agent_loop_quality",
                "label": "Agent loop quality",
                "method": "GET",
                "href": "/api/evolution/agent-loop-quality",
            },
        ),
    ),
    (
        frozenset({"model_provider_plugin_interop"}),
        frozenset({"model_provider_plugin_interop"}),
        (
            {
                "id": "model_provider_plugins",
                "label": "Model-provider plugins",
                "method": "GET",
                "href": "/api/capabilities",
            },
            {
                "id": "opencode_zen_status",
                "label": "OpenCode Zen adapter status",
                "method": "GET",
                "href": "/api/capabilities/opencode-zen/status",
            },
            {
                "id": "opencode_zen_connect",
                "label": "Connect OpenCode Zen adapter",
                "method": "POST",
                "href": "/api/capabilities/opencode-zen/connect",
            },
        ),
    ),
    (
        frozenset({"repo_context"}),
        frozenset({"long_term_learning"}),
        (
            {
                "id": "repo_context_quality",
                "label": "Repo context quality",
                "method": "GET",
                "href": "/api/evolution/repo-context-quality",
            },
        ),
    ),
    (
        frozenset({"permissions_sandbox"}),
        frozenset({"approvals_sandbox_security"}),
        (
            {
                "id": "permission_sandbox_quality",
                "label": "Permission/sandbox quality",
                "method": "GET",
                "href": "/api/evolution/permission-sandbox-quality",
            },
        ),
    ),
    (
        frozenset({"product_experience"}),
        frozenset(),
        (
            {
                "id": "product_experience_quality",
                "label": "Product experience quality",
                "method": "GET",
                "href": "/api/evolution/product-experience-quality",
            },
        ),
    ),
    (
        frozenset({"browser_desktop"}),
        frozenset({"browser_computer_use"}),
        (
            {
                "id": "automation_radar",
                "label": "Automation radar",
                "method": "GET",
                "href": "/api/evolution/automation-radar",
            },
            {
                "id": "browser_desktop_quality",
                "label": "Browser/desktop quality",
                "method": "GET",
                "href": "/api/evolution/browser-desktop-quality",
            },
            {
                "id": "browser_desktop_repair_recipes",
                "label": "Browser repair recipes",
                "method": "GET",
                "href": "/api/evolution/browser-desktop-repair-recipes",
            },
        ),
    ),
    (
        frozenset({"extensions_hooks", "ecosystem_maturity", "permissions_sandbox"}),
        frozenset({"skills_plugins_hooks"}),
        (
            {
                "id": "plugin_smoke_summary",
                "label": "Plugin smoke summary",
                "method": "GET",
                "href": "/api/plugins/smoke-summary",
            },
            {
                "id": "plugin_permission_rule_drafts",
                "label": "Plugin permission rule drafts",
                "method": "GET",
                "href": "/api/plugins/permission-rule-drafts",
            },
            {
                "id": "plugin_migration_readiness",
                "label": "Plugin migration readiness",
                "method": "GET",
                "href": "/api/plugins/migration-readiness",
            },
            {
                "id": "plugin_registry_updates",
                "label": "Verified plugin registry updates",
                "method": "GET",
                "href": "/api/plugins/registry/updates",
            },
            {
                "id": "plugin_registry_install",
                "label": "Install verified registry plugin",
                "method": "POST",
                "href": "/api/plugins/registry/install",
            },
            {
                "id": "plugin_publisher_trust",
                "label": "Plugin publisher trust",
                "method": "GET",
                "href": "/api/plugins/publisher-trust",
            },
            {
                "id": "plugin_lifecycle_history",
                "label": "Plugin lifecycle history",
                "method": "GET",
                "href": "/api/plugins/lifecycle/history",
            },
        ),
    ),
    (
        frozenset({"subagents_parallelism", "differentiated_agent_os"}),
        frozenset({"agent_organization_os"}),
        (
            {
                "id": "team_tasks",
                "label": "Team task list",
                "method": "GET",
                "href": "/api/team-tasks",
            },
            {
                "id": "team_task_process_timeline",
                "label": "Team task process timeline",
                "method": "GET",
                "href_template": "/api/team-tasks/{task_id}/process-timeline",
            },
            {
                "id": "projectos_process_timeline",
                "label": "Project OS process timeline",
                "method": "GET",
                "href_template": "/api/projects/{project_id}/process-timeline",
            },
        ),
    ),
    (
        frozenset(),
        frozenset({"record_replay_gate", "governance_audit"}),
        (
            {
                "id": "governance_audit_export",
                "label": "Governance audit export",
                "method": "GET",
                "href": "/api/agent-trace/review-queue/promotions/audit/export",
            },
            {
                "id": "governance_audit_rotation",
                "label": "Governance audit rotation",
                "method": "GET",
                "href": "/api/agent-trace/review-queue/promotions/audit/rotation",
            },
        ),
    ),
    (
        frozenset(),
        frozenset({"long_term_learning"}),
        (
            {
                "id": "experience_ledger",
                "label": "Experience ledger",
                "method": "GET",
                "href": "/api/agent-trace/experience",
            },
            {
                "id": "experience_ledger_recall",
                "label": "Experience recall",
                "method": "GET",
                "href": "/api/agent-trace/experience-ledger/recall",
            },
        ),
    ),
    (
        frozenset({"digital_employee_workflows"}),
        frozenset(),
        (
            {
                "id": "digital_employee_quality",
                "label": "Digital employee quality",
                "method": "GET",
                "href": "/api/evolution/digital-employee-quality",
            },
        ),
    ),
)


def _operator_evidence_links(
    dimension_id: str,
    evidence_ids: tuple[str, ...],
) -> list[dict[str, Any]]:
    links: list[dict[str, Any]] = []
    evidence_set = set(evidence_ids)
    for dimensions, required_evidence, group_links in _OPERATOR_EVIDENCE_LINK_GROUPS:
        if dimension_id in dimensions or bool(required_evidence & evidence_set):
            links.extend(dict(link) for link in group_links)
    return links
