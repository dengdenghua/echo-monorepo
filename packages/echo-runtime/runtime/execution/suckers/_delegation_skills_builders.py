"""Pure skill builders for ``delegation_skills.register_delegation_skills``.

Extracted from ``delegation_skills.py`` so that ``register_delegation_skills``
remains concise and every builder / registrar stays well below the function
and file length limits while preserving 100% of registered ``Skill`` metadata
and golden test cases.
"""

from __future__ import annotations

from typing import Any

from .registry import Skill
from .testing import SkillExpect, SkillTestCase


def _build_call_agent_skill(role_table: str, handler: Any) -> Skill:
    """Build the ``call_agent`` single-subagent delegation skill."""
    description = (
        "Spawn a temporary virtual subagent for one focused task (e.g. explorer, researcher, "
        "reviewer, debugger, implementer, architect, synthesizer, or a custom task role such as "
        "'deps-auditor' / 'docs-analyst'). Never pass registered user/team personas "
        "(eve, kane, zero, luna, etc.) in solo subagent calls — those belong to group collaboration. "
        "The temporary virtual worker runs in isolation with task-scoped tools within the parent "
        "permission ceiling and reports back in this turn. "
        "Use query_skill(name='call_agent') to inspect virtual temporary roles if needed. "
        "Invoke through the native tool channel and wait for the actual result; "
        "printed DSML/XML/JSON is not execution. "
        "Args: agent_id, prompt; optional skills/tools, skill_pack(s), plugins, output_schema, "
        "input_files/output_files, isolate (host-created worktree). "
        "Extra skill requests cannot broaden parent permissions. "
        "Returns success, output, error and virtual role identity. Report failure honestly. "
        "Use when delegation or parallel research/audit is useful, within the per-turn budget.\n"
        "Virtual temporary roles:\n"
        f"{role_table}"
    )
    return Skill(
        name="call_agent",
        description=description,
        affinity=["delegation", "subagent", "task", "last-resort"],
        cost_profile="high",  # spawns a separate LLM turn
        trusted_source="skill://public/call_agent",
        handler=handler,
        tests=[
            SkillTestCase(
                name="missing_agent_id_returns_error",
                tier="golden",
                args={"agent_id": "", "prompt": "hi"},
                expect=SkillExpect(
                    schema_keys=[
                        "agent_id",
                        "output",
                        "success",
                        "error",
                    ]
                ),
                custom_predicate=lambda r: (
                    isinstance(r, dict)
                    and r.get("success") is False
                    and "agent_id is required" in (r.get("error") or "")
                ),
            ),
        ],
    )


