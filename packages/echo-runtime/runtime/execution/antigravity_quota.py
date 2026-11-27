"""Read-only Antigravity CLI (`/usage`, `/credits`) quota and credit fetcher."""

from __future__ import annotations

import json
import os
import re
import subprocess
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from runtime.execution.antigravity_backend import (
    child_environment,
    executable,
    inspect_readiness,
)

_CACHE_TTL_SECONDS = 60.0
_COMMAND_TIMEOUT_SECONDS = 22
_WINDOW_ORDER = {"5h": 0, "weekly": 1}

_lock = threading.Lock()
_fetch_lock = threading.Lock()
_cache: dict[str, tuple[float, dict[str, Any]]] = {}


def clear_quota_cache() -> None:
    """Clear the cached Antigravity quota snapshot (primarily for tests)."""
    with _lock:
        _cache.clear()


def _parse_json_output(stdout: str) -> dict[str, Any] | None:
    raw = (stdout or "").strip()
    if not raw:
        return None
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, dict) else None
    except ValueError:
        for line in reversed(raw.splitlines()):
            line = line.strip()
            if not line.startswith("{"):
                continue
            try:
                parsed = json.loads(line)
                if isinstance(parsed, dict):
                    return parsed
            except ValueError:
                continue
    return None


def _group_id(raw_name: str, index: int) -> str:
    lowered = raw_name.strip().lower()
    if "gemini" in lowered:
        return "gemini"
    if "claude" in lowered or "gpt" in lowered or "3p" in lowered:
        return "third_party"
    slug = re.sub(r"[^a-z0-9]+", "_", lowered).strip("_")
    return slug or f"group_{index}"


def _parse_usage_payload(stdout: str) -> list[dict[str, Any]]:
    payload = _parse_json_output(stdout)
    if not payload:
        return []
    cmd = payload.get("command")
    if not isinstance(cmd, dict):
        return []
    data = cmd.get("data")
    if not isinstance(data, dict):
        return []
    raw_groups = data.get("groups")
    if not isinstance(raw_groups, list):
        return []

    groups: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for idx, raw_group in enumerate(raw_groups):
        if not isinstance(raw_group, dict):
            continue
        name = str(raw_group.get("name") or "").strip()
        if not name:
            continue
        gid = _group_id(name, idx)
        if gid in seen_ids:
            gid = f"{gid}_{idx}"
        seen_ids.add(gid)
        buckets: list[dict[str, Any]] = []
        raw_buckets = raw_group.get("buckets")
        if isinstance(raw_buckets, list):
            for b_idx, raw_bucket in enumerate(raw_buckets):
                if not isinstance(raw_bucket, dict):
                    continue
                fraction = raw_bucket.get("remaining_fraction")
                if isinstance(fraction, bool) or not isinstance(fraction, (int, float)):
                    continue
                clamped_pct = round(max(0.0, min(100.0, float(fraction) * 100.0)), 1)
                window = str(raw_bucket.get("window") or "").strip() or f"w_{b_idx}"
                reset_raw = raw_bucket.get("reset_time")
                reset_time = (
                    str(reset_raw).strip()
                    if isinstance(reset_raw, str) and reset_raw.strip()
                    else None
                )
                buckets.append(
                    {
                        "id": str(raw_bucket.get("id") or f"{gid}-{window}").strip(),
                        "name": str(raw_bucket.get("name") or window).strip(),
                        "window": window,
                        "remaining_percent": clamped_pct,
                        "reset_time": reset_time,
                    }
                )
        buckets.sort(key=lambda item: _WINDOW_ORDER.get(item["window"], 2))
        if buckets:
            groups.append(
                {
                    "id": gid,
                    "name": name,
                    "description": str(raw_group.get("description") or "").strip(),
                    "buckets": buckets,
                }
            )
    return groups


def _parse_credits_payload(stdout: str) -> int | None:
    payload = _parse_json_output(stdout)
    if not payload:
        return None
    cmd = payload.get("command")
    if not isinstance(cmd, dict):
        return None
    data = cmd.get("data")
    if not isinstance(data, dict):
        return None
    raw_credits = data.get("remaining_credits")
    if isinstance(raw_credits, bool) or not isinstance(raw_credits, (int, float)):
        return None
    return max(0, int(raw_credits))


def _run_slash_json(binary: str, command_text: str) -> str:
    try:
        result = subprocess.run(
            [
                binary,
                "-p",
                command_text,
                "--output-format",
                "json",
                "--print-timeout",
                "20s",
            ],
            env=child_environment(),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            stdin=subprocess.DEVNULL,
            timeout=_COMMAND_TIMEOUT_SECONDS,
            **({"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}),
        )
    except (OSError, subprocess.SubprocessError):
        return ""
    return result.stdout or ""


def fetch_quota(*, force: bool = False, scope: Any = None) -> dict[str, Any]:
    """Fetch official Antigravity CLI 5h/weekly quotas and AI credit balance."""
    ready = inspect_readiness(scope)
    binary = executable() if ready.get("available") else None
    if not binary:
        return {
            "available": False,
            "groups": [],
            "remaining_credits": None,
            "fetched_at": None,
        }

    now_mono = time.monotonic()
    if not force:
        with _lock:
            cached = _cache.get(binary)
            if cached and cached[0] > now_mono:
                return dict(cached[1])

    with _fetch_lock:
        if not force:
            now_after_wait = time.monotonic()
            with _lock:
                cached = _cache.get(binary)
                if cached and cached[0] > now_after_wait:
                    return dict(cached[1])

        with ThreadPoolExecutor(max_workers=2) as pool:
            usage_future = pool.submit(_run_slash_json, binary, "/usage")
            credits_future = pool.submit(_run_slash_json, binary, "/credits")
            usage_stdout = usage_future.result()
            credits_stdout = credits_future.result()

        groups = _parse_usage_payload(usage_stdout)
        remaining_credits = _parse_credits_payload(credits_stdout)
        available = bool(groups or remaining_credits is not None)
        snapshot = {
            "available": available,
            "groups": groups,
            "remaining_credits": remaining_credits,
            "fetched_at": time.time() if available else None,
        }
        if available:
            with _lock:
                _cache[binary] = (time.monotonic() + _CACHE_TTL_SECONDS, snapshot)
        return dict(snapshot)
