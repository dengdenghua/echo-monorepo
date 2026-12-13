"""Assistant Control API: Duties, Global Pause, Briefings, Privacy/Sentinel Center,
Teach-a-Task Quarantine, and Mailbox Inbound Triage.
"""

from __future__ import annotations

import contextlib
import json
from collections.abc import Callable
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

from runtime.execution.suckers.teach_recorder import TeachRecorderStore
from runtime.execution.suckers.teach_replay import replay_taught_skill
from runtime.execution.suckers.teach_task import TaughtSkillStore, compile_demonstration
from runtime.memory.users.user_preferences import (
    _load_user_preferences,
    preferences_path,
)
from runtime.memory.users.user_store import delete_fact, read_memory
from runtime.platform.assistant_actions import (
    approve_and_execute_briefing,
    run_duty_now,
    sync_duty_to_cron,
)
from runtime.platform.assistant_duties import AssistantDutyStore
from runtime.platform.assistant_patrol import PATROL_ID
from runtime.platform.assistant_pulse import (
    build_assistant_pulse,
    generate_pulse_snapshot,
)
from runtime.platform.assistant_push import (
    AssistantPushStore,
    dispatch_assistant_push,
    execute_remote_action_token,
)
from runtime.platform.credentials.vault_store import CredentialVaultStore
from runtime.platform.io import atomic_write_json, read_json_file
from runtime.platform.mailbox_triage import triage_into_briefings
from runtime.platform.process.paths import app_paths
from runtime.safety.approval.approval_gate import ApprovalPolicy, ApprovalRule
from runtime.safety.approval.approval_policy_store import load_policy, save_policy
from runtime.safety.auth.principal import resolve_principal
from runtime.safety.auth.scope import TenantScope, scope_from_principal
from runtime.sensing.gateway.assistant_companion_routes import register_companion_routes


class PauseBody(BaseModel):
    paused: bool


class JobDescriptionBody(BaseModel):
    job_description: str = Field(default="", max_length=2000)


class DutyUpsertBody(BaseModel):
    id: str | None = None
    title: str = Field(min_length=1, max_length=120)
    instruction: str = Field(min_length=1, max_length=2000)
    schedule: str = Field(default="0 9 * * *", max_length=64)
    approval_policy: Literal["auto_readonly", "draft_for_approval", "ask_before_action"] = (
        "draft_for_approval"
    )
    enabled: bool = True
    paused: bool = False


class DutyPatchBody(BaseModel):
    title: str | None = Field(default=None, max_length=120)
    instruction: str | None = Field(default=None, max_length=2000)
    schedule: str | None = Field(default=None, max_length=64)
    approval_policy: Literal["auto_readonly", "draft_for_approval", "ask_before_action"] | None = (
        None
    )
    enabled: bool | None = None
    paused: bool | None = None


class BriefingResolveBody(BaseModel):
    status: Literal["approved", "dismissed"]
    send_now: bool = True
    draft_override: dict[str, Any] | None = None


class TeachReplayBody(BaseModel):
    params: dict[str, Any] = Field(default_factory=dict)
    dry_run: bool = False


class RecorderImportRelayBody(BaseModel):
    activities: list[dict[str, Any]] | None = None
    active_tab: dict[str, Any] | None = None


class SentinelPresetBody(BaseModel):
    preset: Literal["strict_sentinel", "balanced", "manual_all"]


class TeachStepIn(BaseModel):
    action: Literal["navigate", "click", "type", "select", "extract", "wait"]
    url: str | None = None
    selector: str | None = None
    label: str | None = None
    value: str | None = None
    param_name: str | None = None
    secret_handle: str | None = None
    parameterize: bool = False
    ms: int | None = None


class TeachCompileBody(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=400)
    parameters: list[str] = Field(default_factory=list)
    steps: list[TeachStepIn] = Field(min_length=1)


class MailboxTriageBody(BaseModel):
    account_id: str = Field(default="", max_length=64)
    limit: int = Field(default=15, ge=1, le=50)
    messages: list[dict[str, Any]] | None = None


class PushTargetUpsertBody(BaseModel):
    id: str | None = None
    kind: Literal["ntfy", "bark", "webhook", "feishu", "dingtalk", "slack", "telegram"]
    label: str = Field(min_length=1, max_length=80)
    enabled: bool = True
    events: list[str] | None = None
    quiet_hours: dict[str, int] | None = None
    config: dict[str, Any] = Field(default_factory=dict)


