"""Agent social space endpoints: personal homepage, Moments, and growth journal."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

try:
    from fastapi import HTTPException, Request

    FASTAPI_AVAILABLE = True
except ImportError:  # pragma: no cover
    FASTAPI_AVAILABLE = False
    HTTPException = None  # type: ignore[assignment, misc]
    Request = None  # type: ignore[assignment, misc]

from pydantic import BaseModel, Field

from runtime.execution.agents import social_store

from ._agents_endpoints_shared import _AuthActions
from ._agents_helpers import _avatar_url_for, _require_safe_agent_id

if TYPE_CHECKING:
    from ._agents_endpoints import _AgentsCtx


class UpdateSocialProfileBody(BaseModel):
    status_text: str | None = None
    mood: str | None = None
    signature: str | None = None
    pinned_tags: list[str] | None = None


class CreateMomentBody(BaseModel):
    content: str
    mood: str = "focused"
    kind: str = "moment"
    tags: list[str] = Field(default_factory=list)
    pinned: bool = False
    author_role: str = "agent"


class AddCommentBody(BaseModel):
    content: str
    as_agent_id: str | None = None


class CreateJournalBody(BaseModel):
    title: str
    content: str
    category: str = "reflection"
    tags: list[str] = Field(default_factory=list)
    share_to_moments: bool = False


def _equipped_skills_count(agent_id: str, registry: Any) -> int:
    from runtime.execution.agents.loader import _parse_jsonc, default_agents_root

    try:
        reg_path = default_agents_root() / agent_id / "agent-core" / "tool-registry.jsonc"
        if reg_path.is_file():
            parsed = _parse_jsonc(reg_path.read_text(encoding="utf-8"))
            if isinstance(parsed, dict) and isinstance(parsed.get("private_skills"), list):
                return len([x for x in parsed["private_skills"] if str(x).strip()])
    except (
        OSError,
        ValueError,
        TypeError,
    ):  # expected: fall back to registry if tool-registry.jsonc is unreadable
        pass
    if registry is not None and hasattr(registry, "has") and registry.has(agent_id):
        try:
            return len(registry.get(agent_id).allowed_skill_union())
        except (
            AttributeError,
            TypeError,
            ValueError,
        ):  # expected: return 0 if agent skill union is unavailable
            pass
    return 0


def _peers_snapshot(registry: Any) -> list[dict[str, Any]]:
    if registry is None or not hasattr(registry, "all_agents"):
        return []
    out: list[dict[str, Any]] = []
    for agent in registry.all_agents():
        out.append(
            {
                "name": agent.agent_id,
                "display_name": agent.display_name or agent.agent_id,
                "avatar_url": _avatar_url_for(agent.agent_id),
            }
        )
    return out


def _register_agents_social(router: Any, ctx: _AgentsCtx, auth: _AuthActions) -> None:
    registry = ctx.registry
    _auth = auth.auth

    @router.get("/api/agents/{agent_id}/social")
    def get_agent_social(request: Request, agent_id: str) -> dict[str, Any]:
        actor = _auth(request)
        safe_id = _require_safe_agent_id(agent_id)
        try:
            return social_store.get_agent_social_space(
                safe_id,
                actor_id=actor or "local-user",
                peers_snapshot=_peers_snapshot(registry),
                equipped_skills_count=_equipped_skills_count(safe_id, registry),
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc

    @router.put("/api/agents/{agent_id}/social/profile")
    def update_agent_social_profile(
        request: Request,
        agent_id: str,
        body: UpdateSocialProfileBody,
    ) -> dict[str, Any]:
        actor = _auth(request)
        safe_id = _require_safe_agent_id(agent_id)
        try:
            return social_store.update_social_profile(
                safe_id,
                actor_id=actor or "local-user",
                status_text=body.status_text,
                mood=body.mood,
                signature=body.signature,
                pinned_tags=body.pinned_tags,
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc

    @router.post("/api/agents/{agent_id}/social/follow")
    def toggle_agent_follow(request: Request, agent_id: str) -> dict[str, Any]:
        actor = _auth(request)
        safe_id = _require_safe_agent_id(agent_id)
        return social_store.toggle_follow(safe_id, actor_id=actor or "local-user")

    @router.post("/api/agents/{agent_id}/social/moments", status_code=201)
    def create_agent_moment(
        request: Request,
        agent_id: str,
        body: CreateMomentBody,
    ) -> dict[str, Any]:
        actor = _auth(request)
        safe_id = _require_safe_agent_id(agent_id)
        try:
            return social_store.create_moment(
                safe_id,
                actor_id=actor or "local-user",
                content=body.content,
                mood=body.mood,
                kind=body.kind,
                tags=body.tags,
                pinned=body.pinned,
                author_role=body.author_role,
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc

    @router.post("/api/agents/{agent_id}/social/moments/auto-draft")
    def auto_draft_agent_moment(request: Request, agent_id: str) -> dict[str, Any]:
        _auth(request)  # AUTH-OK: actor-agnostic — read-only persona draft helper
        safe_id = _require_safe_agent_id(agent_id)
        return social_store.auto_draft_moment(safe_id)

    @router.post("/api/agents/{agent_id}/social/moments/{moment_id}/like")
    def toggle_moment_like(
        request: Request,
        agent_id: str,
        moment_id: str,
    ) -> dict[str, Any]:
        actor = _auth(request)
        safe_id = _require_safe_agent_id(agent_id)
        try:
            return social_store.toggle_moment_like(
                safe_id,
                moment_id,
                actor_id=actor or "local-user",
            )
        except KeyError as exc:
            raise HTTPException(404, str(exc)) from exc

    @router.post("/api/agents/{agent_id}/social/moments/{moment_id}/comments", status_code=201)
    def add_moment_comment(
        request: Request,
        agent_id: str,
        moment_id: str,
        body: AddCommentBody,
    ) -> dict[str, Any]:
        actor = _auth(request)
        safe_id = _require_safe_agent_id(agent_id)
        safe_peer = _require_safe_agent_id(body.as_agent_id) if body.as_agent_id else None
        try:
            return social_store.add_moment_comment(
                safe_id,
                moment_id,
                actor_id=actor or "local-user",
                content=body.content,
                as_agent_id=safe_peer,
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        except KeyError as exc:
            raise HTTPException(404, str(exc)) from exc

    @router.delete("/api/agents/{agent_id}/social/moments/{moment_id}")
    def delete_agent_moment(request: Request, agent_id: str, moment_id: str) -> dict[str, Any]:
        _auth(request)  # AUTH-OK: actor-agnostic — local operator deletes moment entry
        safe_id = _require_safe_agent_id(agent_id)
        removed = social_store.delete_moment(safe_id, moment_id)
        if not removed:
            raise HTTPException(404, f"moment not found: {moment_id}")
        return {"deleted": True, "id": moment_id}

    @router.post("/api/agents/{agent_id}/social/journal", status_code=201)
    def create_agent_journal_entry(
        request: Request,
        agent_id: str,
        body: CreateJournalBody,
    ) -> dict[str, Any]:
        actor = _auth(request)
        safe_id = _require_safe_agent_id(agent_id)
        try:
            return social_store.create_journal_entry(
                safe_id,
                actor_id=actor or "local-user",
                title=body.title,
                content=body.content,
                category=body.category,
                tags=body.tags,
                share_to_moments=body.share_to_moments,
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc

    @router.delete("/api/agents/{agent_id}/social/journal/{entry_id}")
    def delete_agent_journal_entry(
        request: Request, agent_id: str, entry_id: str
    ) -> dict[str, Any]:
        _auth(request)  # AUTH-OK: actor-agnostic — local operator deletes journal entry
        safe_id = _require_safe_agent_id(agent_id)
        removed = social_store.delete_journal_entry(safe_id, entry_id)
        if not removed:
            raise HTTPException(404, f"journal entry not found: {entry_id}")
        return {"deleted": True, "id": entry_id}
