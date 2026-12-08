"""HTTP router for masked Credential Vault management (``/api/credentials/vault``).

The REST surface stores secrets encrypted at rest via :class:`CredentialVaultStore`
and strictly returns masked previews (``secret_preview = "••••••"``) so plaintext
passwords/tokens are never echoed back to the UI or model context.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from runtime.platform.credentials.vault_store import CredentialVaultStore


class _VaultUpsertIn(BaseModel):
    id: str | None = None
    label: str = Field(min_length=1, max_length=80)
    kind: Literal["login", "api_token", "header", "cookie"] = "login"
    domain: str = ""
    username: str = ""
    secret: str = Field(min_length=1, max_length=8192)


def create_credential_vault_router(
    store_getter: Callable[[], CredentialVaultStore] | None = None,
    *,
    identity_store: object | None = None,
    require_auth: bool = False,
    jwt_secret: str | None = None,
    jwt_issuer: str | None = None,
    jwt_audience: str | None = None,
) -> APIRouter:
    if store_getter is None:
        default_store = CredentialVaultStore()
        store_getter = lambda: default_store  # noqa: E731

    def _auth_dep(request: Request) -> None:
        from runtime.adapters.web_auth import _resolve_actor

        _resolve_actor(  # AUTH-OK: actor-agnostic
            request,
            identity_store,
            require_auth,
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )

    def _admin_dep(request: Request) -> None:
        from runtime.safety.auth.principal import require_roles

        require_roles(
            request,
            identity_store,
            require_auth,
            ("admin",),
            jwt_secret=jwt_secret,
            jwt_issuer=jwt_issuer,
            jwt_audience=jwt_audience,
        )

    router = APIRouter(
        prefix="/api/credentials/vault",
        tags=["credential-vault"],
        dependencies=[Depends(_auth_dep)],
    )

    @router.get("")
    def list_vault_entries() -> dict[str, object]:
        store = store_getter()
        return {"entries": store.list_entries()}

    @router.post("", dependencies=[Depends(_admin_dep)])
    def upsert_vault_entry(body: _VaultUpsertIn) -> dict[str, object]:
        store = store_getter()
        try:
            entry = store.upsert_entry(
                label=body.label,
                secret=body.secret,
                entry_id=body.id,
                kind=body.kind,
                domain=body.domain,
                username=body.username,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return {"entry": entry, "entries": store.list_entries()}

    @router.delete("/{entry_id}", dependencies=[Depends(_admin_dep)])
    def delete_vault_entry(entry_id: str) -> dict[str, object]:
        store = store_getter()
        removed = store.delete_entry(entry_id)
        if not removed:
            raise HTTPException(status_code=404, detail="credential entry not found")
        return {"ok": True, "entries": store.list_entries()}

    return router


__all__ = ["create_credential_vault_router"]