class PushTestBody(BaseModel):
    target_id: str | None = None
    title: str = Field(default="Echo 助理测试通知", max_length=120)
    body: str = Field(default="多端主动推送通道连接正常。", max_length=500)
    dry_run: bool = False


class RecorderStartBody(BaseModel):
    title: str = Field(default="", max_length=120)
    start_url: str = Field(default="", max_length=400)


class RecorderStepBody(BaseModel):
    action: Literal["navigate", "click", "type", "select", "extract", "wait"]
    url: str | None = None
    selector: str | None = None
    label: str | None = None
    value: str | None = None
    param_name: str | None = None
    secret_handle: str | None = None
    parameterize: bool = False
    is_secret: bool = False
    ms: int | None = None
    auto_start: bool = False


class RecorderStepPatchBody(BaseModel):
    action: Literal["navigate", "click", "type", "select", "extract", "wait"] | None = None
    url: str | None = None
    selector: str | None = None
    label: str | None = None
    value: str | None = None
    param_name: str | None = None
    secret_handle: str | None = None
    parameterize: bool | None = None
    is_secret: bool | None = None
    ms: int | None = None


class RecorderStopBody(BaseModel):
    title: str = Field(default="", max_length=120)
    description: str = Field(default="", max_length=400)


_READONLY_SENTINEL_TOOLS: tuple[str, ...] = (
    "read_file",
    "read_file_range",
    "list_cwd",
    "glob_files",
    "grep_text",
    "lsp_definition",
    "lsp_references",
    "lsp_document_symbols",
    "git_status",
    "git_diff",
    "git_log",
    "web_search",
    "fetch_url",
)
_LOCAL_EDIT_TOOLS: tuple[str, ...] = (
    "edit_file",
    "multi_edit_file",
    "apply_patch",
    "write_text_file",
)


def _sentinel_preset_rules(preset: str) -> tuple[ApprovalRule, ...]:
    if preset == "manual_all":
        return ()
    rules = [
        ApprovalRule(effect="allow", tool=name, reason="sentinel_readonly")
        for name in _READONLY_SENTINEL_TOOLS
    ]
    if preset == "balanced":
        rules.extend(
            ApprovalRule(effect="allow", tool=name, reason="sentinel_local_edit")
            for name in _LOCAL_EDIT_TOOLS
        )
    return tuple(rules)


def _infer_sentinel_preset(policy: ApprovalPolicy) -> str:
    tools = {r.tool for r in policy.rules if r.effect == "allow"}
    if not policy.rules:
        return "manual_all"
    if set(_LOCAL_EDIT_TOOLS).issubset(tools):
        return "balanced"
    if set(_READONLY_SENTINEL_TOOLS).issubset(tools):
        return "strict_sentinel"
    return "custom"


def _validate_dict_file(data: Any) -> None:
    if not isinstance(data, dict):
        raise ValueError("expected json object")


def _delete_preference_key(actor: str | None, key: str) -> bool:
    target = preferences_path()
    raw = read_json_file(target, default_factory=dict, validate=_validate_dict_file)
    if not isinstance(raw, dict):
        return False
    removed = False
    for bucket in (actor or "", "default"):
        if bucket and isinstance(raw.get(bucket), dict) and key in raw[bucket]:
            del raw[bucket][key]
            removed = True
    if removed:
        atomic_write_json(target, raw)
    return removed


def _make_scope_resolver(
    *,
    identity_store: Any,
    require_auth: bool,
    jwt_secret: str | None,
    jwt_issuer: str | None,
    jwt_audience: str | None,
) -> Callable[[Request, Response], TenantScope | None]:
    def _scope(request: Request, response: Response) -> TenantScope | None:
        response.headers["Cache-Control"] = "no-store"
        principal = resolve_principal(
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )
        return scope_from_principal(principal)

    return _scope