def _build_call_agent_parallel_skill(role_table: str, handler: Any) -> Skill:
    """Build the ``call_agent_parallel`` fan-out delegation skill."""
    parallel_description = (
        "Spawn N sub-agents CONCURRENTLY (Kimi-style swarm) for tasks "
        "that decompose cleanly into independent sub-tasks each "
        "needing a specialist. All siblings + lead share a turn-scoped "
        "blackboard (bb_read / bb_write / bb_keys) so they can exchange "
        "partial findings.\n"
        "\n"
        "Availability: this is a real parallel delegation tool in ordinary "
        "Agent/ReAct mode as well as explicit swarm mode. In Agent mode, use "
        "it when multiple independent lanes would materially improve speed "
        "or quality; the lead remains responsible for synthesis and final "
        "delivery.\n"
        "\n"
        "Use it when:\n"
        "  - The task is genuinely parallel (research lanes, file areas, "
        "vendor comparisons, review lanes), AND\n"
        "  - Each sub-task fits an advertised specialist role, AND\n"
        "  - The lead can integrate the returned summaries into a final "
        "deliverable in the same turn.\n"
        "\n"
        "Skip if:\n"
        "  - Sub-tasks are sequential (each depends on previous output) — "
        "use serial reasoning instead.\n"
        "  - You'd just be parallelizing trivial work — overhead > gain.\n"
        "  - A single web_search/read_file pass is enough.\n"
        "\n"
        "Swarm workflow hint: update todo_write first, assign independent "
        "roles dynamically, ask workers to bb_write compact findings under "
        "clear keys, then bb_keys/bb_read, synthesize, verify/cross-check, "
        "and produce the final answer or file deliverable. Do NOT stop after "
        "the parallel call with only raw worker logs.\n"
        "\n"
        "Honesty contract: if the returned envelope has ``partial=True`` or "
        "``failed > 0``, your final answer MUST include a brief run-status "
        'line such as "Subagent status: 3/5 succeeded; 2 failed" and MUST '
        "not say that all lanes completed. Name the failed lanes from "
        "``failures[].task_label`` / ``failures[].agent_id`` and either "
        "disclose the gap or explicitly describe how you filled it yourself.\n"
        "\n"
        "Budget (2026-06 smart-budget): Each spec counts independently. "
        "First-time failures are FREE (you can fix and retry). Repeat "
        "failures (same agent + same prompt) count. Absolute cap: 5 "
        "delegations/turn. Wall-clock = max(per-agent time), not sum.\n"
        "\n"
        "Args: {specs: list[{agent_id: string, prompt: string, "
        "task_id?: string, objective?: string, inputs?: list|string, "
        "deliverable?: string, dependencies?: list[string], "
        "acceptance_criteria?: list[string]|string, "
        "skills?/tools?: list of concrete skill names, "
        "skill_pack(s)?: research/web/browser/files/code/review/write/"
        "memory/shell, plugins?: plugin/package hints, "
        "input_files?: list[string], output_files?: list[string], isolate?: bool}], "
        "timeout_s?: int (per-agent, default 900), "
        "completion_policy?: all|first_completed|first_success|quorum "
        "(default all), quorum?: int (strict majority by default)}. "
        "Use first_success for redundant racers and quorum when enough "
        "independent evidence should settle the batch; unused lanes are "
        "cooperatively cancelled to stop token spend.\n"
        "Use the canonical keys `agent_id` and `prompt`. Legacy `role` and "
        "`goal` are accepted for compatibility, but do not prefer them in new calls.\n"
        "For coordinated deliverables, include task_id, objective, deliverable, "
        "dependencies, and acceptance_criteria on every spec. These fields are "
        "persisted as the recoverable task graph; do not hide them only inside prompt.\n"
        "\n"
        "`isolate: true` runs that ONE spec inside its own git worktree, so "
        "its writes cannot collide with a sibling's. Set it on every lane that "
        "EDITS FILES when more than one lane writes — parallel writes to a "
        "shared checkout corrupt each other. Read-only lanes should leave it "
        "off (a worktree costs a checkout). The host snapshots current working files, "
        "including uncommitted changes, and returns a durable `worktree.patch` "
        "reference with a `diff` preview. Changes require verification and explicit "
        "application to the project. The worktree lives until the actual child stops; "
        "failed or cancelled attempts preserve partial patches and do not auto-retry. "
        "The host chooses the directory within the task's approved output scope.\n"
        "\n"
        "Returns: {ok, successes:[{role, agent_id, output, files_touched, "
        "diff?, worktree?, isolated?, artifacts?, artifact_handoff?}], "
        "failures:[{role, agent_id, error, error_type}], partial, total, "
        "success_count, completion_policy, completion_target, "
        "policy_satisfied, cancelled_count, notes:[...], plus legacy keys "
        "(results, count, succeeded, failed, outputs)}. ``ok=False`` only "
        "when zero workers succeed — partial failures still return ok=True "
        "with the surviving outputs and a [partial-degradation] note in "
        "``notes`` so you can synthesise from what came back.\n"
        "\n"
        "Available specialist roles (same as call_agent):\n"
        f"{role_table}"
    )
    return Skill(
        name="call_agent_parallel",
        description=parallel_description,
        affinity=["delegation", "subagent", "parallel", "swarm"],
        cost_profile="high",  # spawns N separate LLM turns
        trusted_source="skill://public/call_agent_parallel",
        handler=handler,
        tests=[
            SkillTestCase(
                name="empty_specs_returns_error",
                tier="golden",
                args={"specs": []},
                expect=SkillExpect(
                    schema_keys=[
                        "ok",
                        "successes",
                        "failures",
                        "partial",
                        "total",
                        "success_count",
                        "notes",
                        "results",
                        "count",
                        "outputs",
                        "error",
                    ]
                ),
                custom_predicate=lambda r: (
                    isinstance(r, dict)
                    and r.get("count") == 0
                    and r.get("ok") is False
                    and r.get("partial") is False
                    and r.get("successes") == []
                ),
            ),
        ],
    )


