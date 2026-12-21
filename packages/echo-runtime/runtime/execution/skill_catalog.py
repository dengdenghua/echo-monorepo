"""Skill groups and bundled aliases for permission checks without loading registrars."""

from __future__ import annotations

from pathlib import Path
from typing import Any

_CATALOG: dict[str, dict[str, Any]] = {
    # ── atomic base (no side effects · always-on) ─────────────
    "list_cwd": {"group": "builtin", "atomic": True},
    "read_file": {"group": "builtin", "atomic": True},
    "file_stats": {"group": "builtin", "atomic": True},
    "count_words": {"group": "builtin", "atomic": True},
    "hash_text": {"group": "builtin", "atomic": True},
    "use_chatgpt_connector": {"group": "builtin", "atomic": True},
    "visual_guidelines": {"group": "visual", "atomic": True},
    "show_ui": {"group": "visual", "atomic": True},
    "show_visual": {"group": "visual", "atomic": False},
    "visual_status": {"group": "visual", "atomic": False},
    # File-system discovery/search. These are read-only and are mentioned by
    # the builtin tool descriptions, so they must be callable anywhere the
    # model can see those hints.
    "glob_files": {"group": "fs_search", "atomic": True},
    "grep_text": {"group": "fs_search", "atomic": True},
    "tree": {"group": "fs_search", "atomic": True},
    "read_file_range": {"group": "fs_search", "atomic": True},
    # ── web (httpx) ──────────────────────────────────────────
    "fetch_url": {"group": "web", "atomic": False},
    "web_search": {"group": "web", "atomic": False},
    "web_fetch": {"group": "web", "atomic": False},
    "crawl_site": {"group": "crawler", "atomic": False},
    "platform_search": {"group": "web", "atomic": False},
    "platform_read": {"group": "web", "atomic": False},
    "platform_collect": {"group": "web", "atomic": False},
    "platform_monitor": {"group": "web", "atomic": False},
    "reach_doctor": {"group": "web", "atomic": False},
    "search_image_by_text": {"group": "kimi_compat", "atomic": False},
    "search_image_by_image": {"group": "kimi_compat", "atomic": False},
    "get_data_source_desc": {"group": "kimi_compat", "atomic": True},
    "get_data_source": {"group": "kimi_compat", "atomic": False},
    "deploy_website": {"group": "kimi_compat", "atomic": False},
    # ── code intelligence ────────────────────────────────────
    "code_analyze": {"group": "code_intel", "atomic": True},
    "code_search": {"group": "code_intel", "atomic": True},
    "code_edit_diff": {"group": "code_intel", "atomic": False},
    "code_find_symbol": {"group": "code_intel", "atomic": True},
    "code_dependency_graph": {"group": "code_intel", "atomic": True},
    # ── LSP code navigation (one external server per language) ─
    "lsp_definition": {"group": "lsp", "atomic": False},
    "lsp_references": {"group": "lsp", "atomic": False},
    "lsp_hover": {"group": "lsp", "atomic": False},
    "lsp_document_symbols": {"group": "lsp", "atomic": False},
    # Public agent documentation skills (Google Gemini + Addy Osmani).
    "frontend-ui-engineering": {"group": "agent_docs", "atomic": False},
    "api-and-interface-design": {"group": "agent_docs", "atomic": False},
    "browser-testing-with-devtools": {"group": "agent_docs", "atomic": False},
    "frontend-design": {"group": "agent_docs", "atomic": False},
    "react-best-practices": {"group": "agent_docs", "atomic": False},
    "typescript-best-practices": {"group": "agent_docs", "atomic": False},
    "code-quality": {"group": "agent_docs", "atomic": False},
    # ── filesystem write ─────────────────────────────────────
    "write_text_file": {"group": "fs_write", "atomic": False},
    "append_text_file": {"group": "fs_write", "atomic": False},
    "edit_text_file": {"group": "fs_write", "atomic": False},
    "edit_file": {"group": "fs_write", "atomic": False},
    "multi_edit_file": {"group": "fs_write", "atomic": False},
    # ── local code verification ───────────────────────────────
    "run_tests": {"group": "code_quality", "atomic": False},
    "lint_check": {"group": "code_quality", "atomic": False},
    "format_code": {"group": "code_quality", "atomic": False},
    # ── git ──────────────────────────────────────────────────
    "git_status": {"group": "git", "atomic": False},
    "git_diff": {"group": "git", "atomic": False},
    "git_log": {"group": "git", "atomic": False},
    "git_add": {"group": "git", "atomic": False},
    "git_commit": {"group": "git", "atomic": False},
    "git_branch": {"group": "git", "atomic": False},
    # ── shell ────────────────────────────────────────────────
    "exec_shell": {"group": "shell", "atomic": False},
    "ipython": {"group": "shell", "atomic": False},
    "background_exec": {"group": "shell", "atomic": False},
    "read_background_output": {"group": "shell", "atomic": False},
    "read_shell_output": {"group": "shell", "atomic": False},
    "kill_background_exec": {"group": "shell", "atomic": False},
    "kill_shell": {"group": "shell", "atomic": False},
    # ── interactive shell / PTY sessions ──────────────────────────────────
    "open_shell_session": {"group": "interactive_shell", "atomic": False},
    "write_shell_input": {"group": "interactive_shell", "atomic": False},
    "close_shell_session": {"group": "interactive_shell", "atomic": False},
    # ── desktop automation (pyautogui) ───────────────────────
    "screen_capture": {"group": "computer", "atomic": False},
    "screen_info": {"group": "computer", "atomic": False},
    "mouse_click": {"group": "computer", "atomic": False},
    "mouse_move": {"group": "computer", "atomic": False},
    "keyboard_type": {"group": "computer", "atomic": False},
    "keyboard_press": {"group": "computer", "atomic": False},
    "computer_list_windows": {"group": "computer", "atomic": False},
    "computer_focus_window": {"group": "computer", "atomic": False},
    "computer_observe": {"group": "computer", "atomic": False},
    "computer_plan_next": {"group": "computer", "atomic": False},
    "computer_preview_action": {"group": "computer", "atomic": False},
    "computer_execute_token": {"group": "computer", "atomic": False},
    "computer_uia_status": {"group": "computer", "atomic": False},
    "computer_uia_tree": {"group": "computer", "atomic": False},
    "computer_uia_find": {"group": "computer", "atomic": False},
    # ── browser automation (playwright headless) ─────────────
    "browser_get": {"group": "browser", "atomic": False},
    "browser_extract": {"group": "browser", "atomic": False},
    "browser_navigate": {"group": "browser", "atomic": False},
    "browser_click": {"group": "browser", "atomic": False},
    "browser_type": {"group": "browser", "atomic": False},
    "browser_upload": {"group": "browser", "atomic": False},
    "browser_scroll": {"group": "browser", "atomic": False},
    "browser_wait": {"group": "browser", "atomic": False},
    "browser_screenshot": {"group": "browser", "atomic": False},
    "browser_find": {"group": "browser", "atomic": False},
    "browser_state": {"group": "browser", "atomic": False},
    "browser_verified_task": {"group": "browser", "atomic": False},
    "browser_research": {"group": "browser", "atomic": False},
    "browser_office_report": {"group": "computer", "atomic": False},
    "screenshot_web_full_page": {"group": "kimi_compat", "atomic": False},
    # ── live browser bridge (Electron desktop's webview) ─────
    "live_browser_click": {"group": "browser_act", "atomic": False},
    "live_browser_type": {"group": "browser_act", "atomic": False},
    "live_browser_wait": {"group": "browser_act", "atomic": False},
    "live_browser_scroll": {"group": "browser_act", "atomic": False},
    "live_browser_navigate": {"group": "browser_act", "atomic": False},
    "live_browser_extract": {"group": "browser_act", "atomic": False},
    "live_browser_screenshot": {"group": "browser_act", "atomic": False},
    "live_browser_execute_js": {"group": "browser_act", "atomic": False},
    "live_browser_current_url": {"group": "browser_act", "atomic": False},
    "live_browser_find": {"group": "browser_act", "atomic": False},
    "live_browser_state": {"group": "browser_act", "atomic": False},
    # Kimi-compatible media / data / website helper tools.
    "generate_image": {"group": "kimi_compat", "atomic": False},
    "generate_video": {"group": "kimi_compat", "atomic": False},
    "generate_speech": {"group": "kimi_compat", "atomic": False},
    "get_available_voices": {"group": "kimi_compat", "atomic": True},
    "generate_sound_effects": {"group": "kimi_compat", "atomic": False},
    "website_version_manager": {"group": "kimi_compat", "atomic": False},
    "find_asset_bbox": {"group": "kimi_compat", "atomic": False},
    "crop_and_replicate_assets_in_image": {"group": "kimi_compat", "atomic": False},
    # ── memory (per-agent state files) ───────────────────────
    "remember": {"group": "memory", "atomic": True},
    "recall": {"group": "memory", "atomic": True},
    "note_user": {"group": "memory", "atomic": True},
    "diary_write": {"group": "memory", "atomic": True},
    "update_soul": {"group": "memory", "atomic": True},
    "list_soul_history": {"group": "memory", "atomic": True},
    "revert_soul": {"group": "memory", "atomic": True},
    "recall_scores": {"group": "memory", "atomic": True},
    "analyze_soul_impact": {"group": "memory", "atomic": True},
    "auto_regression_check": {"group": "memory", "atomic": True},
    "deep_reflect": {"group": "memory", "atomic": False},
    "deep_evolve": {"group": "memory", "atomic": False},
    # ── learned-skill library (Kimi-style document templates) ──
    # ``learn_skill_from_text`` extracts a reusable template from a
    # high-quality sample doc; ``apply_skill`` reuses it for a new
    # request; ``list_learned_skills`` enumerates the agent's
    # library. All non-atomic (LLM-coupled).
    "learn_skill_from_text": {"group": "skill_library", "atomic": False},
    "list_learned_skills": {"group": "skill_library", "atomic": True},
    "apply_skill": {"group": "skill_library", "atomic": False},
    # ── knowledge graph (on-demand query) ───────────────────
    "kg_query": {"group": "memory", "atomic": True},
    # ── mode protocol (plan-mode exit) ───────────────────────
    "exit_plan_mode": {"group": "mode", "atomic": True},
    # ── interactive ask-user-question (pause-and-ask atomic) ───
    "ask_user_question": {"group": "ask_user", "atomic": True},
    # ── agent meta (self-management · UI surfacing) ──────────
    # ``todo_write`` is the task-plan surface · call it from any
    # multi-step agent turn to drive the UI's live checklist.
    "todo_read": {"group": "agent_meta", "atomic": True},
    "todo_write": {"group": "agent_meta", "atomic": True},
    "search_skills": {"group": "agent_meta", "atomic": True},
    "query_skill": {"group": "agent_meta", "atomic": True},
    "execute_skill": {"group": "agent_meta", "atomic": True},
    "search_capabilities": {"group": "agent_meta", "atomic": True},
    "query_capability": {"group": "agent_meta", "atomic": True},
    "use_capability": {"group": "agent_meta", "atomic": True},
    # ── delegation (Claude-style sub-agent / Task tool) ─────
    # ``call_agent`` spawns a focused ephemeral role (researcher /
    # debugger / reviewer / ...). Backed by the existing
    # ``runtime.execution.subagents.call_subagent`` bridge + the
    # ephemeral role runner already wired up in app.py.
    "call_agent": {"group": "delegation", "atomic": False},
    # ``call_agent_parallel`` spawns N sub-agents concurrently, all
    # sharing the same blackboard so they can pass partial findings
    # to each other. Counts as 1 against the per-turn delegation
    # budget regardless of N.
    "call_agent_parallel": {"group": "delegation", "atomic": False},
    "swarm": {"group": "delegation", "atomic": False},
    "inspect_candidate_patch": {"group": "delegation", "atomic": False},
    "apply_candidate_patch": {"group": "delegation", "atomic": False},
    "reconcile_candidate_patch": {"group": "delegation", "atomic": False},
    "define_subagent": {"group": "subagent_mgmt", "atomic": False},
    "manage_subagents": {"group": "subagent_mgmt", "atomic": False},
    "list_org_agents": {"group": "org_agent_mgmt", "atomic": False},
    "update_org_agent": {"group": "org_agent_mgmt", "atomic": False},
    "create_or_clone_org_agent": {"group": "org_agent_mgmt", "atomic": False},
    "toggle_org_agent": {"group": "org_agent_mgmt", "atomic": False},
    "list_delegation_routing_rules": {"group": "org_agent_mgmt", "atomic": False},
    "set_delegation_routing_rule": {"group": "org_agent_mgmt", "atomic": False},
    # ``workflow`` runs a model-authored orchestration script that fans out
    # subagents (agent/phase/log/parallel/pipeline) and returns a JSON value.
    "workflow": {"group": "workflow", "atomic": False},
    "run_code_query": {"group": "workflow", "atomic": False},
    # ── jobs (dsh background tasks) ─────────────────────────
    # ``call_agent_background`` starts one subagent in the background and
    # returns a job id; ``job_list`` / ``job_output`` / ``job_kill`` are the
    # generic controls over the process-local job registry. The parent is
    # notified in-session when a job settles.
    "call_agent_background": {"group": "jobs", "atomic": False},
    "job_list": {"group": "jobs", "atomic": True},
    "job_output": {"group": "jobs", "atomic": False},
    "job_kill": {"group": "jobs", "atomic": True},
    # ── blackboard (turn-scoped shared state for multi-agent) ─
    # Substrate for parallel sub-agents to exchange findings.
    # Atomic-safe (no I/O outside in-process dict).
    "bb_read": {"group": "blackboard", "atomic": True},
    "bb_write": {"group": "blackboard", "atomic": True},
    "bb_keys": {"group": "blackboard", "atomic": True},
    # Bound to the durable group service during application startup.
    "collaboration": {"group": "agent_meta", "atomic": True},
    # ── self-scheduling (mid-turn cron · same store as the UI) ──
    "schedule_task": {"group": "cron", "atomic": False},
    "list_scheduled_tasks": {"group": "cron", "atomic": False},
    "cancel_scheduled_task": {"group": "cron", "atomic": False},
}