def _register_duty_routes(
    router: APIRouter,
    _scope: Callable[[Request, Response], TenantScope | None],
) -> None:
    def sync_schedule(duty: dict[str, Any] | None, duty_id: str, scope: TenantScope | None) -> None:
        try:
            sync_duty_to_cron(duty, duty_id=duty_id, scope=scope, remove=duty is None)
        except Exception as exc:
            if duty_id.strip().lower() == PATROL_ID:
                raise HTTPException(503, "local patrol schedule unavailable") from exc

    @router.get("/pulse")
    def get_assistant_pulse(request: Request, response: Response) -> dict[str, Any]:
        scope = _scope(request, response)
        return build_assistant_pulse(scope=scope)

    @router.post("/pulse/generate")
    def generate_assistant_pulse(request: Request, response: Response) -> dict[str, Any]:
        scope = _scope(request, response)
        return generate_pulse_snapshot(scope=scope)

    @router.get("/duties")
    def get_duties(request: Request, response: Response) -> dict[str, Any]:
        scope = _scope(request, response)
        return {**AssistantDutyStore(scope=scope).get_state(), "supports_local_patrol": True}

    @router.post("/pause")
    def set_pause(body: PauseBody, request: Request, response: Response) -> dict[str, Any]:
        scope = _scope(request, response)
        next_state = AssistantDutyStore(scope=scope).set_global_paused(body.paused)
        with contextlib.suppress(Exception):
            dispatch_assistant_push(
                "pause_change",
                "Echo 助理状态变更",
                "助理后台自动化已全局暂停" if body.paused else "助理后台自动化已恢复运行",
                scope=scope,
            )
        return next_state

    @router.put("/job-description")
    def put_job_description(
        body: JobDescriptionBody, request: Request, response: Response
    ) -> dict[str, Any]:
        scope = _scope(request, response)
        return AssistantDutyStore(scope=scope).update_job_description(body.job_description)

    @router.post("/duties")
    def upsert_duty(body: DutyUpsertBody, request: Request, response: Response) -> dict[str, Any]:
        scope = _scope(request, response)
        store = AssistantDutyStore(scope=scope)
        try:
            with store.schedule_edit():
                duty = store.upsert_duty(
                    duty_id=body.id,
                    title=body.title,
                    instruction=body.instruction,
                    schedule=body.schedule,
                    approval_policy=body.approval_policy,
                    enabled=body.enabled,
                    paused=body.paused,
                )
                sync_schedule(duty, duty["id"], scope)
            return {"duty": duty}
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from None

    @router.patch("/duties/{duty_id}")
    def patch_duty(
        duty_id: str, body: DutyPatchBody, request: Request, response: Response
    ) -> dict[str, Any]:
        scope = _scope(request, response)
        store = AssistantDutyStore(scope=scope)
        try:
            with store.schedule_edit():
                updated = store.patch_duty(duty_id, **body.model_dump(exclude_unset=True))
                if updated is None:
                    raise HTTPException(404, f"duty not found: {duty_id}")
                sync_schedule(updated, duty_id, scope)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from None
        return {"duty": updated}

    @router.post("/duties/{duty_id}/run-now")
    def trigger_duty_now(duty_id: str, request: Request, response: Response) -> dict[str, Any]:
        scope = _scope(request, response)
        try:
            return run_duty_now(
                duty_id,
                duty_store=AssistantDutyStore(scope=scope),
                scope=scope,
                public_base_url=str(request.base_url).rstrip("/"),
            )
        except KeyError:
            raise HTTPException(404, f"duty not found: {duty_id}") from None
        except ValueError as exc:
            raise HTTPException(409, str(exc)) from None

    @router.delete("/duties/{duty_id}")
    def delete_duty(duty_id: str, request: Request, response: Response) -> dict[str, Any]:
        scope = _scope(request, response)
        store = AssistantDutyStore(scope=scope)
        with store.schedule_edit():
            if not store.delete_duty(duty_id):
                raise HTTPException(404, f"duty not found: {duty_id}")
            sync_schedule(None, duty_id, scope)
        return {"ok": True, "id": duty_id}

    @router.post("/briefings/{item_id}/resolve")
    def resolve_briefing(
        item_id: str, body: BriefingResolveBody, request: Request, response: Response
    ) -> dict[str, Any]:
        scope = _scope(request, response)
        try:
            return approve_and_execute_briefing(
                item_id,
                body.status,
                duty_store=AssistantDutyStore(scope=scope),
                scope=scope,
                send_now=body.send_now,
                draft_override=body.draft_override,
            )
        except KeyError:
            raise HTTPException(404, f"briefing item not found: {item_id}") from None