def _build_call_agent_vote_skill(handler: Any) -> Skill:
    """Build the ``call_agent_vote`` consensus verification gate skill."""
    vote_description = (
        "Verification gate — spawn N INDEPENDENT voters on the SAME "
        "question and tally a MAJORITY verdict (with confidence + dissent). "
        "This is the adversarial-verify / judge-panel pattern: confirm or "
        "refute a claim with independent judgment instead of trusting one "
        "agent.\n"
        "\n"
        "Use it for decisions that matter: 'is this bug real?', 'does this "
        "patch actually fix it?', 'is this answer correct?', 'which option is "
        "safer: A or B?'. A natural pairing is call_agent_parallel (gather "
        "candidate answers) → call_agent_vote (adjudicate them).\n"
        "\n"
        "Each voter runs in its own context and must emit `VERDICT: <choice>` "
        "then `REASON: <one line>`. Unparseable replies count as abstentions; "
        "a split returns verdict=null with tie=true (no decision — you break "
        "it or escalate).\n"
        "\n"
        "Args: {question: string (the claim / question to judge), n?: int "
        "2-5 voters (default 3 · odd avoids ties), choices?: list[string] a "
        'fixed ballot e.g. ["yes","no"] (omit for a free-form verdict), '
        "agent_id?: voter role (default reviewer), timeout_s?: int}.\n"
        "\n"
        "Returns: {ok, verdict (null on tie / no-verdict), confidence (0-1), "
        "unanimous, tie, tie_between, tally:{choice:count}, "
        "votes:[{verdict, reason, codename, abstained}], votes_cast, "
        "abstentions, note, honesty_warning}.\n"
        "\n"
        "Budget: each voter is one delegation against the 5/turn cap, so a "
        "3-voter vote uses 3. Reserve it for decisions worth the spend."
    )
    return Skill(
        name="call_agent_vote",
        description=vote_description,
        affinity=["delegation", "verify", "vote", "consensus", "judge"],
        cost_profile="high",  # spawns N separate LLM turns
        trusted_source="skill://public/call_agent_vote",
        handler=handler,
        tests=[
            SkillTestCase(
                name="missing_question_returns_error",
                tier="golden",
                args={"question": ""},
                expect=SkillExpect(
                    schema_keys=[
                        "ok",
                        "verdict",
                        "tally",
                        "votes",
                        "note",
                    ]
                ),
                custom_predicate=lambda r: (
                    isinstance(r, dict)
                    and r.get("ok") is False
                    and "required" in (r.get("error") or "")
                ),
            ),
        ],
    )


def build_core_delegation_skills(
    role_table: str,
    *,
    call_agent_handler: Any,
    parallel_handler: Any,
    vote_handler: Any,
) -> tuple[Skill, ...]:
    """Build single-agent, parallel fan-out, and consensus vote skills."""
    return (
        _build_call_agent_skill(role_table, call_agent_handler),
        _build_call_agent_parallel_skill(role_table, parallel_handler),
        _build_call_agent_vote_skill(vote_handler),
    )


