"""Owner-only comparisons of uploaded JSON numbers with durable review decisions."""

from __future__ import annotations

import re
import sqlite3
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Literal
from urllib.parse import quote, unquote
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from runtime.memory.threads.comparison_store import ComparisonAccessDenied, ComparisonSession
from runtime.memory.threads.file_comparison import (
    ComparisonError,
    ComparisonReport,
    FileComparison,
    compare,
    read_number,
)
from runtime.memory.threads.store import ThreadPermanentlyDeletedError

from ._comparison_handoffs import register_handoffs
from ._upload_storage import UploadStorage

_MAX_BYTES = 1024 * 1024
_ROUTE = "/api/threads/{thread_id}/comparisons"
_PRIVATE = {"Cache-Control": "no-store"}


class ComparisonCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    client_id: UUID
    left: str = Field(min_length=1, max_length=2048)
    right: str = Field(min_length=1, max_length=2048)
    field: str = Field(min_length=1, max_length=64)


class ComparisonDecision(BaseModel):
    model_config = ConfigDict(extra="forbid")

    decision: Literal["approve", "reject"]
    expected_fingerprint: str = Field(pattern=r"^[a-f0-9]{64}$")


class ComparisonList(BaseModel):
    items: list[FileComparison]


def _reference(thread_id: str, url: str) -> str:
    """Only accept the canonical relative URL returned by the upload route."""
    prefix = f"/api/threads/{quote(thread_id, safe='')}/artifacts/"
    ref = unquote(url.removeprefix(prefix))
    instance, _, name = ref.partition("/")
    if (
        url != prefix + quote(ref)
        or not re.fullmatch(r"upload-[a-zA-Z0-9_-]+", instance)
        or "/" in name
        or "\\" in name
        or ":" in name
        or "\x00" in name
        or not name.lower().endswith(".json")
    ):
        raise ComparisonError("INVALID_UPLOAD_REFERENCE", 422)
    return ref


def _resolve(storage: UploadStorage, thread_id: str, ref: str) -> Path:
    target = storage._find_upload(thread_id, ref)
    if target is None or target.name != ref.split("/", 1)[1]:
        raise ComparisonError("SOURCE_CHANGED")
    return target


def _read(target: Path) -> bytes:
    with target.open("rb") as stream:
        raw = stream.read(_MAX_BYTES + 1)
    if len(raw) > _MAX_BYTES:
        raise ComparisonError("SOURCE_TOO_LARGE", 413)
    return raw


def register_comparisons(
    router: APIRouter,
    storage: UploadStorage,
    thread_store: Any,
    authenticate: Callable[[Request], str | None],
    tenant: Callable[[Request], str | None],
) -> None:
    @contextmanager
    def session(
        request: Request, response: Response, thread_id: str, *, write: bool = False
    ) -> Iterator[ComparisonSession]:
        response.headers["Cache-Control"] = "no-store"
        if not hasattr(thread_store, "comparison_session"):
            raise HTTPException(503, "COMPARISONS_UNAVAILABLE", headers=_PRIVATE)
        if not thread_id or thread_id in {".", ".."} or any(c in thread_id for c in "/\\\x00"):
            raise HTTPException(400, "INVALID_THREAD")
        try:
            # The mutation-locked session owns authorization. A separately cached
            # thread lookup can be stale when a different instance created it.
            actor = authenticate(request)
            with thread_store.comparison_session(
                thread_id, actor, tenant(request), write=write
            ) as s:
                yield s
        except ComparisonError as exc:
            raise HTTPException(exc.status, exc.code, headers=_PRIVATE) from exc
        except (ThreadPermanentlyDeletedError, ComparisonAccessDenied) as exc:
            raise HTTPException(404, "THREAD_NOT_FOUND", headers=_PRIVATE) from exc
        except FileNotFoundError as exc:
            raise HTTPException(409, "SOURCE_CHANGED", headers=_PRIVATE) from exc
        except (OSError, sqlite3.OperationalError) as exc:
            raise HTTPException(503, "COMPARISONS_UNAVAILABLE", headers=_PRIVATE) from exc

    @router.get(_ROUTE)
    def list_comparisons(request: Request, response: Response, thread_id: str) -> ComparisonList:
        with session(request, response, thread_id) as s:
            return ComparisonList(items=s.list_reviews())

    @router.post(_ROUTE)
    def create_comparison(
        request: Request,
        response: Response,
        thread_id: str,
        body: ComparisonCreate,
    ) -> FileComparison:
        with session(request, response, thread_id, write=True) as s:
            left = _reference(thread_id, body.left)
            right = _reference(thread_id, body.right)
            uploads = storage.scoped(s.scope)

            def prepare(review_id: str) -> FileComparison:
                a = _resolve(uploads, thread_id, left)
                b = _resolve(uploads, thread_id, right)
                if a.samefile(b):
                    raise ComparisonError("SAME_UPLOAD", 422)
                return compare(
                    review_id,
                    body.field,
                    read_number(a.name, _read(a), body.field),
                    read_number(b.name, _read(b), body.field),
                )

            return s.create(str(body.client_id), left, right, body.field, prepare)

    @router.post(_ROUTE + "/{comparison_id}/decision")
    def decide_comparison(
        request: Request,
        response: Response,
        thread_id: str,
        comparison_id: str,
        body: ComparisonDecision,
    ) -> FileComparison:
        with session(request, response, thread_id, write=True) as s:
            uploads = storage.scoped(s.scope)

            def reread(ref: str) -> bytes:
                try:
                    return _read(_resolve(uploads, thread_id, ref))
                except (ComparisonError, FileNotFoundError, HTTPException) as exc:
                    raise ComparisonError("SOURCE_CHANGED") from exc

            return s.decide(comparison_id, body.decision, body.expected_fingerprint, reread)

    @router.get(_ROUTE + "/{comparison_id}/report")
    def download_comparison(
        request: Request,
        response: Response,
        thread_id: str,
        comparison_id: str,
    ) -> ComparisonReport:
        with session(request, response, thread_id) as s:
            return s.report(comparison_id)

    register_handoffs(router, thread_store, authenticate, tenant)
