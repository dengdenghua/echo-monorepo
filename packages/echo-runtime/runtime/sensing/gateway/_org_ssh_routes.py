"""Organization SSH host / remote workspace binding routes."""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Request

from runtime.sensing.gateway.remote_transport import BackendRegistry, SshTunnel
from runtime.sensing.server.ssh import SshBackend, SshUnavailableError


def _remote_registry() -> BackendRegistry:
    from runtime.platform.process.paths import app_paths

    return BackendRegistry(app_paths().data_dir / "remote_backends.json")


def _probe_ssh_binding(binding: Any) -> tuple[bool, str]:
    """Run a bounded non-interactive SSH echo probe."""
    try:
        backend = SshBackend(
            host=binding.host,
            user=binding.username or None,
            port=int(binding.port or 22),
            identity_file=binding.identity_file or None,
            connect_timeout=6,
            timeout_seconds=10.0,
        )
        with backend.sandbox("org-ssh-probe") as sb:
            res = sb.run_command(["echo", "echo-ssh-ok"], timeout_seconds=10.0)
    except SshUnavailableError as exc:
        return False, str(exc)[:300]
    except Exception as exc:  # noqa: BLE001
        return False, f"ssh probe failed: {exc}"[:300]

    if res.get("error"):
        return False, str(res["error"])[:300]
    if res.get("timed_out"):
        return False, "ssh probe timed out"
    exit_code = res.get("exit_code")
    if exit_code == 0:
        return True, "SSH handshake and command probe succeeded"
    stderr = str(res.get("stderr") or "").strip()
    return False, (stderr or f"ssh exited with code {exit_code}")[:300]


