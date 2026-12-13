"""Extended Organization routes: PATCH updates, blueprints, invites, dept sync, and audit."""

from __future__ import annotations

import csv
import io
import json
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import Response

from runtime.sensing.gateway._org_drive_routes import register_org_drive_routes
from runtime.sensing.gateway._org_ssh_routes import register_org_ssh_routes
from runtime.workspace.org_audit import (
    export_org_audit_bundle,
    list_org_audit_events,
    verify_org_audit_chain,
)
from runtime.workspace.org_blueprints import apply_org_blueprint, list_org_blueprints


def _register_org_updates(router: APIRouter, store: Any, access: Any, audit_fn: Any) -> None:
    @router.patch("/api/orgs/{org_id}")
    def update_org(org_id: str, body: dict[str, Any] | None, request: Request) -> dict[str, Any]:
        actor = access.auth(request, force=True)
        existing = store.get_organization(org_id)
        if existing is None:
            raise HTTPException(404, "organization not found")
        access.require_org_admin(org_id, actor)
        payload = body or {}
        try:
            updated = store.update_organization(org_id, name=str(payload.get("name") or ""))
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        if updated is None:
            raise HTTPException(404, "organization not found")
        audit_fn(
            "org_update",
            actor,
            org_id,
            org_id,
            detail={"before": existing.name, "after": updated.name},
        )
        return updated.to_dict()

    @router.patch("/api/orgs/{org_id}/departments/{dept_id}")
    def update_department(
        org_id: str,
        dept_id: str,
        body: dict[str, Any] | None,
        request: Request,
    ) -> dict[str, Any]:
        actor = access.auth(request, force=True)
        if store.get_organization(org_id) is None:
            raise HTTPException(404, "organization not found")
        access.require_org_admin(org_id, actor)
        payload = body or {}
        kwargs: dict[str, Any] = {}
        if "name" in payload:
            kwargs["name"] = str(payload.get("name") or "")
        if "parent_id" in payload:
            raw_parent = payload.get("parent_id")
            kwargs["parent_id"] = str(raw_parent) if raw_parent else None
        try:
            updated = store.update_department(dept_id, org_id=org_id, **kwargs)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        if updated is None:
            raise HTTPException(404, "department not found")
        audit_fn(
            "org_department_update",
            actor,
            org_id,
            dept_id,
            detail={"name": updated.name, "parent_id": updated.parent_id},
        )
        return updated.to_dict()

    @router.patch("/api/channels/{channel_id}")
    def update_channel(
        channel_id: str, body: dict[str, Any] | None, request: Request
    ) -> dict[str, Any]:
        actor = access.auth(request, force=True)
        channel = store.get_channel(channel_id)
        if channel is None:
            raise HTTPException(404, "channel not found")
        access.require_channel_admin(channel, actor)
        payload = body or {}
        kwargs: dict[str, Any] = {}
        if "name" in payload:
            kwargs["name"] = str(payload.get("name") or "")
        if "department_id" in payload:
            raw_dept = payload.get("department_id")
            kwargs["department_id"] = str(raw_dept) if raw_dept else None
        try:
            updated = store.update_channel(channel_id, **kwargs)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        if updated is None:
            raise HTTPException(404, "channel not found")
        audit_fn(
            "org_channel_update",
            actor,
            updated.org_id,
            channel_id,
            channel_id=channel_id,
            detail={"name": updated.name, "department_id": updated.department_id},
        )
        return updated.to_dict()

    @router.post("/api/channels/{channel_id}/sync-department")
    def sync_department_to_channel(
        channel_id: str, body: dict[str, Any] | None, request: Request
    ) -> dict[str, Any]:
        actor = access.auth(request, force=True)
        channel = store.get_channel(channel_id)
        if channel is None:
            raise HTTPException(404, "channel not found")
        access.require_channel_admin(channel, actor)
        payload = body or {}
        dept_id = str(payload.get("department_id") or "").strip()
        if not dept_id:
            raise HTTPException(400, "department_id is required")
        role = str(payload.get("role") or "member")
        if role == "owner":
            raise HTTPException(403, "bulk sync does not grant owner role")

        org_members = store.list_org_members(channel.org_id)
        dept_members = [m for m in org_members if m.department_id == dept_id]
        added_ids: list[str] = []
        for member in dept_members:
            existing_role = store.get_channel_member_role(channel_id, member.member_id)
            if existing_role == "owner":
                continue
            try:
                store.add_channel_member(channel_id, member.member_id, role=role)
                added_ids.append(member.member_id)
            except ValueError as exc:
                raise HTTPException(400, str(exc)) from exc
        if added_ids:
            audit_fn(
                "channel_member_add",
                actor,
                channel.org_id,
                dept_id,
                channel_id=channel_id,
                detail={"bulk_department": dept_id, "member_ids": added_ids, "role": role},
            )
        return {"added": len(added_ids), "member_ids": added_ids}