def _build_orchestration_skill(handler: Any) -> Skill:
    """Build the ``run_orchestration`` deterministic discovery loop skill."""
    orchestrate_description = (
        "Run a DETERMINISTIC multi-round discovery loop end-to-end in one "
        "call: fan out N workers per round, split their findings (one per "
        "line), de-duplicate against everything seen so far, and loop until "
        "no new findings arrive (or the round budget runs out) — optionally "
        "vote-verifying each finding. The control flow (looping, dedup, "
        "stop-when-dry) is code, not the model, so nothing is skipped.\n"
        "\n"
        "Use it for EXHAUSTIVE discovery where one pass isn't enough: 'find "
        "all the edge cases', 'enumerate every place X happens', 'gather "
        "everything known about Y'. This is the loop the flat per-turn cap "
        "normally forbids — it runs inside a bounded spawn budget instead.\n"
        "\n"
        "Args: {goal: string (what to discover), n?: int 1-6 workers/round "
        "(default 3), rounds?: int 1-5 (default 2), patience?: int 0-3 dry "
        "rounds tolerated before stopping (default 1), verify?: bool "
        "(default false — vote-verify each finding), synthesize?: bool "
        "(default false — fold the confirmed findings into ONE coherent "
        "answer via a final synthesizer; returned in `synthesis`), choices?: "
        "[keep,drop]-style ballot for verify, max_spawns?: int total spawn "
        "budget (auto-sized, capped at 48), agent_id?: worker role, or a LIST "
        "of roles rotated across workers for diverse lenses, e.g. "
        "[researcher, explorer, critic] (default researcher)}.\n"
        "\n"
        "Returns: {ok, goal, collected:[...], confirmed:[...] (== collected "
        "unless verify), count, rounds_run, fresh_per_round:[...], verified, "
        "unverified, synthesis (str, '' unless synthesize), shared (bool — "
        "findings published to the turn blackboard), inherited (int — findings "
        "seeded from siblings' blackboard entries), stopped_reason "
        "(rounds|dry|budget|cap), budget_used, max_spawns, failures (list of "
        "{role, error, error_type} — de-duplicated sub-agent failure summaries, "
        "empty when every worker succeeded), failure_count (int — raw total of "
        "failed sub-agent runs), note (str — a warning when any sub-agent "
        "failed; '' otherwise)}.\n"
        "\n"
        "Coordination: findings are auto-shared on the turn's blackboard, so a "
        "sibling agent or a later orchestration on the same goal builds on "
        "them instead of re-discovering — enforced by the harness, no manual "
        "bb_write needed.\n"
        "\n"
        "Budget: one orchestration costs ONE against the 5/turn delegation "
        "cap; its internal fan-outs/votes draw from the bounded spawn budget, "
        "not the turn cap. Reserve it for genuinely multi-round work."
    )
    return Skill(
        name="run_orchestration",
        description=orchestrate_description,
        affinity=["delegation", "orchestration", "swarm", "discovery", "loop"],
        cost_profile="high",  # spawns many LLM turns under a budget
        trusted_source="skill://public/run_orchestration",
        handler=handler,
        tests=[
            SkillTestCase(
                name="missing_goal_returns_error",
                tier="golden",
                args={"goal": ""},
                expect=SkillExpect(
                    schema_keys=[
                        "ok",
                        "collected",
                        "confirmed",
                        "count",
                    ]
                ),
                custom_predicate=lambda r: (
                    isinstance(r, dict)
                    and r.get("ok") is False
                    and "required" in (r.get("error") or "")
                ),
            ),
        ],
    )