def register_org_ssh_routes(
    router: APIRouter,
    *,
    store: Any,
    access: Any,
    audit_fn: Any,
) -> None:
    """Register ``/api/orgs/{org_id}/ssh-bindings`` CRUD, probe, and sync routes."""

    @router.get("/api/orgs/{org_id}/ssh-bindings")
    def list_ssh_bindings(org_id: str, request: Request) -> dict[str, Any]:
        access.require_org_reader(request, org_id)
        bindings = store.list_org_ssh_bindings(org_id)
        return {"bindings": [b.to_dict() for b in bindings]}

    @router.post("/api/orgs/{org_id}/ssh-bindings")
    def create_ssh_binding(
        org_id: str, body: dict[str, Any] | None, request: Request
    ) -> dict[str, Any]:
        actor = access.auth(request, force=True)
        if store.get_organization(org_id) is None:
            raise HTTPException(404, "organization not found")
        access.require_org_admin(org_id, actor)
        payload = body or {}
        try:
            binding = store.create_org_ssh_binding(
                org_id,
                name=str(payload.get("name") or ""),
                host=str(payload.get("host") or ""),
                port=int(payload.get("port") or 22),
                username=str(payload.get("username") or ""),
                identity_file=str(payload.get("identity_file") or ""),
                workspace_path=str(payload.get("workspace_path") or ""),
                department_id=(
                    str(payload.get("department_id"))
                    if payload.get("department_id")
                    else None
                ),
                channel_id=(
                    str(payload.get("channel_id")) if payload.get("channel_id") else None
                ),
                is_default=bool(payload.get("is_default", False)),
                echo_port=(
                    int(payload["echo_port"])
                    if payload.get("echo_port") not in (None, "", 0)
                    else None
                ),
                created_by=actor or "",
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        audit_fn(
            "org_ssh_create",
            actor,
            org_id,
            binding.id,
            detail={
                "name": binding.name,
                "host": binding.host,
                "port": binding.port,
                "is_default": binding.is_default,
            },
        )
        return {"binding": binding.to_dict()}

    @router.patch("/api/orgs/{org_id}/ssh-bindings/{binding_id}")
    def update_ssh_binding(
        org_id: str,
        binding_id: str,
        body: dict[str, Any] | None,
        request: Request,
    ) -> dict[str, Any]:
        actor = access.auth(request, force=True)
        if store.get_organization(org_id) is None:
            raise HTTPException(404, "organization not found")
        access.require_org_admin(org_id, actor)
        payload = body or {}
        kwargs: dict[str, Any] = {}
        for key in (
            "name",
            "host",
            "port",
            "username",
            "identity_file",
            "workspace_path",
            "department_id",
            "channel_id",
            "is_default",
            "echo_port",
        ):
            if key in payload:
                if key == "echo_port" and payload[key] in ("", 0):
                    kwargs[key] = None
                else:
                    kwargs[key] = payload[key]
        try:
            updated = store.update_org_ssh_binding(org_id, binding_id, **kwargs)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        if updated is None:
            raise HTTPException(404, "ssh binding not found")
        audit_fn(
            "org_ssh_update",
            actor,
            org_id,
            binding_id,
            detail={
                "name": updated.name,
                "host": updated.host,
                "is_default": updated.is_default,
            },
        )
        return {"binding": updated.to_dict()}

    @router.delete("/api/orgs/{org_id}/ssh-bindings/{binding_id}")
    def delete_ssh_binding(
        org_id: str, binding_id: str, request: Request
    ) -> dict[str, Any]:
        actor = access.auth(request, force=True)
        if store.get_organization(org_id) is None:
            raise HTTPException(404, "organization not found")
        access.require_org_admin(org_id, actor)
        if not store.delete_org_ssh_binding(org_id, binding_id):
            raise HTTPException(404, "ssh binding not found")
        audit_fn("org_ssh_delete", actor, org_id, binding_id)
        return {"ok": True, "id": binding_id}

    @router.post("/api/orgs/{org_id}/ssh-bindings/{binding_id}/test")
    def test_ssh_binding(
        org_id: str, binding_id: str, request: Request
    ) -> dict[str, Any]:
        actor = access.auth(request, force=True)
        if store.get_organization(org_id) is None:
            raise HTTPException(404, "organization not found")
        access.require_org_admin(org_id, actor)
        binding = store.get_org_ssh_binding(org_id, binding_id)
        if binding is None:
            raise HTTPException(404, "ssh binding not found")
        ok, detail = _probe_ssh_binding(binding)
        status = "ok" if ok else "error"
        updated = store.record_org_ssh_health(
            org_id, binding_id, status=status, detail=detail
        )
        assert updated is not None
        audit_fn(
            "org_ssh_test",
            actor,
            org_id,
            binding_id,
            detail={"status": status, "host": binding.host},
        )
        return {
            "ok": ok,
            "status": status,
            "detail": detail,
            "binding": updated.to_dict(),
        }

    @router.post("/api/orgs/{org_id}/ssh-bindings/{binding_id}/register-remote")
    def register_ssh_as_remote(
        org_id: str, binding_id: str, request: Request
    ) -> dict[str, Any]:
        actor = access.auth(request, force=True)
        org = store.get_organization(org_id)
        if org is None:
            raise HTTPException(404, "organization not found")
        access.require_org_admin(org_id, actor)
        binding = store.get_org_ssh_binding(org_id, binding_id)
        if binding is None:
            raise HTTPException(404, "ssh binding not found")
        registry = _remote_registry()
        remote_name = f"[{org.name}] {binding.name}"
        existing = registry.get_by_name(remote_name)
        if existing is not None:
            registry.remove(existing.id)
        try:
            backend = registry.add(
                name=remote_name,
                url=f"http://127.0.0.1:{binding.echo_port or 8310}",
                ssh=SshTunnel(
                    host=binding.host,
                    user=binding.username or None,
                    port=int(binding.port or 22),
                    identity_file=binding.identity_file or None,
                ),
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        audit_fn(
            "org_ssh_register_remote",
            actor,
            org_id,
            binding_id,
            detail={"backend_id": backend.id, "remote_name": remote_name},
        )
        return {"ok": True, "backend": backend.to_dict(), "binding": binding.to_dict()}