def _add_file_backed_skill_catalog() -> None:
    """Discover bundled prompt packages in the all_skills directory.

    The literal catalog above owns system/automation skills. File-backed
    domain skills are discovered from ``all_skills/<name>/SKILL.md`` so
    imported skill packs do not require editing this Python file for every
    single prompt template.

    SKILL.md ``aliases:`` (optional list) mirror the same handler under
    additional trigger names — registered here in ``_CATALOG`` so
    ``ALL_SKILL_IDS`` includes both the canonical name and every alias.
    """
    root = Path(__file__).resolve().parent / "all_skills"
    try:
        skill_dirs = sorted(p for p in root.iterdir() if (p / "SKILL.md").is_file())
    except OSError:
        return
    for skill_dir in skill_dirs:
        canonical = skill_dir.name
        _CATALOG.setdefault(canonical, {"group": "market", "atomic": False})

        # Cheap aliases parse — just look for a top-level ``aliases:`` list.
        # Falls back to no aliases on any error; the loader proper does
        # the real frontmatter parse.
        try:
            text = (skill_dir / "SKILL.md").read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        for alias in _peek_aliases(text):
            _CATALOG.setdefault(alias, {"group": "market", "atomic": False})


def _peek_aliases(text: str) -> list[str]:
    """Best-effort extraction of ``aliases:`` from SKILL.md frontmatter.

    We can't import ``runtime.execution.suckers.market_skills`` here
    (circular at module import time), so we do a small inline parse:
    only catches the simple ``aliases: [a, b]`` and ``aliases: a, b``
    forms. Anything more exotic falls through and is picked up by the
    real loader at registration time — _CATALOG entries for those will
    appear after ``register_all`` runs, not at import.
    """
    if not text.startswith("---"):
        return []
    end = text.find("\n---", 3)
    if end < 0:
        return []
    fm = text[3:end]
    for line in fm.splitlines():
        s = line.strip()
        if not s.lower().startswith("aliases:"):
            continue
        rest = s.split(":", 1)[1].strip()
        if rest.startswith("[") and rest.endswith("]"):
            inner = rest[1:-1]
            return [a.strip().strip('"').strip("'") for a in inner.split(",") if a.strip()]
        if rest:
            return [a.strip().strip('"').strip("'") for a in rest.split(",") if a.strip()]
    return []


_add_file_backed_skill_catalog()

ALL_SKILL_IDS: frozenset[str] = frozenset(_CATALOG)


def skill_group(skill_id: str) -> str | None:
    """Return the group name for a skill, or None if unknown."""
    meta = _CATALOG.get(skill_id)
    return meta["group"] if meta else None


def skills_in_group(group: str) -> frozenset[str]:
    """All skill ids belonging to a group."""
    return frozenset(sid for sid, meta in _CATALOG.items() if meta["group"] == group)