def _build_verdict_repair_skill(handler: Any) -> Skill:
    """Build the ``verdict_repair`` produce-judge-rewrite quality loop skill."""
    verdict_repair_description = (
        "Run a task through a CLOSED quality loop in one call: a worker "
        "produces a result, an independent panel VOTES pass/fail on it, and a "
        "rejection drives a corrected re-attempt that is FED the reviewers' "
        "critique — produce → judge → rewrite → re-judge, bounded. The loop "
        "(stop-on-pass, bound, feeding the critique forward) is deterministic "
        "code, not the model, so a FAIL actually triggers a fix instead of just "
        "shipping.\n"
        "\n"
        "Use it when correctness matters more than speed and a single attempt "
        "isn't trustworthy: 'write this function AND make sure it's right', "
        "'draft the migration and have it reviewed until it passes', 'answer "
        "this, but verify before returning'.\n"
        "\n"
        "Args: {task: string (what to accomplish), agent_id?: worker role "
        "(default general), judge_n?: int 2-5 voters on the gate (default 3), "
        "max_repairs?: int 0-4 corrective re-attempts (default 2), choices?: "
        "[accept,reject]-style ballot where the FIRST label means accept "
        "(default [pass,fail])}.\n"
        "\n"
        "Returns: {ok, task, passed (bool — did it clear the gate), repaired "
        "(bool — only reached pass AFTER a repair), output (the accepted/best "
        "result), attempts, verdict, confidence, rounds:[{attempt, passed, "
        "verdict, critique}], max_spawns}.\n"
        "\n"
        "Budget: one call costs ONE against the 5/turn delegation cap; its "
        "internal produce/judge fan-outs draw from a bounded spawn budget."
    )
    return Skill(
        name="verdict_repair",
        description=verdict_repair_description,
        affinity=["delegation", "verify", "repair", "critique", "quality", "judge"],
        cost_profile="high",  # spawns producers + voters across rounds
        trusted_source="skill://public/verdict_repair",
        handler=handler,
        tests=[
            SkillTestCase(
                name="missing_task_returns_error",
                tier="golden",
                args={"task": ""},
                expect=SkillExpect(
                    schema_keys=[
                        "ok",
                        "passed",
                        "output",
                        "attempts",
                        "rounds",
                    ]
                ),
                custom_predicate=lambda r: (
                    isinstance(r, dict)
                    and r.get("ok") is False
                    and "required" in (r.get("error") or "")
                ),
            ),
        ],
    )


def _build_tournament_skill(handler: Any) -> Skill:
    """Build the ``tournament`` best-of-N isolated worktree candidate skill."""
    tournament_description = (
        "Attempt the SAME goal N independent times, each in its OWN isolated "
        "git worktree (no collisions), then have an independent panel VOTE on "
        "which result is best — best-of-N with a judge. Builds on echo's "
        "worktree isolation (the candidates) plus call_agent_vote (the judge); "
        "selection is deterministic code. NEVER auto-applies: the winning diff "
        "and durable patch reference are returned for review and an explicit "
        "application decision. Each candidate starts from the approved project's "
        "working files, including uncommitted changes.\n"
        "\n"
        "Use it when one attempt is unreliable and the solution space is wide, "
        "so divergent tries help: 'implement X — try a few approaches and keep "
        "the best', 'refactor this several ways and pick the cleanest'. Costly "
        "(N full coding sub-agents + voters) — reserve it for genuinely "
        "high-value or ambiguous work.\n"
        "\n"
        "Args: {goal: string (what each candidate should accomplish), n?: int "
        "2-5 candidates (default 3), agent_id?: worker role (default "
        "worktree_writer), judge_n?: int 2-5 voters (default 3), repo_root?: "
        "path (must match the host-approved project), input_files?: list[str], "
        "output_files?: list[str], max_workers?: int (default 4), "
        "timeout_s?: int (per child; the parent deadline still applies)}.\n"
        "\n"
        "Returns: {ok, goal, decided_by (judge|only_candidate|judge_abstained|"
        "none), candidate_count, viable_count, winner:{id, files, diff, worktree}, "
        "candidates:[{id, ok, viable, files, error, worktree?}], selection_id, "
        "spawns_used, retry_allowed:false, note}. Failed candidates retain their "
        "patch or retained_workspace coordinates. Producers and read-only judges "
        "share the spawn budget, deadline and cancellation. Do not automatically "
        "repeat a tournament after a partial or interrupted run."
    )
    return Skill(
        name="tournament",
        description=tournament_description,
        affinity=["delegation", "worktree", "tournament", "best_of", "judge", "candidates"],
        cost_profile="high",  # N coding sub-agents in worktrees + voters
        trusted_source="skill://public/tournament",
        handler=handler,
        tests=[
            SkillTestCase(
                name="missing_goal_returns_error",
                tier="golden",
                args={"goal": ""},
                expect=SkillExpect(
                    schema_keys=[
                        "ok",
                        "winner",
                        "candidates",
                        "decided_by",
                    ]
                ),
                custom_predicate=lambda r: (
                    isinstance(r, dict)
                    and r.get("ok") is False
                    and "required" in (r.get("error") or "")
                ),
            ),
        ],
    )


