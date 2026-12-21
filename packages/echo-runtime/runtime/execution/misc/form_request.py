"""Bind a linked form to a single explicit user request, before any navigation."""

from __future__ import annotations

import json
import re
from typing import Any
from urllib.parse import urlsplit

from .computer_evidence import form_steps

_HEADERS = (
    "在浏览器中按依赖填写以下表单，只提交一次。",
    "Fill this form in dependency order in the browser and submit once.",
)


def form_declared(value: str) -> bool:
    return value.lstrip().startswith(_HEADERS)


def _unique(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate_key")
        result[key] = value
    return result


def _plain(data: Any) -> bool:
    if isinstance(data, str):
        return (
            data == data.strip()
            and 1 <= len(data) <= 4096
            and data.isprintable()
            and not re.search(r"[\u202a-\u202e\u2066-\u2069]", data)
        )
    if isinstance(data, dict):
        return all(_plain(key) and _plain(value) for key, value in data.items())
    if isinstance(data, list):
        return all(_plain(item) for item in data)
    return type(data) in (bool, int)


def form_request(value: str) -> dict[str, Any] | None:
    """The header authorizes reordering. All other inputs are literal user data."""
    if not value or len(value) > 40000:
        return None
    header, sep, raw = value.strip().partition("\n")
    if not sep or header.rstrip("\r") not in _HEADERS:
        return None
    try:
        params = json.loads(raw, object_pairs_hook=_unique)
        if (
            not isinstance(params, dict)
            or set(params) != {"url", "fields", "submit", "expected"}
            or not _plain(params)
        ):
            return None
        url = params["url"]
        if not isinstance(url, str) or len(url) > 2048 or re.search(r"[\s\\]", url):
            return None
        parts = urlsplit(url)
        if (
            parts.scheme != "https"
            or not parts.hostname
            or parts.username is not None
            or parts.password is not None
        ):
            return None
        form = {"order": "adaptive", "fields": params["fields"], "submit": params["submit"]}
        form_steps(form)
        expected = params["expected"]
        if not isinstance(expected, dict):
            return None
        if expected.get("kind") == "file":
            keys = {"kind", "path", "columns", "min_rows", "sha256", "required_text"}
            path = expected.get("path")
            if (
                set(expected) - keys
                or not isinstance(path, str)
                or not re.fullmatch(r'[^\\/:\x00*"<>?|]{1,150}\.(?:csv|tsv|json|txt)', path, re.I)
                or (
                    "min_rows" in expected
                    and (type(expected["min_rows"]) is not int or expected["min_rows"] < 0)
                )
                or (
                    "sha256" in expected
                    and (
                        not isinstance(expected["sha256"], str)
                        or not re.fullmatch("[0-9a-fA-F]{64}", expected["sha256"])
                    )
                )
                or any(
                    key in expected
                    and (
                        not isinstance(expected[key], list)
                        or not all(isinstance(x, str) for x in expected[key])
                    )
                    for key in ("columns", "required_text")
                )
            ):
                return None
        elif expected.get("kind") == "text":
            if (
                not isinstance(expected.get("equals"), str)
                or set(expected) - {"kind", "equals"}
                not in ({"selector"}, {"label"}, {"name", "role"})
                or not all(isinstance(x, str) for x in expected.values())
            ):
                return None
        else:
            return None
        return {"url": url, "form": form, "expected": expected}
    except (TypeError, ValueError, RecursionError):
        return None


def matches_form(request: dict[str, Any], args: dict[str, Any]) -> bool:
    """Field order is immaterial. Never equate a checkbox and the number 1."""
    try:
        actual = {k: v for k, v in args.items() if k != "timeout_ms"}
        return _plain(actual) and json.dumps(request, sort_keys=True) == json.dumps(
            actual, sort_keys=True
        )
    except (RecursionError, TypeError, ValueError):
        return False
