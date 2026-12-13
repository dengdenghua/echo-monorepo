"""Exact, reviewable numeric comparisons of two immutable upload instances."""

from __future__ import annotations

import hashlib
import json
import unicodedata
from datetime import UTC, datetime
from decimal import Decimal, InvalidOperation, localcontext
from typing import Literal

from pydantic import BaseModel, ConfigDict


class ComparisonError(ValueError):
    """A safe error code for a file comparison, without any user-supplied data."""

    def __init__(self, code: str, status: int = 409):
        super().__init__(code)
        self.code = code
        self.status = status


class ComparisonSource(BaseModel):
    model_config = ConfigDict(frozen=True)

    name: str
    value: str
    sha256: str


class FileComparison(BaseModel):
    model_config = ConfigDict(frozen=True)

    id: str
    status: Literal["pending", "approved", "rejected"]
    field: str
    left: ComparisonSource
    right: ComparisonSource
    difference: str
    fingerprint: str
    report_sha256: str | None
    created_at: str


class ComparisonReport(BaseModel):
    filename: str
    markdown: str
    sha256: str


def digest(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


class _Number(str):
    """Preserve the input spelling and distinguish numbers from quoted text."""


def _unique(pairs: list[tuple[str, object]]) -> dict[str, object]:
    data = dict(pairs)
    if len(data) != len(pairs):
        raise ComparisonError("DUPLICATE_KEY", 422)
    return data


def _invalid(_: str) -> None:
    raise ComparisonError("INVALID_JSON", 422)


def _safe_label(value: str) -> bool:
    return bool(value.strip()) and not any(
        unicodedata.category(c) in {"Cc", "Cf", "Cs", "Zl", "Zp"} for c in value
    )


def read_number(name: str, raw: bytes, field: str) -> ComparisonSource:
    if len(field) > 64 or not _safe_label(field) or not _safe_label(name):
        raise ComparisonError("INVALID_LABEL", 422)
    try:
        data = json.loads(
            raw.decode("utf-8-sig"),
            parse_int=_Number,
            parse_float=_Number,
            parse_constant=_invalid,
            object_pairs_hook=_unique,
        )
    except (UnicodeError, json.JSONDecodeError, RecursionError) as exc:
        raise ComparisonError("INVALID_JSON", 422) from exc
    if not isinstance(data, dict) or field not in data:
        raise ComparisonError("FIELD_NOT_FOUND", 422)
    token = data[field]
    if not isinstance(token, _Number):
        raise ComparisonError("FIELD_NOT_NUMERIC", 422)
    if len(token) > 128:
        raise ComparisonError("NUMBER_OUT_OF_RANGE", 422)
    try:
        exponent = Decimal(token).as_tuple().exponent
        if not isinstance(exponent, int) or abs(exponent) > 128:
            raise ComparisonError("NUMBER_OUT_OF_RANGE", 422)
    except InvalidOperation as exc:
        raise ComparisonError("NUMBER_OUT_OF_RANGE", 422) from exc
    return ComparisonSource(name=name, value=str(token), sha256=digest(raw))


def compare(
    review_id: str, field: str, left: ComparisonSource, right: ComparisonSource
) -> FileComparison:
    # Each operand spans at most 128 significant digits and its exponent is
    # in [-128, 128]. Include the entire alignment gap and a possible carry.
    with localcontext() as ctx:
        ctx.prec = 128 * 3 + 1
        delta = Decimal(left.value) - Decimal(right.value)
    difference = format(delta, "f") if delta else "0"
    fingerprint = digest(
        json.dumps(
            [
                "echo.comparison.v1",
                review_id,
                field,
                left.model_dump(),
                right.model_dump(),
                difference,
            ],
            sort_keys=True,
            separators=(",", ":"),
            ensure_ascii=False,
        ).encode()
    )
    return FileComparison(
        id=review_id,
        field=field,
        left=left,
        right=right,
        difference=difference,
        fingerprint=fingerprint,
        status="pending",
        report_sha256=None,
        created_at=datetime.now(UTC).isoformat(),
    )


def render_report(review: FileComparison) -> ComparisonReport:
    # Indented code blocks make filenames and keys literal text even in
    # Markdown renderers with raw HTML enabled. Labels cannot contain newlines.
    lines = [
        "# File comparison",
        "",
        f"    Field = {review.field}",
        f"    Review = {review.id}",
        f"    Approved fingerprint = {review.fingerprint}",
    ]
    for label, source in (("A", review.left), ("B", review.right)):
        lines.extend(
            [
                "",
                f"    {label} = {source.name}",
                f"    Value = {source.value}",
                f"    SHA-256 = {source.sha256}",
            ]
        )
    lines.extend(["", f"    A - B = {review.difference}", ""])
    content = "\n".join(lines)
    return ComparisonReport(
        filename=f"comparison-{review.id}.md", markdown=content, sha256=digest(content.encode())
    )
