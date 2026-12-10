from __future__ import annotations

# ╔════════════════════════════════════════════════════════════════════════╗
# ║ delegation_skills.py · delegation / orchestration skill catalog.        ║
# ║                                                                        ║
# ║   The handler implementations live in ``_delegation_skills_*.py``       ║
# ║   submodules and are re-imported here so the public API surface (what   ║
# ║   tests and other modules import) is unchanged.  This file keeps only   ║
# ║   the ``register_delegation_skills`` entrypoint and the re-exports.     ║
# ║                                                                        ║
# ║   §1 shared helpers        → _delegation_skills_common                 ║
# ║   §2 _call_agent           → _delegation_skills_agent                  ║
# ║   §3 parallel fan-out      → _delegation_skills_parallel               ║
# ║   §4 vote gate             → _delegation_skills_vote                   ║
# ║   §5 orchestration loop    → _delegation_skills_orchestration          ║
# ║   §6 judge panels          → _delegation_skills_judge                  ║
# ║   §7 pipeline              → _delegation_skills_pipeline               ║
# ║   §8 declarative DAG       → _delegation_skills_graph                  ║
# ╚════════════════════════════════════════════════════════════════════════╝
#
# The names tests monkeypatch at this module level (``_allowed_agent_ids`` /
# ``_check_absolute_cap`` / ``_record_delegation``) are kept visible here so a
# monkeypatch is still observed at call time by the submodules that resolve
# them lazily via ``delegation_skills``.
from runtime.execution.subagents.candidate_patch import (
    apply_candidate_patch,
    inspect_candidate_patch,
    reconcile_candidate_patch,
)

from ._delegation_skills_agent import (
    _call_agent,
)
from ._delegation_skills_builders import (
    build_candidate_patch_skills,
    build_core_delegation_skills,
    build_loop_and_panel_skills,
    build_structured_flow_skills,
)
from ._delegation_skills_common import (
    _DYNAMIC_SKILL_PACKS,
    _VOTE_MAX,
    _allowed_agent_ids,
    _build_ballot_prompt,
    _bump_and_check,
    _coerce_name_list,
    _coerce_timeout_s,
    _coerce_vote_choices,
    _dedupe_names,
    _delegation_budget_exhausted_message,
    _derive_error_type,
    _display_name_for_agent_id,
    _emit_orchestration_progress,
    _empty_parallel_result,
    _extract_verdict,
    _format_role_catalog,
    _is_transient_error,
    _normalize_verdict,
    _parallel_route_decision,
    _resolve_custom_agent_id,
    _resolve_session_and_turn,
    _role_defaults_to_cheap,
    _route_context_risk_level,
    _should_auto_retry,
    _skill_context_from_spec,
    _tally_votes,
    _vote_note,
    _wrap_prompt_with_role_label,
    orchestration_progress_scope,
    workflow_settlement_scope,
)
from ._delegation_skills_graph import (
    _MAX_GRAPH_NODES,
    _coerce_condition,
    _coerce_graph_nodes,
    _evaluate_condition,
    _plan_layers,
    _resolve_node_prompt,
    _run_agent_graph,
)
from ._delegation_skills_judge import (
    _run_tournament,
    _run_verdict_repair,
)
from ._delegation_skills_orchestration import (
    _ORCH_MAX_FINDINGS_PER_WORKER,
    _ORCH_MAX_FINDINGS_TOTAL,
    _ORCH_MAX_SPAWNS_CEILING,
    _coerce_roles,
    _dedupe_findings,
    _finder_prompt,
    _finder_spec,
    _findings_from_success,
    _norm_finding,
    _resolve_max_spawns,
    _run_orchestration,
    _split_findings,
    _synthesis_prompt,
    _synthesis_spec,
)
from ._delegation_skills_parallel import (
    _build_parallel_envelope,
    _call_agent_parallel,
    _coerce_parallel_specs,
)
from ._delegation_skills_pipeline import (
    _run_pipeline,
)
from ._delegation_skills_vote import (
    _call_agent_vote,
)
from .delegation_budget import (
    check_absolute_cap as _check_absolute_cap,
)
from .delegation_budget import (
    compute_fingerprint as _compute_fingerprint,
)
from .delegation_budget import (
    record_delegation as _record_delegation,
)
from .registry import Skill, SkillRegistry


def _register_skill_group(registry: SkillRegistry, skills: tuple[Skill, ...]) -> int:
    """Register a cohesive group of delegation skills and return its size."""
    for skill in skills:
        registry.register(skill, replace=True)
    return len(skills)


