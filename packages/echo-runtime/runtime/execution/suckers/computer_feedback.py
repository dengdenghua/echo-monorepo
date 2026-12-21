"""Content-free desktop activity signal for the owning Electron shell.

This is visual feedback only. It cannot authorize or execute input. The shell
supplies a per-launch file and session; no keys, typed text or window titles
are written. A heartbeat expires if the worker crashes or is interrupted.
"""

from __future__ import annotations

import functools
import itertools
import json
import os
import re
import stat
import sys
import threading
import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from pathlib import Path

_SIMULATED_INPUT: ContextVar[bool] = ContextVar("simulated_computer_input", default=False)


@contextmanager
def simulated_input_feedback() -> Iterator[None]:
    """Keep fixture clicks out of both Electron and native overlays in this context."""
    token = _SIMULATED_INPUT.set(True)
    try:
        yield
    finally:
        _SIMULATED_INPUT.reset(token)


def _discovered_feedback():
    """Discover one live desktop owned by this service user, never another seat.

    Native systemd Agents opt in explicitly. The short-lived descriptor is
    decoration-only; no command, typed content or authorization travels here.
    Ambiguous displays fail closed instead of attributing input to a wrong UI.
    """
    if sys.platform != "linux" or os.environ.get("ECHO_AUTOMATION_FEEDBACK_DISCOVERY") != "1":
        return None
    directory = Path.home().resolve() / ".cache" / "echo-os" / "automation-feedback"
    try:
        info = directory.lstat()
        if (
            not stat.S_ISDIR(info.st_mode)
            or directory.resolve() != directory
            or info.st_uid != os.getuid()
            or info.st_mode & 0o077
        ):
            return None
        owners = list(itertools.islice(directory.glob("owner-*.json"), 65))
        if len(owners) > 64:
            return None
        candidates = []
        now = int(time.time() * 1000)
        display = os.environ.get("DISPLAY", "")
        for owner in owners:
            try:
                fd = os.open(owner, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
                with os.fdopen(fd, "r", encoding="utf-8") as stream:
                    info = os.fstat(stream.fileno())
                    if (
                        not stat.S_ISREG(info.st_mode)
                        or info.st_uid != os.getuid()
                        or info.st_mode & 0o077
                        or info.st_size > 512
                    ):
                        continue
                    value = json.loads(stream.read(513))
                if not isinstance(value, dict):
                    continue
                session = value.get("session")
                at = value.get("at")
                if (
                    not isinstance(session, str)
                    or not re.fullmatch(r"[a-f0-9]{32}", session)
                    or owner.name != f"owner-{session}.json"
                    or type(at) not in (int, float)
                    or not (-1000 <= now - at <= 3500)
                    or not isinstance(value.get("display"), str)
                    or (display and value["display"] != display)
                ):
                    continue
                candidates.append((directory / f"automation-feedback-{session}.json", session))
            except (OSError, ValueError, UnicodeError):
                continue
        return candidates[0] if len(candidates) == 1 else None
    except OSError:
        return None


def _feedback_endpoint():
    raw = os.environ.get("ECHO_AUTOMATION_FEEDBACK_FILE", "")
    session = os.environ.get("ECHO_AUTOMATION_FEEDBACK_SESSION", "")
    if raw or session:
        return (Path(raw), session) if raw and session and Path(raw).is_absolute() else None
    return _discovered_feedback()


_OVERLAY_ALLOWED_KINDS = frozenset(
    {"click", "move", "type", "key", "guide", "note", "arrow", "clear", "composite"}
)


def sanitize_overlay_intent(intent: str, *, max_chars: int = 48) -> str:
    """Strip control characters and keep overlay captions short."""
    cleaned = " ".join(str(intent or "").replace("\r", " ").replace("\n", " ").split())
    cleaned = "".join(ch for ch in cleaned if ord(ch) >= 0x20)
    return cleaned[:max_chars]


def _publish(path, session, action_id, kind, phase, extra):
    payload = {
        "session": session,
        "id": action_id,
        "kind": kind,
        "phase": phase,
        "at": int(time.time() * 1000),
        **extra,
    }
    temporary = path.with_name(path.name + "." + action_id + ".tmp")
    try:
        with temporary.open("w", encoding="utf-8") as stream:
            json.dump(payload, stream, separators=(",", ":"))
        os.replace(temporary, path)
    except OSError:  # best-effort ephemeral feedback write
        pass  # Decoration must never change the result of the real action.
    finally:
        import contextlib

        with contextlib.suppress(OSError):
            temporary.unlink(missing_ok=True)


def _show_native_overlay_fallback(packet: dict[str, object]) -> bool:
    if sys.platform != "win32":
        return False
    mode = os.environ.get("ECHO_NATIVE_OVERLAY", "1").strip().lower()
    if mode == "0":
        return False
    if os.environ.get("PYTEST_CURRENT_TEST") and mode != "force":
        return False
    from .computer_native_overlay import show_native_overlay

    return bool(show_native_overlay(packet))


def publish_intent_overlay(
    kind: str,
    phase: str,
    *,
    x: int | None = None,
    y: int | None = None,
    from_x: int | None = None,
    from_y: int | None = None,
    rect: dict[str, int] | None = None,
    intent: str = "",
    note: str = "",
    ttl_ms: int | None = None,
    annotation_id: str | None = None,
    mode: str = "act",
) -> bool:
    """Publish a sanitized intent caption / target box / annotation to Echo Shell or Win32 overlay."""
    if _SIMULATED_INPUT.get():
        return False
    if kind not in _OVERLAY_ALLOWED_KINDS or phase not in ("active", "done", "error"):
        return False
    extra: dict[str, object] = {}
    if type(x) is int and type(y) is int:
        extra["x"] = x
        extra["y"] = y
    if type(from_x) is int and type(from_y) is int:
        extra["from_x"] = from_x
        extra["from_y"] = from_y
    if (
        isinstance(rect, dict)
        and all(type(rect.get(k)) is int for k in ("x", "y", "width", "height"))
        and 16 <= rect["width"] <= 4096
        and 16 <= rect["height"] <= 4096
    ):
        extra["rect"] = {k: int(rect[k]) for k in ("x", "y", "width", "height")}
    clean_intent = sanitize_overlay_intent(intent)
    if clean_intent:
        extra["intent"] = clean_intent
    clean_note = sanitize_overlay_intent(note, max_chars=120)
    if clean_note:
        extra["note"] = clean_note
    if type(ttl_ms) is int and 1000 <= ttl_ms <= 60000:
        extra["ttl_ms"] = ttl_ms
    if isinstance(annotation_id, str) and annotation_id.strip():
        extra["annotation_id"] = annotation_id.strip()[:32]
    if mode in ("act", "guide"):
        extra["mode"] = mode

    try:
        endpoint = _feedback_endpoint()
    except (OSError, ValueError, RuntimeError):
        endpoint = None
    if endpoint is None:
        return _show_native_overlay_fallback({"kind": kind, "phase": phase, **extra})
    path, session = endpoint
    _publish(path, session, uuid.uuid4().hex, kind, phase, extra)
    return True


def clear_intent_overlay(annotation_id: str | None = None) -> bool:
    """Clear any displayed screen annotation / intent overlay."""
    if _SIMULATED_INPUT.get():
        return False
    try:
        endpoint = _feedback_endpoint()
    except (OSError, ValueError, RuntimeError):
        endpoint = None
    if endpoint is not None:
        path, session = endpoint
        extra: dict[str, object] = {}
        if annotation_id:
            extra["annotation_id"] = annotation_id[:32]
        _publish(path, session, uuid.uuid4().hex, "clear", "done", extra)
        return True
    if sys.platform != "win32":
        return False
    from .computer_native_overlay import clear_native_overlay

    return clear_native_overlay()


def publish_composite_annotations(annotations: list[dict[str, object]]) -> bool:
    """Publish multiple active annotations to Echo Shell sidecar or native Win32 overlay.

    Routes through the single ``ECHO_AUTOMATION_FEEDBACK_FILE`` sidecar packet
    when Echo Shell owns the overlay window so both single and multi-annotation
    views share one Win32 layered surface (zero split-brain windows).
    """
    if not annotations:
        return clear_intent_overlay()

    events: list[dict[str, object]] = []
    for item in annotations[:8]:
        raw_kind = str(item.get("kind") or "pointer")
        overlay_kind = (
            "note" if raw_kind == "note" else ("arrow" if raw_kind == "arrow" else "guide")
        )
        ev: dict[str, object] = {
            "kind": overlay_kind,
            "phase": "active",
            "mode": "guide",
        }
        x, y = item.get("x"), item.get("y")
        if type(x) is int and type(y) is int:
            ev["x"] = x
            ev["y"] = y
        from_x, from_y = item.get("from_x"), item.get("from_y")
        if type(from_x) is int and type(from_y) is int:
            ev["from_x"] = from_x
            ev["from_y"] = from_y
        rect = item.get("rect")
        if (
            isinstance(rect, dict)
            and all(type(rect.get(k)) is int for k in ("x", "y", "width", "height"))
            and 16 <= rect["width"] <= 4096
            and 16 <= rect["height"] <= 4096
        ):
            ev["rect"] = {k: int(rect[k]) for k in ("x", "y", "width", "height")}
        ttl_ms = item.get("ttl_ms")
        if type(ttl_ms) is int and 1000 <= ttl_ms <= 60000:
            ev["ttl_ms"] = ttl_ms
        ann_id = item.get("id")
        if isinstance(ann_id, str) and ann_id.strip():
            ev["annotation_id"] = ann_id.strip()[:32]
        text = str(item.get("text") or "")
        if overlay_kind == "note":
            clean_note = sanitize_overlay_intent(text, max_chars=120)
            if clean_note:
                ev["note"] = clean_note
        else:
            clean_intent = sanitize_overlay_intent(text)
            if clean_intent:
                ev["intent"] = clean_intent
        events.append(ev)

    try:
        endpoint = _feedback_endpoint()
    except (OSError, ValueError, RuntimeError):
        endpoint = None
    if endpoint is not None:
        path, session = endpoint
        _publish(path, session, uuid.uuid4().hex, "composite", "active", {"events": events})
        return True
    if sys.platform != "win32":
        return False
    mode = os.environ.get("ECHO_NATIVE_OVERLAY", "1").strip().lower()
    if mode == "0":
        return False
    if os.environ.get("PYTEST_CURRENT_TEST") and mode != "force":
        return False
    from .computer_native_overlay import sync_native_annotations

    return bool(sync_native_annotations(annotations))


def desktop_feedback(kind):
    def decorate(handler):
        @functools.wraps(handler)
        def wrapped(*args, **kwargs):
            if _SIMULATED_INPUT.get():
                return handler(*args, **kwargs)
            try:
                endpoint = _feedback_endpoint()
            except (OSError, ValueError, RuntimeError):
                endpoint = None  # Discovery must never prevent real input.
            if endpoint is None:
                return handler(*args, **kwargs)
            path, session = endpoint
            point = {}
            for key in ("x", "y"):
                value = kwargs.get(key)
                if type(value) is int:
                    point[key] = value
            action_id = uuid.uuid4().hex
            stop = threading.Event()

            def heartbeat():
                while not stop.wait(0.4):
                    _publish(path, session, action_id, kind, "active", point)

            _publish(path, session, action_id, kind, "active", point)
            worker = threading.Thread(target=heartbeat, daemon=True, name="echo-input-feedback")
            try:
                worker.start()
            except RuntimeError:
                started = False  # Resource pressure must not block actual input.
            else:
                started = True
            phase = "error"
            try:
                result = handler(*args, **kwargs)
                phase = "error" if isinstance(result, dict) and "error" in result else "done"
                return result
            finally:
                stop.set()
                if started:
                    worker.join(timeout=0.6)
                _publish(path, session, action_id, kind, phase, point)

        return wrapped

    return decorate