def build_loop_and_panel_skills(
    *,
    orchestration_handler: Any,
    verdict_repair_handler: Any,
    tournament_handler: Any,
) -> tuple[Skill, ...]:
    """Build orchestration loop, verdict-repair, and tournament skills."""
    return (
        _build_orchestration_skill(orchestration_handler),
        _build_verdict_repair_skill(verdict_repair_handler),
        _build_tournament_skill(tournament_handler),
    )


def _build_pipeline_skill(handler: Any) -> Skill:
    """Build the ``run_pipeline`` item-chain pipeline skill."""
    pipeline_description = (
        "Process a list of items through ORDERED STAGES without waiting for "
        "all items to complete each stage before advancing — item A can be in "
        "stage 3 while item B is still in stage 1.\n"
        "\n"
        "Use it when:\n"
        "  - You have N independent items (files, URLs, tasks) that each need "
        "the SAME sequence of specialist passes (find → review → fix, or "
        "extract → classify → summarise).\n"
        "  - Stages are sequential PER ITEM (each stage needs the previous "
        "output for that item), but items themselves are independent.\n"
        "  - You want true pipeline throughput: wall-clock = max(slowest item "
        "chain), not sum of slowest-per-stage.\n"
        "\n"
        "Stage prompt templates use:\n"
        "  {item}   — the original item value\n"
        "  {prev}   — previous stage's output for this item (empty for stage 0)\n"
        "  {stage0_output}, {stage1_output}, ... — any earlier stage's output\n"
        "\n"
        "A failed stage halts that item's chain; remaining stages for that item "
        "are skipped. Other items continue.\n"
        "\n"
        "Args: {items: list[str|dict] (up to 16), "
        "stages: list[{prompt_template: str, agent_id?: str}] (up to 4 stages), "
        "default_agent_id?: str (used when stage omits agent_id, default researcher), "
        "timeout_s?: int (per-subagent, default 900)}.\n"
        "\n"
        "Returns: {ok, results:[{item, stages:[{stage, agent_id, output, ok}], "
        "final_output, ok}], success_count, failure_count, total, stages_run}.\n"
        "\n"
        "Budget: one pipeline costs ONE against the 5/turn delegation cap; "
        "item × stage spawn budget is managed internally."
    )
    return Skill(
        name="run_pipeline",
        description=pipeline_description,
        affinity=["delegation", "pipeline", "stages", "multi-step", "batch"],
        cost_profile="high",
        trusted_source="skill://public/run_pipeline",
        handler=handler,
        tests=[
            SkillTestCase(
                name="empty_items_returns_error",
                tier="golden",
                args={"items": [], "stages": [{"prompt_template": "review {item}"}]},
                expect=SkillExpect(
                    schema_keys=[
                        "ok",
                        "results",
                        "success_count",
                        "failure_count",
                        "total",
                    ]
                ),
                custom_predicate=lambda r: (
                    isinstance(r, dict)
                    and r.get("ok") is False
                    and "required" in (r.get("error") or "")
                ),
            ),
            SkillTestCase(
                name="empty_stages_returns_error",
                tier="golden",
                args={"items": ["foo"], "stages": []},
                expect=SkillExpect(
                    schema_keys=[
                        "ok",
                        "results",
                        "success_count",
                        "failure_count",
                        "total",
                    ]
                ),
                custom_predicate=lambda r: (
                    isinstance(r, dict)
                    and r.get("ok") is False
                    and "required" in (r.get("error") or "")
                ),
            ),
        ],
    )