def _register_org_audit(
    router: APIRouter,
    store: Any,
    access: Any,
    audit_chain_path: str | None,
    audit_chain_secret: str | None,
) -> None:
    @router.get("/api/orgs/{org_id}/audit")
    def get_org_audit(
        org_id: str,
        request: Request,
        limit: int = Query(default=50, ge=1, le=200),
        event_type: str = Query(default=""),
        actor: str = Query(default=""),
    ) -> dict[str, Any]:
        access.require_org_reader(request, org_id)
        events = list_org_audit_events(
            org_id=org_id,
            limit=limit,
            event_type=event_type.strip(),
            actor=actor.strip(),
            audit_chain_path=audit_chain_path,
            audit_chain_secret=audit_chain_secret,
        )
        integrity = verify_org_audit_chain(
            audit_chain_path=audit_chain_path,
            audit_chain_secret=audit_chain_secret,
        )
        return {"events": events, "integrity": integrity}

    @router.get("/api/orgs/{org_id}/audit/export")
    def export_org_audit(
        org_id: str,
        request: Request,
        format: str = Query(default="json"),
    ) -> Response:
        fmt = (format or "json").strip().lower()
        if fmt not in ("json", "csv"):
            raise HTTPException(400, f"unsupported export format: {format!r}")
        if store.get_organization(org_id) is None:
            raise HTTPException(404, "organization not found")
        principal = access.principal(request)
        if principal is not None:
            access.require_org_admin(org_id, principal.actor_id)

        org_events = list_org_audit_events(
            org_id=org_id,
            limit=5000,
            audit_chain_path=audit_chain_path,
            audit_chain_secret=audit_chain_secret,
        )
        if fmt == "json":
            bundle = export_org_audit_bundle(
                audit_chain_path=audit_chain_path,
                audit_chain_secret=audit_chain_secret,
            )
            bundle["org_id"] = org_id
            bundle["org_events"] = org_events
            return Response(
                content=json.dumps(bundle, ensure_ascii=False, indent=2),
                media_type="application/json; charset=utf-8",
                headers={"Content-Disposition": f'attachment; filename="org-audit-{org_id}.json"'},
            )

        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(
            [
                "id",
                "applied_at",
                "event_type",
                "actor",
                "org_id",
                "channel_id",
                "target",
                "detail_json",
            ]
        )
        for ev in org_events:
            writer.writerow(
                [
                    ev.get("id") or ev.get("event_id") or "",
                    ev.get("applied_at") or ev.get("timestamp") or "",
                    ev.get("event_type") or "",
                    ev.get("actor") or "",
                    ev.get("org_id") or "",
                    ev.get("channel_id") or "",
                    ev.get("target") or "",
                    json.dumps(ev.get("detail") or {}, ensure_ascii=False),
                ]
            )
        csv_text = "\ufeff" + buf.getvalue()
        return Response(
            content=csv_text.encode("utf-8"),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="org-audit-{org_id}.csv"'},
        )