def _register_privacy_routes(
    router: APIRouter,
    _scope: Callable[[Request, Response], TenantScope | None],
) -> None:
    @router.get("/privacy")
    def get_privacy(request: Request, response: Response) -> dict[str, Any]:
        scope = _scope(request, response)
        actor = scope.actor_id if scope is not None else None
        memory_doc = read_memory(scope)
        facts = [
            {
                "id": str(f.get("id") or ""),
                "title": str(f.get("title") or ""),
                "content": str(f.get("content") or ""),
                "category": str(f.get("category") or "profile"),
                "created_at": str(f.get("createdAt") or ""),
            }
            for f in (memory_doc.get("facts") or [])
            if isinstance(f, dict) and f.get("id")
        ]
        prefs = _load_user_preferences(actor)
        policy = load_policy(app_paths().permissions_path)
        vault_entries = CredentialVaultStore().list_entries()
        return {
            "schema": "echo.assistant_privacy.v1",
            "facts": facts,
            "preferences": [{"key": k, "value": v} for k, v in sorted(prefs.items())],
            "vault": {
                "entry_count": len(vault_entries),
                "entries": [
                    {
                        "id": e["id"],
                        "handle": e["handle"],
                        "label": e["label"],
                        "domain": e["domain"],
                    }
                    for e in vault_entries[:20]
                ],
            },
            "sentinel": {
                "preset": _infer_sentinel_preset(policy),
                "rules": [
                    {
                        "effect": r.effect,
                        "tool": r.tool,
                        "args_contains": r.args_contains,
                        "reason": r.reason,
                    }
                    for r in policy.rules
                ],
            },
        }

    @router.delete("/privacy/memories/{fact_id}")
    def delete_memory_fact(fact_id: str, request: Request, response: Response) -> dict[str, Any]:
        scope = _scope(request, response)
        actor = scope.actor_id if scope is not None else "local-user"
        _, status = delete_fact(fact_id, actor=actor, scope=scope)
        if status != "ok":
            raise HTTPException(404, f"memory fact not found: {fact_id}")
        return {"ok": True, "id": fact_id}

    @router.delete("/privacy/preferences/{pref_key}")
    def delete_preference(pref_key: str, request: Request, response: Response) -> dict[str, Any]:
        scope = _scope(request, response)
        actor = scope.actor_id if scope is not None else None
        if not _delete_preference_key(actor, pref_key):
            raise HTTPException(404, f"preference not found: {pref_key}")
        return {"ok": True, "key": pref_key}

    @router.post("/privacy/sentinel-preset")
    def apply_sentinel_preset(
        body: SentinelPresetBody, request: Request, response: Response
    ) -> dict[str, Any]:
        _scope(request, response)
        rules = _sentinel_preset_rules(body.preset)
        policy = ApprovalPolicy(rules=rules)
        save_policy(app_paths().permissions_path, policy)
        return {
            "preset": body.preset,
            "rule_count": len(rules),
            "rules": [{"effect": r.effect, "tool": r.tool, "reason": r.reason} for r in rules],
        }