def _build_graph_skill(max_graph_nodes: int, handler: Any) -> Skill:
    """Build the ``call_agent_graph`` declarative DAG skill."""
    graph_description = (
        "Run a DAG of subagents where one lane CONSUMES another lane's output. "
        "Declare each node's `depends_on`; independent nodes run concurrently "
        "and the runtime derives the execution order.\n"
        "\n"
        "Use it when call_agent_parallel is not enough because a later step "
        "needs an earlier step's result:\n"
        "  - two investigations in parallel, then one node that reconciles both;\n"
        "  - find → verify → write-up, where each stage reads the last;\n"
        "  - a diamond: split into lanes, then fold back into one answer.\n"
        "\n"
        "A node prompt may reference an upstream output:\n"
        "  {node_id.output}        — that node's full reply text\n"
        "  {node_id.output.field}  — a field, when that node used output_schema\n"
        "The substitution happens SERVER-SIDE, so upstream text never passes "
        "through your context — that is the point of using a graph instead of "
        "running lanes yourself and pasting results into the next prompt.\n"
        "\n"
        "Prefer call_agent_parallel when lanes are independent (cheaper, one "
        "layer). Prefer run_pipeline when many ITEMS each need the same stage "
        "chain. Use this when the TOPOLOGY itself has a join.\n"
        "\n"
        f"Args: {{nodes: list[{{id: str, prompt: str, depends_on?: list[str], "
        f"agent_id?: str, output_schema?: object, isolate?: bool, when?: object}}] "
        f"(up to {max_graph_nodes}), "
        "default_agent_id?: str (default researcher), "
        "timeout_s?: int (per-subagent, default 900), "
        "resume_token?: str (from a previous run's return)}.\n"
        "\n"
        "`isolate: true` gives that node its own git worktree — set it on nodes "
        "that EDIT FILES so concurrent writers in the same layer cannot collide. "
        "The node's diff comes back for review; nothing is auto-merged.\n"
        "\n"
        "Returns: {ok, nodes:{id:{id, agent_id, output, ok, error?, skipped?}}, "
        "order:[[id,...],...] (execution layers), terminal:[str] (leaf outputs), "
        "layers_run, success_count, failure_count, total}.\n"
        "\n"
        "Cycles and unknown depends_on are rejected before any spawn. A node "
        "whose upstream failed is skipped and reported, not run with an "
        "unresolved placeholder.\n"
        "\n"
        "Conditional branches: `when` is a bounded data-only expression over "
        "explicit dependency output, e.g. "
        "`{ref:'judge.output.approved', op:'eq', value:true}`. Operators: "
        "eq/ne/truthy/falsy/in/not_in/contains/gt/gte/lt/lte; combine with "
        "`all`, `any`, or `not`. A false branch is skipped without spending a "
        "spawn. Arbitrary code, back-edges and unbounded loops are rejected.\n"
        "\n"
        "Budget: one graph costs ONE against the 5/turn delegation cap; "
        "per-node spawns are charged against the internal spawn budget."
        "\n\n"
        "Resume: pass the returned `resume_token` back to re-run the same "
        "graph without respawning completed nodes - unchanged nodes replay "
        "their recorded result (0 spawns), a node whose prompt/role/schema "
        "changed respawns, and failed or empty nodes always re-run. The "
        "token is in-memory only (not valid across process restarts) and an "
        "unknown token is an error, not a cold run."
    )
    return Skill(
        name="call_agent_graph",
        description=graph_description,
        affinity=["delegation", "graph", "dag", "fan-in", "depends_on", "multi-agent"],
        cost_profile="high",
        trusted_source="skill://public/call_agent_graph",
        handler=handler,
        tests=[
            SkillTestCase(
                name="missing_nodes_returns_error",
                tier="golden",
                args={},
                expect=SkillExpect(schema_keys=["ok", "nodes", "success_count", "failure_count"]),
                custom_predicate=lambda r: (
                    isinstance(r, dict)
                    and r.get("ok") is False
                    and "required" in (r.get("error") or "")
                ),
            ),
            SkillTestCase(
                name="cycle_is_rejected_before_spawning",
                tier="golden",
                args={
                    "nodes": [
                        {"id": "a", "prompt": "x", "depends_on": ["b"]},
                        {"id": "b", "prompt": "y", "depends_on": ["a"]},
                    ]
                },
                expect=SkillExpect(schema_keys=["ok", "nodes", "success_count", "failure_count"]),
                custom_predicate=lambda r: (
                    isinstance(r, dict)
                    and r.get("ok") is False
                    and "cycle" in (r.get("error") or "")
                ),
            ),
        ],
    )