def register_org_extra_routes(
    router: APIRouter,
    *,
    store: Any,
    access: Any,
    audit_fn: Any,
    audit_chain_path: str | None = None,
    audit_chain_secret: str | None = None,
) -> None:
    """Register blueprint, invite, PATCH update, dept sync, and audit routes.

    Must be called BEFORE ``/api/orgs/{org_id}`` so static routes like
    ``/api/orgs/blueprints`` are not shadowed by ``{org_id}``.
    """

    @router.get("/api/orgs/blueprints")
    def get_org_blueprints() -> dict[str, Any]:
        return {"blueprints": list_org_blueprints()}

    @router.post("/api/orgs/invites/{token}/join")
    def join_via_org_invite(token: str, request: Request) -> dict[str, Any]:
        principal = access.principal(request)
        actor = principal.actor_id if principal is not None else None
        if not actor:
            raise HTTPException(401, "authenticated user required to join via invite")
        display = str(getattr(principal, "display_name", "") or actor)
        try:
            org, member = store.redeem_org_invite(
                token,
                member_id=actor,
                display_name=display,
            )
        except ValueError as exc:
            msg = str(exc)
            code = 404 if "not found" in msg else 400
            raise HTTPException(code, msg) from exc
        audit_fn(
            "org_invite_redeem",
            actor,
            org.id,
            actor,
            detail={"role": member.role, "department_id": member.department_id},
        )
        return {"organization": org.to_dict(), "member": member.to_dict()}

    _register_org_updates(router, store, access, audit_fn)

    _register_org_audit(router, store, access, audit_chain_path, audit_chain_secret)

    @router.post("/api/orgs/{org_id}/apply-blueprint")
    def apply_blueprint_to_org(
        org_id: str, body: dict[str, Any] | None, request: Request
    ) -> dict[str, Any]:
        actor = access.auth(request, force=True)
        if store.get_organization(org_id) is None:
            raise HTTPException(404, "organization not found")
        access.require_org_admin(org_id, actor)
        payload = body or {}
        blueprint_id = str(payload.get("blueprint_id") or "").strip()
        raw_agents = payload.get("agent_ids")
        agent_ids = (
            [str(a) for a in raw_agents if isinstance(a, str)]
            if isinstance(raw_agents, list)
            else None
        )
        try:
            summary = apply_org_blueprint(
                store,
                org_id,
                blueprint_id,
                actor_id=actor or "",
                agent_ids=agent_ids,
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        audit_fn("org_blueprint_apply", actor, org_id, blueprint_id, detail=summary)
        return summary

    @router.get("/api/orgs/{org_id}/invites")
    def list_invites(org_id: str, request: Request) -> dict[str, Any]:
        actor = access.auth(request, force=True)
        if store.get_organization(org_id) is None:
            raise HTTPException(404, "organization not found")
        access.require_org_admin(org_id, actor)
        invites = store.list_org_invites(org_id)
        return {"invites": [inv.to_dict() for inv in invites]}

    @router.post("/api/orgs/{org_id}/invites")
    def create_invite(org_id: str, body: dict[str, Any] | None, request: Request) -> dict[str, Any]:
        actor = access.auth(request, force=True)
        if store.get_organization(org_id) is None:
            raise HTTPException(404, "organization not found")
        actor_role = access.require_org_admin(org_id, actor)
        payload = body or {}
        role = str(payload.get("role") or "member")
        if role == "owner" and actor_role != "owner":
            raise HTTPException(403, "org owner required")
        try:
            invite = store.create_org_invite(
                org_id,
                created_by=actor or "",
                role=role,
                department_id=(
                    str(payload.get("department_id")) if payload.get("department_id") else None
                ),
                max_uses=int(payload.get("max_uses") or 5),
                ttl_hours=int(payload.get("ttl_hours") or 72),
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        audit_fn(
            "org_invite_create",
            actor,
            org_id,
            invite.token,
            detail={"role": invite.role, "department_id": invite.department_id},
        )
        return {"invite": invite.to_dict()}

    @router.delete("/api/orgs/{org_id}/invites/{token}")
    def revoke_invite(org_id: str, token: str, request: Request) -> dict[str, Any]:
        actor = access.auth(request, force=True)
        if store.get_organization(org_id) is None:
            raise HTTPException(404, "organization not found")
        access.require_org_admin(org_id, actor)
        if not store.revoke_org_invite(org_id, token):
            raise HTTPException(404, "organization invite not found")
        audit_fn("org_invite_revoke", actor, org_id, token)
        return {"ok": True, "token": token}

    register_org_ssh_routes(router, store=store, access=access, audit_fn=audit_fn)
    register_org_drive_routes(router, store=store, access=access, audit_fn=audit_fn)
