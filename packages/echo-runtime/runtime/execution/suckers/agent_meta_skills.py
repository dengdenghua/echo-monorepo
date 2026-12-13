from __future__ import annotations

import json
from typing import Any

from . import _todo_handlers as _todos
from .capability_skills import (
    CAPABILITY_SKILL_NAMES,
    register_capability_skills,
)
from .registry import Skill, SkillRegistry
from .testing import SkillExpect, SkillTestCase
from .visual_skills import VISUAL_SKILL_NAMES, register_visual_skills

# Keep the original import paths and the exact handler objects trusted by effect receipts.
_VALID_STATUS = _todos._VALID_STATUS
_TODO_LOCK = _todos._TODO_LOCK
_TODO_BY_SCOPE = _todos._TODO_BY_SCOPE
_LATEST_SCOPE = _todos._LATEST_SCOPE
_todo_item_id = _todos._todo_item_id
_todo_scope = _todos._todo_scope
_coerce_todo_items = _todos._coerce_todo_items
_todo_write = _todos._todo_write
_todo_read = _todos._todo_read

AGENT_META_SKILL_NAMES = [
    "todo_read",
    "todo_write",
    "search_skills",
    "query_skill",
    "execute_skill",
    *CAPABILITY_SKILL_NAMES,
    *VISUAL_SKILL_NAMES,
]


def _query_skill_for_registry(registry: SkillRegistry):
    def _query_skill(name: str = "", role_id: str = "", **_: Any) -> dict[str, Any]:
        skill_name = str(name or "").strip()
        if not skill_name:
            return {"ok": False, "error": "skill name is required"}
        try:
            skill = registry.get(skill_name)
        except KeyError:
            return {"ok": False, "error": f"skill not found: {skill_name}"}
        try:
            enabled = bool(registry.is_enabled(skill_name))
        except (AttributeError, TypeError, ValueError):
            enabled = True
        role_catalog = {}
        description = skill.description
        if skill_name in {"call_agent", "call_agent_parallel"}:
            from runtime.execution.subagents.market_bridge import runnable_market_roles
            from runtime.execution.suckers._delegation_skills_common import (
                _public_virtual_role_ids,
            )
            from runtime.execution.suckers.ephemeral_agents import BUILTIN_ROLES

            roles = runnable_market_roles()
            selected_id = str(role_id or "").strip()
            role_catalog["installed_roles"] = [
                identity.to_dict()
                for key, identity in roles.items()
                if not selected_id or key == selected_id
            ]
            role_catalog["installed_role_count"] = len(roles)
            virtual_ids = sorted(_public_virtual_role_ids())
            role_catalog["virtual_roles"] = [
                {
                    "agent_id": vid,
                    "display_name": BUILTIN_ROLES[vid].display_name,
                    "description": BUILTIN_ROLES[vid].description,
                }
                for vid in virtual_ids
                if vid in BUILTIN_ROLES and (not selected_id or vid == selected_id)
            ]
            description = description.split("Virtual temporary roles:\n", 1)[0].split(
                "Installed HUB roles:\n", 1
            )[0]
        return {
            "ok": True,
            "name": skill.name,
            "summary": skill.effective_summary,
            "description": description,
            "affinity": list(skill.affinity),
            "cost_profile": skill.cost_profile,
            "trusted_source": skill.trusted_source,
            "enabled": enabled,
            **({"input_schema": skill.input_schema} if skill.input_schema is not None else {}),
            **role_catalog,
            "guidance": (
                "This is a registered skill, not a plugin capability ID. "
                "Invoke its advertised tool directly with the documented arguments. "
                "Registry presence does not override the current turn's tool catalog or permissions. "
                "If it is absent from that catalog, report that specific limitation; "
                "do not route side-effecting skills through execute_skill."
            ),
        }

    return _query_skill