def register_delegation_skills(registry: SkillRegistry) -> int:
    """Register `call_agent` for sub-agent delegation. Returns count.

    The description is generated each time so a re-register reflects
    the current advertised role catalog. App boot sequence:
    ``register_all`` first (registers with builtin advertisements),
    then ``set_subagent_registry`` + ``register_delegation_skills``
    again (to refresh, though user defs aren't advertised here ·
    they remain callable).
    """
    role_table = _format_role_catalog()
    groups = (
        build_core_delegation_skills(
            role_table=role_table,
            call_agent_handler=_call_agent,
            parallel_handler=_call_agent_parallel,
            vote_handler=_call_agent_vote,
        ),
        build_loop_and_panel_skills(
            orchestration_handler=_run_orchestration,
            verdict_repair_handler=_run_verdict_repair,
            tournament_handler=_run_tournament,
        ),
        build_structured_flow_skills(
            pipeline_handler=_run_pipeline,
            graph_handler=_run_agent_graph,
            max_graph_nodes=_MAX_GRAPH_NODES,
        ),
        build_candidate_patch_skills(
            inspect_handler=inspect_candidate_patch,
            apply_handler=apply_candidate_patch,
            reconcile_handler=reconcile_candidate_patch,
        ),
    )
    # 11 delegation/orchestration skills registered across the four groups:
    # call_agent, call_agent_parallel, call_agent_vote, run_orchestration,
    # verdict_repair, tournament, run_pipeline, call_agent_graph, and the
    # inspect/apply/reconcile candidate-patch transaction tools.
    # External CLI auto-detection is intentionally not exposed here.
    return sum(_register_skill_group(registry, group) for group in groups)


__all__ = [
    # entrypoint
    "register_delegation_skills",
    "apply_candidate_patch",
    "inspect_candidate_patch",
    "reconcile_candidate_patch",
    # shared helpers
    "_DYNAMIC_SKILL_PACKS",
    "_VOTE_MAX",
    "_allowed_agent_ids",
    "_bump_and_check",
    "_build_ballot_prompt",
    "_coerce_name_list",
    "_coerce_timeout_s",
    "_coerce_vote_choices",
    "_dedupe_names",
    "_delegation_budget_exhausted_message",
    "_derive_error_type",
    "_display_name_for_agent_id",
    "_emit_orchestration_progress",
    "_empty_parallel_result",
    "_extract_verdict",
    "_format_role_catalog",
    "_is_transient_error",
    "_normalize_verdict",
    "_should_auto_retry",
    "_parallel_route_decision",
    "_resolve_custom_agent_id",
    "_resolve_session_and_turn",
    "_role_defaults_to_cheap",
    "_route_context_risk_level",
    "_skill_context_from_spec",
    "_tally_votes",
    "_vote_note",
    "_wrap_prompt_with_role_label",
    "orchestration_progress_scope",
    "workflow_settlement_scope",
    # single-agent delegation
    "_call_agent",
    # parallel fan-out
    "_build_parallel_envelope",
    "_call_agent_parallel",
    "_coerce_parallel_specs",
    # vote gate
    "_call_agent_vote",
    # orchestration loop
    "_ORCH_MAX_FINDINGS_PER_WORKER",
    "_ORCH_MAX_FINDINGS_TOTAL",
    "_ORCH_MAX_SPAWNS_CEILING",
    "_coerce_roles",
    "_dedupe_findings",
    "_finder_prompt",
    "_finder_spec",
    "_findings_from_success",
    "_norm_finding",
    "_resolve_max_spawns",
    "_run_orchestration",
    "_split_findings",
    "_synthesis_prompt",
    "_synthesis_spec",
    # judge panels
    "_run_tournament",
    "_run_verdict_repair",
    # pipeline
    "_run_pipeline",
    # declarative DAG (server-side fan-in)
    "_MAX_GRAPH_NODES",
    "_coerce_graph_nodes",
    "_plan_layers",
    "_resolve_node_prompt",
    "_coerce_condition",
    "_evaluate_condition",
    "_run_agent_graph",
    # delegation-budget aliases kept visible for monkeypatch / lazy import
    "register_call_agent_parallel",
    "_check_absolute_cap",
    "_compute_fingerprint",
    "_record_delegation",
]


def register_call_agent_parallel(
    registry: SkillRegistry,
    max_spawns: int = 5,
    depth: int = 1,
) -> int:
    """Register `call_agent_parallel` for hierarchical sub-delegation.

    This is used when ephemeral sub-agents are allowed to spawn their own
    sub-agents (recursive orchestration). The tool is registered with depth
    and budget constraints to prevent infinite recursion.

    Parameters
    ----------
    registry :
        SkillRegistry to register into (typically a cloned registry for
        the sub-agent).
    max_spawns :
        Maximum number of parallel spawns this sub-agent can create.
    depth :
        Delegation depth (0=planner, 1=ephemeral, 2=ephemeral's child).
        Used for context propagation.

    Returns
    -------
    int
        Number of skills registered (always 1 for now).
    """
    from runtime.execution.suckers._delegation_skills_parallel import (
        _call_agent_parallel,
    )

    role_table = _format_role_catalog()
    description = (
        f"Spawn up to {max_spawns} sub-agents CONCURRENTLY for tasks "
        "that decompose cleanly into independent sub-tasks. Use when:\n"
        "  - The task is genuinely parallel (independent dimensions/modules)\n"
        "  - Each sub-task fits a specialist role\n"
        "  - You can integrate the results into a final deliverable\n"
        "\n"
        f"You are at delegation depth {depth}. Budget and spawns are "
        "inherited from your parent.\n"
        "\n"
        "Args: {nodes: list of {agent_id, prompt, ...}, context}\n"
        "\n"
        "Advertised specialist roles:\n"
        f"{role_table}"
    )

    registry.register(
        Skill(
            name="call_agent_parallel",
            description=description,
            affinity=["delegation", "parallel", "orchestration"],
            cost_profile="high",
            trusted_source="skill://public/call_agent_parallel",
            handler=_call_agent_parallel,
        ),
        replace=True,
    )

    return 1