def _register_teach_routes(
    router: APIRouter,
    _scope: Callable[[Request, Response], TenantScope | None],
) -> None:
    @router.get("/teach/skills")
    def list_taught_skills(request: Request, response: Response) -> dict[str, Any]:
        scope = _scope(request, response)
        return {"skills": TaughtSkillStore(scope=scope).list_skills()}

    @router.post("/teach/compile")
    def compile_taught_skill(
        body: TeachCompileBody, request: Request, response: Response
    ) -> dict[str, Any]:
        scope = _scope(request, response)
        try:
            compiled = compile_demonstration(
                title=body.title,
                description=body.description,
                parameters=body.parameters,
                steps=[s.model_dump() for s in body.steps],
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from None
        saved = TaughtSkillStore(scope=scope).save_compiled(compiled)
        return {"skill": saved}

    @router.post("/teach/skills/{skill_id}/approve")
    def approve_taught_skill(skill_id: str, request: Request, response: Response) -> dict[str, Any]:
        scope = _scope(request, response)
        approved = TaughtSkillStore(scope=scope).approve_skill(skill_id)
        if approved is None:
            raise HTTPException(404, f"taught skill not found: {skill_id}")
        return {"skill": approved}

    @router.post("/teach/skills/{skill_id}/replay")
    def replay_skill(
        skill_id: str, body: TeachReplayBody, request: Request, response: Response
    ) -> dict[str, Any]:
        scope = _scope(request, response)
        skills = TaughtSkillStore(scope=scope).list_skills()
        skill = next((s for s in skills if s.get("id") == skill_id.strip().lower()), None)
        if skill is None:
            raise HTTPException(404, f"taught skill not found: {skill_id}")
        try:
            return replay_taught_skill(skill, params=body.params, dry_run=body.dry_run)
        except PermissionError as exc:
            raise HTTPException(403, str(exc)) from None
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from None

    @router.delete("/teach/skills/{skill_id}")
    def delete_taught_skill(skill_id: str, request: Request, response: Response) -> dict[str, Any]:
        scope = _scope(request, response)
        if not TaughtSkillStore(scope=scope).delete_skill(skill_id):
            raise HTTPException(404, f"taught skill not found: {skill_id}")
        return {"ok": True, "id": skill_id}


def _register_push_routes(
    router: APIRouter,
    _scope: Callable[[Request, Response], TenantScope | None],
    *,
    identity_store: Any,
    require_auth: bool,
    jwt_secret: str | None,
    jwt_issuer: str | None,
    jwt_audience: str | None,
) -> None:
    @router.post("/mailbox/triage")
    def run_mailbox_triage(
        body: MailboxTriageBody, request: Request, response: Response
    ) -> dict[str, Any]:
        scope = _scope(request, response)
        duty_store = AssistantDutyStore(scope=scope)
        job_desc = duty_store.get_state().get("job_description", "")
        msgs = body.messages
        if msgs is None:
            from runtime.platform.mailbox import MailboxService

            tenant_id = scope.tenant_id if scope is not None else "local"
            actor_id = scope.actor_id if scope is not None else "local"
            svc = MailboxService(json.dumps([tenant_id, actor_id]))
            account_id = body.account_id
            if not account_id:
                accounts = svc.accounts()
                if not accounts:
                    return {"created": [], "triaged_count": 0}
                account_id = str(accounts[0].get("id") or "")
            inbox = svc.messages(account_id, "inbox", body.limit)
            raw_msgs = inbox.get("messages", []) if isinstance(inbox, dict) else inbox
            msgs = [
                m
                for m in (raw_msgs if isinstance(raw_msgs, list) else [])
                if isinstance(m, dict) and not m.get("read")
            ]
        created = triage_into_briefings(
            msgs or [],
            duty_store=duty_store,
            job_description=str(job_desc or ""),
            notify=True,
            public_base_url=str(request.base_url).rstrip("/"),
        )
        return {"created": created, "triaged_count": len(created)}

    @router.get("/push/targets")
    def list_push_targets(request: Request, response: Response) -> dict[str, Any]:
        scope = _scope(request, response)
        store = AssistantPushStore(scope=scope)
        return {
            "targets": store.list_targets(redact=True),
            "deliveries": store.list_deliveries(),
        }

    @router.post("/push/targets")
    def upsert_push_target(
        body: PushTargetUpsertBody, request: Request, response: Response
    ) -> dict[str, Any]:
        scope = _scope(request, response)
        try:
            target = AssistantPushStore(scope=scope).upsert_target(
                kind=body.kind,
                label=body.label,
                config=body.config,
                events=body.events,
                quiet_hours=body.quiet_hours,
                enabled=body.enabled,
                target_id=body.id,
            )
            return {"target": target}
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from None

    @router.delete("/push/targets/{target_id}")
    def delete_push_target(target_id: str, request: Request, response: Response) -> dict[str, Any]:
        scope = _scope(request, response)
        if not AssistantPushStore(scope=scope).delete_target(target_id):
            raise HTTPException(404, f"push target not found: {target_id}")
        return {"ok": True, "id": target_id}

    @router.post("/push/test")
    def test_push_target(
        body: PushTestBody, request: Request, response: Response
    ) -> dict[str, Any]:
        scope = _scope(request, response)
        return dispatch_assistant_push(
            "test",
            body.title,
            body.body,
            scope=scope,
            public_base_url=str(request.base_url).rstrip("/"),
            target_id=body.target_id,
            dry_run=body.dry_run,
        )

    @router.post("/remote-action/{token}")
    def handle_remote_action(token: str, request: Request, response: Response) -> dict[str, Any]:
        response.headers["Cache-Control"] = "no-store"
        scope: TenantScope | None = None
        with contextlib.suppress(Exception):
            principal = resolve_principal(
                request,
                identity_store,
                require_auth,
                jwt_secret=jwt_secret,
                jwt_issuer=jwt_issuer,
                jwt_audience=jwt_audience,
            )
            scope = scope_from_principal(principal)
        try:
            return execute_remote_action_token(token, scope=scope)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from None


def _register_recorder_routes(
    router: APIRouter,
    _scope: Callable[[Request, Response], TenantScope | None],
) -> None:
    @router.get("/teach/recorder")
    def get_recorder_session(request: Request, response: Response) -> dict[str, Any]:
        scope = _scope(request, response)
        return TeachRecorderStore(scope=scope).get_session()

    @router.post("/teach/recorder/start")
    def start_recorder_session(
        body: RecorderStartBody, request: Request, response: Response
    ) -> dict[str, Any]:
        scope = _scope(request, response)
        return TeachRecorderStore(scope=scope).start_session(
            title=body.title,
            start_url=body.start_url,
        )

    @router.post("/teach/recorder/step")
    def append_recorder_step(
        body: RecorderStepBody, request: Request, response: Response
    ) -> dict[str, Any]:
        scope = _scope(request, response)
        payload = body.model_dump()
        auto_start = bool(payload.pop("auto_start", False))
        try:
            return TeachRecorderStore(scope=scope).append_step(payload, auto_start=auto_start)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from None

    @router.patch("/teach/recorder/step/{index}")
    def update_recorder_step(
        index: int, body: RecorderStepPatchBody, request: Request, response: Response
    ) -> dict[str, Any]:
        scope = _scope(request, response)
        try:
            return TeachRecorderStore(scope=scope).update_step(
                index,
                body.model_dump(exclude_unset=True),
            )
        except IndexError:
            raise HTTPException(404, f"recorder step not found: {index}") from None
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from None

    @router.delete("/teach/recorder/step/{index}")
    def remove_recorder_step(index: int, request: Request, response: Response) -> dict[str, Any]:
        scope = _scope(request, response)
        try:
            return TeachRecorderStore(scope=scope).remove_step(index)
        except IndexError:
            raise HTTPException(404, f"recorder step not found: {index}") from None

    @router.post("/teach/recorder/stop")
    def stop_recorder_session(
        body: RecorderStopBody, request: Request, response: Response
    ) -> dict[str, Any]:
        scope = _scope(request, response)
        try:
            return TeachRecorderStore(scope=scope).stop_and_compile(
                title=body.title,
                description=body.description,
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from None

    @router.post("/teach/recorder/import-relay")
    def import_relay_recording(
        body: RecorderImportRelayBody, request: Request, response: Response
    ) -> dict[str, Any]:
        scope = _scope(request, response)
        activities = body.activities
        active_tab = body.active_tab
        if activities is None:
            relay_state = getattr(request.app.state, "browser_relay_state", None)
            if isinstance(relay_state, dict):
                activities = list(relay_state.get("recent_human_activity") or [])
                if active_tab is None and isinstance(relay_state.get("active_tab"), dict):
                    active_tab = dict(relay_state.get("active_tab") or {})
        return TeachRecorderStore(scope=scope).import_relay_activity(
            activities or [],
            active_tab=active_tab,
        )


def create_assistant_control_router(
    *,
    identity_store: Any = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> APIRouter:
    router = APIRouter(prefix="/api/assistant", tags=["assistant"])
    scope_fn = _make_scope_resolver(
        identity_store=identity_store,
        require_auth=require_auth,
        jwt_secret=jwt_secret,
        jwt_issuer=jwt_issuer,
        jwt_audience=jwt_audience,
    )
    _register_duty_routes(router, scope_fn)
    _register_privacy_routes(router, scope_fn)
    _register_teach_routes(router, scope_fn)
    _register_push_routes(
        router,
        scope_fn,
        identity_store=identity_store,
        require_auth=require_auth,
        jwt_secret=jwt_secret,
        jwt_issuer=jwt_issuer,
        jwt_audience=jwt_audience,
    )
    _register_recorder_routes(router, scope_fn)
    register_companion_routes(router, scope_fn)
    return router


__all__ = ["create_assistant_control_router"]