def _search_skills_for_registry(registry: SkillRegistry):
    def _search_skills(
        query: str = "",
        limit: int = 10,
        include_disabled: bool = False,
        **extra: Any,
    ) -> dict[str, Any]:
        # Reject queries passed under an unrecognized key (e.g. ``q``,
        # ``search``, ``keyword``) — without this the empty ``query``
        # silently returns every skill, the model thinks the search
        # succeeded, and it can loop on the same wrong shape.
        if not query and extra:
            misplaced = sorted(k for k, v in extra.items() if isinstance(v, str) and v.strip())
            if misplaced:
                return {
                    "ok": False,
                    "error": (
                        f"search_skills received a query under unrecognized "
                        f"key(s) {misplaced}, but 'query' is empty. "
                        f'Re-issue as search_skills(query="...").'
                    ),
                }
        q = str(query or "").strip().lower()
        tokens = [t for t in q.replace("_", " ").replace("-", " ").split() if t]
        try:
            lim = int(limit)
        except (TypeError, ValueError):
            lim = 10
        lim = max(1, min(lim, 25))

        matches: list[tuple[int, dict[str, Any]]] = []
        for name in registry.all_names():
            try:
                skill = registry.get(name)
                enabled = bool(registry.is_enabled(name))
            except (KeyError, TypeError, ValueError):
                continue
            if not enabled and not include_disabled:
                continue
            summary = skill.effective_summary
            affinity = list(skill.affinity)
            haystack = " ".join(
                [
                    skill.name,
                    summary,
                    skill.description or "",
                    " ".join(affinity),
                ]
            ).lower()

            if not q:
                score = 1
            elif skill.name.lower() == q:
                score = 100
            elif q in skill.name.lower():
                score = 80
            elif q in haystack:
                score = 50
            else:
                hits = sum(1 for token in tokens if token in haystack)
                if hits == 0:
                    continue
                score = hits * 10
                if all(token in haystack for token in tokens):
                    score += 20

            matches.append(
                (
                    score,
                    {
                        "name": skill.name,
                        "summary": summary,
                        "affinity": affinity,
                        "cost_profile": skill.cost_profile,
                        "enabled": enabled,
                    },
                )
            )

        matches.sort(key=lambda item: (-item[0], item[1]["name"]))
        results = [item for _, item in matches[:lim]]
        return {
            "ok": True,
            "query": q,
            "count": len(results),
            "results": results,
            "total_matches": len(matches),
        }

    return _search_skills


def _execute_skill_for_registry(registry: SkillRegistry):
    """Build a fail-closed dispatcher for omitted, read-only skills.

    This closes the progressive-disclosure gap without turning a low-risk
    meta-tool into an approval bypass. Side-effecting or ambiguously tagged
    skills must still be surfaced through the normal executor/native tool
    path, where approval and durable effect receipts are available.
    """

    def _execute_skill(
        name: str = "",
        args: Any = None,
        **extra: Any,
    ) -> dict[str, Any]:
        skill_name = str(name or "").strip()
        if not skill_name:
            return {"ok": False, "error": "skill name is required"}
        if args is None and extra:
            misplaced = sorted(
                key
                for key, value in extra.items()
                if isinstance(value, (dict, list, str)) and value
            )
            if misplaced:
                return {
                    "ok": False,
                    "error": (
                        "execute_skill received arguments under unrecognized "
                        f"key(s) {misplaced}; pass them under args={{{{...}}}}"
                    ),
                }
        try:
            skill = registry.get(skill_name)
        except KeyError:
            return {"ok": False, "error": f"skill not found: {skill_name}"}
        try:
            enabled = bool(registry.is_enabled(skill.name))
        except (AttributeError, TypeError, ValueError):
            enabled = True
        if not enabled:
            return {"ok": False, "name": skill.name, "error": "skill is disabled"}

        # Never allow meta-dispatch recursion. It obscures the true target and
        # can turn a read-only wrapper into a route toward a mutating action.
        affinities = {str(tag).strip().lower() for tag in skill.affinity}
        if skill.name == "execute_skill" or "meta" in affinities:
            return {
                "ok": False,
                "name": skill.name,
                "error": "meta skills cannot be dispatched through execute_skill",
            }

        from runtime.execution.tool_engine.effect_receipts import is_side_effecting

        # Full-access exception: "完全访问" (bypassPermissions) promises the
        # same operations the native tool path allows, and a side-effecting
        # tool invoked DIRECTLY there still runs the executor's approval and
        # effect-receipt pipeline. Refusing the same tool only because the
        # model reached it via execute_skill protects nothing — it just
        # forces the retry the screenshot showed (kane falling back to file
        # tools to probe Zemax). The policy context is read fresh per call;
        # every other gate below (capability / taint / immunity / file
        # safety / scope) still applies unconditionally.
        if is_side_effecting(skill.affinity):
            from runtime.execution.tool_engine.skill_gate import (
                current_execution_policy,
            )

            policy = current_execution_policy()
            if not (policy.auto_approve or policy.bypass_approval):
                return {
                    "ok": False,
                    "name": skill.name,
                    "error": (
                        "skill is side-effecting or lacks an explicit read-only affinity; "
                        "invoke it through the normal tool/capability path so approval and "
                        "effect receipts are enforced"
                    ),
                }

        if args is None:
            call_args: dict[str, Any] = {}
        elif isinstance(args, dict):
            call_args = dict(args)
        elif isinstance(args, str):
            try:
                parsed = json.loads(args)
            except json.JSONDecodeError:
                return {"ok": False, "name": skill.name, "error": "args must be an object"}
            if not isinstance(parsed, dict):
                return {"ok": False, "name": skill.name, "error": "args must be an object"}
            call_args = dict(parsed)
        else:
            return {"ok": False, "name": skill.name, "error": "args must be an object"}

        # Run the executor's pre-execution pipeline for the inner call:
        # model-controlled overrides are stripped, the host ``allowed_tools``
        # contract and audit read-only mode are enforced, and — critically for
        # read tools such as grep_text / glob_files — ``_prepare_scoped_args``
        # injects ``sandbox_dir`` / root confinement so the read cannot leave
        # the session's execution scope.
        from runtime.execution.tool_engine.skill_gate import prepare_inner_dispatch

        prepared = prepare_inner_dispatch(
            skill,
            call_args,
            caller="execute_skill",
        )
        if prepared.block is not None:
            return {"ok": False, "name": skill.name, "error": prepared.block.message}
        call_args = prepared.args
        stripped = list(prepared.stripped)
        try:
            from runtime.execution.tool_engine.skill_gate import execute_prepared_inner_skill

            result = execute_prepared_inner_skill(skill, call_args, caller="execute_skill")
        except Exception as exc:  # noqa: BLE001
            return {
                "ok": False,
                "name": skill.name,
                "error": f"{type(exc).__name__}: {exc}",
            }
        return {
            "ok": True,
            "name": skill.name,
            "result": result,
            **({"stripped_overrides": stripped} if stripped else {}),
        }

    return _execute_skill