def build_structured_flow_skills(
    *,
    pipeline_handler: Any,
    graph_handler: Any,
    max_graph_nodes: int,
) -> tuple[Skill, ...]:
    """Build ordered pipeline and declarative DAG skills."""
    return (
        _build_pipeline_skill(pipeline_handler),
        _build_graph_skill(max_graph_nodes, graph_handler),
    )


def build_candidate_patch_skills(
    *,
    inspect_handler: Any,
    apply_handler: Any,
    reconcile_handler: Any,
) -> tuple[Skill, ...]:
    """Build the candidate-patch inspection, application, and reconciliation skills."""
    return (
        Skill(
            name="inspect_candidate_patch",
            summary="Inspect a host-exported isolated patch before application.",
            description=(
                "Inspect an isolated candidate patch previously returned by call_agent or "
                "tournament. Pass only candidate_sha256 from the worktree receipt. The host "
                "resolves the actual patch, baseline and project from its durable journal, "
                "checks every path and exact before/after state, and returns an inspection_id "
                "plus a bounded diff. This does not modify project files."
            ),
            affinity=["delegation", "candidate", "read", "inspect", "diff"],
            cost_profile="low",
            trusted_source="skill://public/inspect_candidate_patch",
            handler=inspect_handler,
        ),
        Skill(
            name="apply_candidate_patch",
            summary="Apply an inspected candidate through the host transaction boundary.",
            description=(
                "Apply a candidate only after inspect_candidate_patch. Pass its opaque "
                "inspection_id; never pass a filesystem path. The host revalidates the source, "
                "takes all file leases, journals before effects, verifies exact output bytes, "
                "and rolls back on failure. A candidate whose artifact contract failed is "
                "blocked unless allow_invalid_contract=true is explicitly supplied after diff "
                "review."
            ),
            affinity=["delegation", "candidate", "write", "dangerous"],
            cost_profile="mid",
            trusted_source="skill://public/apply_candidate_patch",
            handler=apply_handler,
        ),
        Skill(
            name="reconcile_candidate_patch",
            summary="Reconcile an interrupted candidate patch transaction.",
            description=(
                "Reconcile a patch_apply_started operation after interruption or an uncertain "
                "journal result. Pass only its host-issued operation_id. The host compares every "
                "file with durable old/new fingerprints, settles a fully applied transaction, "
                "restores known partial changes, and leaves externally changed files untouched."
            ),
            affinity=["delegation", "candidate", "write", "dangerous", "reconcile"],
            cost_profile="mid",
            trusted_source="skill://public/reconcile_candidate_patch",
            handler=reconcile_handler,
        ),
    )
