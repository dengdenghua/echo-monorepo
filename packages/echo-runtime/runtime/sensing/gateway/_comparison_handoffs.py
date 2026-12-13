"""Owner-to-self handoffs. A pairing code selects a login, never authorizes access."""

from __future__ import annotations

import re
import sqlite3
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from typing import Any
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator

from runtime.memory.threads.comparison_handoff import (
    ComparisonHandoff,
    ComparisonPairing,
    Delivery,
)
from runtime.memory.threads.comparison_store import ComparisonAccessDenied
from runtime.memory.threads.file_comparison import ComparisonError, ComparisonReport
from runtime.memory.threads.store import ThreadPermanentlyDeletedError
from runtime.safety.auth.credential import request_credential
from runtime.safety.auth.session_revocation import SessionRevocations

_SEND = "/api/threads/{thread_id}/comparisons/{comparison_id}/handoffs"
_RECEIVE = "/api/comparison-handoffs"
_PRIVATE = {"Cache-Control": "no-store"}


class ComparisonHandoffList(BaseModel):
    items: list[ComparisonHandoff]


class ComparisonReceipt(BaseModel):
    model_config = ConfigDict(extra="forbid")

    report_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")


class ComparisonSend(ComparisonReceipt):
    client_id: UUID
    code: str = Field(max_length=32)

    @field_validator("code")
    @classmethod
    def canonical(cls, value: str) -> str:
        code = value.replace(" ", "").replace("-", "")
        if not re.fullmatch("[0-9a-fA-F]{12}", code):
            raise ValueError("INVALID_PAIRING_CODE")
        return code.upper()


@dataclass(frozen=True)
class _Login:
    actor: str
    tenant: str
    key: str


def register_handoffs(
    router: APIRouter,
    store: Any,
    authenticate: Callable[[Request], str | None],
    tenant: Callable[[Request], str | None],
) -> None:
    @contextmanager
    def login(request: Request, response: Response) -> Iterator[_Login]:
        response.headers["Cache-Control"] = "no-store"
        actor = authenticate(request)
        namespace = tenant(request)
        token = request_credential(request)
        principal = getattr(request.state, "upload_principal", None)
        if (
            not actor
            or not namespace
            or not token
            or getattr(principal, "authn_method", None) != "jwt"
        ):
            raise HTTPException(401, "LOGIN_REQUIRED")
        if not hasattr(store, "comparison_mailbox"):
            raise HTTPException(503, "HANDOFF_UNAVAILABLE", headers=_PRIVATE)
        try:
            yield _Login(actor, namespace, SessionRevocations.fingerprint(token))
        except ComparisonError as exc:
            raise HTTPException(exc.status, exc.code, headers=_PRIVATE) from exc
        except (ThreadPermanentlyDeletedError, ComparisonAccessDenied) as exc:
            raise HTTPException(404, "HANDOFF_NOT_FOUND", headers=_PRIVATE) from exc
        except (OSError, sqlite3.OperationalError) as exc:
            raise HTTPException(503, "HANDOFF_UNAVAILABLE", headers=_PRIVATE) from exc

    @contextmanager
    def delivery(user: _Login, thread_id: str, *, write: bool = False) -> Iterator[Delivery]:
        if not thread_id or thread_id in {".", ".."} or any(c in thread_id for c in "/\\\x00"):
            raise HTTPException(400, "INVALID_THREAD")
        with store.comparison_session(thread_id, user.actor, user.tenant, write=write) as session:
            yield Delivery(session, user.key)

    @contextmanager
    def receive(user: _Login, uid: str) -> Iterator[Delivery]:
        with store.comparison_mailbox(user.tenant, user.actor, user.key) as mailbox:
            thread_id = mailbox.locate(uid)
        # Release the mailbox first. Always acquire thread lock before SQLite.
        with delivery(user, thread_id, write=True) as d:
            yield d

    @router.post(_RECEIVE + "/pairing")
    def issue_comparison_pairing(request: Request, response: Response) -> ComparisonPairing:
        with (
            login(request, response) as user,
            store.comparison_mailbox(user.tenant, user.actor, user.key) as mailbox,
        ):
            result: ComparisonPairing = mailbox.pair()
            return result

    @router.get(_RECEIVE + "/inbox")
    def comparison_inbox(request: Request, response: Response) -> ComparisonHandoffList:
        items: list[ComparisonHandoff] = []
        with login(request, response) as user:
            with store.comparison_mailbox(user.tenant, user.actor, user.key) as mailbox:
                threads = mailbox.threads()
            for thread_id in threads:
                try:
                    with delivery(user, thread_id) as d:
                        items.extend(d.inbox())
                except (ThreadPermanentlyDeletedError, ComparisonAccessDenied):
                    continue
        items.sort(key=lambda item: item.created_at, reverse=True)
        return ComparisonHandoffList(items=items)

    @router.get(_SEND)
    def comparison_history(
        request: Request, response: Response, thread_id: str, comparison_id: str
    ) -> ComparisonHandoffList:
        with login(request, response) as user, delivery(user, thread_id) as d:
            return ComparisonHandoffList(items=d.history(comparison_id))

    @router.post(_SEND)
    def send_comparison(
        request: Request,
        response: Response,
        thread_id: str,
        comparison_id: str,
        body: ComparisonSend,
    ) -> ComparisonHandoff:
        with login(request, response) as user, delivery(user, thread_id, write=True) as d:
            return d.send(comparison_id, str(body.client_id), body.code, body.report_sha256)

    @router.get(_RECEIVE + "/{handoff_id}/report")
    def open_comparison_handoff(
        request: Request, response: Response, handoff_id: str
    ) -> ComparisonReport:
        with login(request, response) as user, receive(user, handoff_id) as d:
            return d.open(handoff_id)

    @router.post(_RECEIVE + "/{handoff_id}/acknowledge")
    def acknowledge_comparison(
        request: Request, response: Response, handoff_id: str, body: ComparisonReceipt
    ) -> ComparisonHandoff:
        with login(request, response) as user, receive(user, handoff_id) as d:
            return d.acknowledge(handoff_id, body.report_sha256)