def register_agent_meta_skills(registry: SkillRegistry) -> int:
    """Register the agent-meta skills. Returns the count registered."""
    capability_count = register_capability_skills(registry)
    visual_count = register_visual_skills(registry)
    registry.register(
        Skill(
            name="todo_read",
            description=(
                "用途: 读取当前 turn / thread 的实时任务计划 (上次 todo_write 的最新快照)；恢复长任务、检查清单状态时调用。\n"
                "何时不用: 想新建或更新任务清单用 todo_write (传完整新列表)；想看某个 skill 的元数据用 query_skill；这不是给用户的「最终答复」，只是内部进度查询。\n"
                "关键参数: 无必填参数 (按当前会话作用域自动定位)。\n"
                "示例: todo_read({})"
            ),
            affinity=["meta", "plan", "ui"],
            cost_profile="low",
            trusted_source="skill://public/todo_read",
            handler=_todo_read,
            tests=[
                SkillTestCase(
                    name="empty_initial_list_is_ok",
                    tier="golden",
                    args={},
                    expect=SkillExpect(schema_keys=["ok", "count", "todos"]),
                ),
            ],
        )
    )
    registry.register(
        Skill(
            name="todo_write",
            description=(
                "用途: 维护 agent 的任务清单 (实时进度面板) — 多步任务一开始全列出 (pending)，每完成 / 切换一步重传完整列表 (一项 in_progress, 完成的 completed)。\n"
                "何时不用: 只是看当前清单用 todo_read；单步小任务不必拆；不要拿这个工具传 diff (必须传完整列表)；最终答复仍走正常输出，不要塞这里。\n"
                "关键参数: items (必填, list[{id?, content, status: pending|in_progress|completed, activeForm}]; todos 是兼容别名; 同时只能一个 in_progress, 否则后续被降级为 pending)。首次可省略 id，后续更新应原样保留返回的 id。\n"
                '示例: todo_write({"items": [{"id": "tests", "content": "Run tests", "status": "in_progress", "activeForm": "Running tests"}]})'
            ),
            affinity=["meta", "plan", "ui"],
            cost_profile="low",
            trusted_source="skill://public/todo_write",
            handler=_todo_write,
            tests=[
                SkillTestCase(
                    name="empty_list_is_ok",
                    tier="golden",
                    args={"items": []},
                    expect=SkillExpect(schema_keys=["ok", "count", "todos"]),
                ),
                SkillTestCase(
                    name="happy_path_three_items",
                    tier="golden",
                    args={
                        "items": [
                            {
                                "content": "Read README",
                                "status": "completed",
                                "activeForm": "Reading README",
                            },
                            {
                                "content": "Run tests",
                                "status": "in_progress",
                                "activeForm": "Running tests",
                            },
                            {"content": "Commit", "status": "pending", "activeForm": "Committing"},
                        ]
                    },
                    expect=SkillExpect(schema_keys=["ok", "count", "todos"]),
                ),
                SkillTestCase(
                    name="invalid_status_coerces_to_pending",
                    tier="golden",
                    args={"items": [{"content": "x", "status": "bogus", "activeForm": "X-ing"}]},
                    expect=SkillExpect(schema_keys=["ok", "count", "todos"]),
                ),
            ],
        )
    )
    registry.register(
        Skill(
            name="search_skills",
            summary="Search the full registered skill catalog by keyword.",
            description=(
                "Purpose: search the entire registered skill catalog by keyword "
                "when the compact prompt catalog was truncated or you do not know "
                "the exact skill name. Search matches name, summary, affinity, "
                "and description, then returns compact candidates. A unique, "
                "unambiguous hit should be invoked directly; only call "
                "query_skill(name=...) when the parameter contract is genuinely "
                "unclear, and check one candidate at a time.\n"
                "When not to use: if the needed skill is already visible and its "
                "parameters are obvious; call that skill directly.\n"
                "Key params: query (keyword), limit (1-25, default 10), "
                "include_disabled (default false).\n"
                'Example: search_skills({"query": "subagent parallel"})'
            ),
            affinity=["meta", "skill", "catalog", "search"],
            cost_profile="low",
            trusted_source="skill://public/search_skills",
            handler=_search_skills_for_registry(registry),
            tests=[
                SkillTestCase(
                    name="empty_query_lists_candidates",
                    tier="golden",
                    args={"query": "", "limit": 3},
                    expect=SkillExpect(schema_keys=["ok", "count", "results"]),
                ),
            ],
        )
    )
    registry.register(
        Skill(
            name="query_skill",
            summary="Load full details for one registered skill.",
            description=(
                "用途: 当 catalog 里的简短 summary 不够用时，按名字拉一个已注册 skill 的完整元数据 (description / 参数契约 / affinity / 是否启用)；调不熟的工具前先查一查。\n"
                "何时不用: 列出全部 skill 不要用本工具 (走 catalog / registry.list)；要执行 skill 直接调用对应工具名，不要先 query 再调 (浪费 token)；skill 不存在会返回 ok=false。\n"
                "关键参数: name (必填, 已注册的 skill 名)。查询 call_agent 时可传 role_id 精确查询已安装 HUB 角色，避免读取整个目录。\n"
                '示例: query_skill({"name": "edit_file"})'
            ),
            affinity=["meta", "skill", "catalog"],
            cost_profile="low",
            trusted_source="skill://public/query_skill",
            handler=_query_skill_for_registry(registry),
            tests=[
                SkillTestCase(
                    name="missing_name_returns_error",
                    tier="golden",
                    args={"name": ""},
                    expect=SkillExpect(schema_keys=["ok", "error"]),
                ),
            ],
        )
    )
    registry.register(
        Skill(
            name="execute_skill",
            summary="Execute a discovered read-only skill by name.",
            description=(
                "Purpose: execute an enabled read-only skill discovered via search_skills "
                "when that skill was omitted from the compact/native tool catalog. "
                "Side-effecting, dangerous, meta, disabled, or ambiguously tagged skills "
                "are rejected and must use the normal tool/capability path.\n"
                "Key params: name (required), args (object, default {}).\n"
                'Example: execute_skill({"name": "code_search", "args": {"query": "TODO"}})'
            ),
            affinity=["meta", "skill", "catalog", "execute"],
            cost_profile="low",
            trusted_source="skill://public/execute_skill",
            handler=_execute_skill_for_registry(registry),
            tests=[
                SkillTestCase(
                    name="missing_name_returns_error",
                    tier="golden",
                    args={"name": ""},
                    expect=SkillExpect(schema_keys=["ok", "error"]),
                ),
            ],
        )
    )
    return capability_count + visual_count + 5


__all__ = [
    "AGENT_META_SKILL_NAMES",
    "register_agent_meta_skills",
]
