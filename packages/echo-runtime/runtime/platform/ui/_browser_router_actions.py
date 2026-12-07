"""Session lifecycle and page-interaction routes for :func:`create_browser_router`."""

from __future__ import annotations

import contextlib
import html
import re
import shutil
import urllib.error
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from starlette.requests import HTTPConnection

from runtime.platform.ui._browser_desktop_helpers import browser_system_info
from runtime.safety.replay.browser_desktop_replay import browser_session_replay_identity


@dataclass(slots=True)
class _BrowserRouteContext:
    backend: Any
    require_auth: bool
    identity_store: Any
    jwt_secret: str | None
    jwt_issuer: str | None
    jwt_audience: str | None
    principal: Callable[[HTTPConnection], Any]
    owned_session: Callable[..., dict[str, Any] | None]
    ensure_owned_session: Callable[..., dict[str, Any]]
    require_relay_owner: Callable[[HTTPConnection], Any]
    require_operator: Callable[[Request], None]


def _execute_find_in_page(
    page: Any, session: dict[str, Any], body: dict[str, Any]
) -> dict[str, Any]:
    text = str(body.get("text") or "")[:200]
    if not text:
        raise HTTPException(400, "text is required for find_in_page")
    found = page.evaluate(
        """([text, backwards]) => {
          const hay = (document.body?.innerText || "").toLowerCase();
          const needle = text.toLowerCase();
          let matches = 0;
          for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + needle.length)) matches += 1;
          const hit = matches > 0 && window.find(text, false, backwards, true, false, true, false);
          const node = window.getSelection()?.anchorNode?.parentElement;
          node?.scrollIntoView({ block: "center" });
          return { matches, found: Boolean(hit) };
        }""",
        [text, bool(body.get("backwards"))],
    )
    session["current_url"] = page.url
    session["current_title"] = page.title()
    return {
        "ok": True,
        "url": str(session.get("current_url") or ""),
        "title": str(session.get("current_title") or ""),
        "matches": int(found.get("matches") or 0),
        "found": bool(found.get("found")),
    }


def _execute_aria_snapshot(
    backend: Any, page: Any, session: dict[str, Any], action: str
) -> dict[str, Any]:
    text = ""
    try:
        text = page.locator("body").inner_text(timeout=5000)
    except backend._browser_runtime_errors():
        text = ""
    dom_nodes: list[dict[str, Any]] = []
    try:
        dom_nodes = page.evaluate(
            """
            () => {
              const selectorFor = (el) => {
                if (el.id) return `#${CSS.escape(el.id)}`;
                const parts = [];
                let node = el;
                while (node && node.nodeType === 1 && parts.length < 4) {
                  let part = node.tagName.toLowerCase();
                  if (node.getAttribute('data-testid')) {
                    part += `[data-testid="${CSS.escape(node.getAttribute('data-testid'))}"]`;
                  } else if (node.classList.length) {
                    part += '.' + Array.from(node.classList).slice(0, 2).map(CSS.escape).join('.');
                  }
                  const parent = node.parentElement;
                  if (parent) {
                    const siblings = Array.from(parent.children).filter((child) => child.tagName === node.tagName);
                    if (siblings.length > 1) part += `:nth-of-type(${siblings.indexOf(node) + 1})`;
                  }
                  parts.unshift(part);
                  node = parent;
                }
                return parts.join(' > ');
              };
              return Array.from(document.querySelectorAll(
                'button, a, input, textarea, select, [role], [contenteditable="true"]'
              )).slice(0, 120).map((el) => ({
                tag: el.tagName.toLowerCase(),
                role: el.getAttribute('role') || '',
                name: el.getAttribute('aria-label') || el.getAttribute('name') || '',
                text: (el.innerText || el.value || '').replace(/\\s+/g, ' ').trim().slice(0, 180),
                selector: selectorFor(el),
              }));
            }
            """
        )
    except backend._browser_runtime_errors():
        dom_nodes = []
    snapshot = {
        "role": "document",
        "name": page.title(),
        "url": page.url,
        "text": text[:5000],
        "truncated": len(text) > 5000,
        "nodes": dom_nodes,
    }
    session["current_url"] = page.url
    session["current_title"] = page.title()
    backend._record_browser_action(session, action, "page semantic snapshot")
    return {
        "ok": True,
        "url": str(session.get("current_url") or ""),
        "title": str(session.get("current_title") or ""),
        "nodes": snapshot,
    }


def _execute_page_action(
    backend: Any,
    page: Any,
    session: dict[str, Any],
    action: str,
    body: dict[str, Any],
) -> dict[str, Any] | None:
    if action == "click":
        selector = str(body.get("selector") or "").strip()
        if not selector:
            raise HTTPException(400, "selector is required for click")
        page.click(selector, timeout=10_000)
    elif action == "type":
        selector = str(body.get("selector") or "").strip()
        text = str(body.get("text") or "")
        if not selector:
            raise HTTPException(400, "selector is required for type")
        page.fill(selector, text, timeout=10_000)
    elif action == "hover":
        selector = str(body.get("selector") or "").strip()
        if not selector:
            raise HTTPException(400, "selector is required for hover")
        page.hover(selector, timeout=10_000)
    elif action in ("click_at", "double_click_at"):
        try:
            x = int(body.get("x"))  # type: ignore[arg-type]
            y = int(body.get("y"))  # type: ignore[arg-type]
        except (TypeError, ValueError) as exc:
            raise HTTPException(400, f"x and y are required for {action}") from exc
        if action == "click_at":
            page.mouse.click(x, y)
        else:
            page.mouse.dblclick(x, y)
    elif action in ("click_page_at", "double_click_page_at"):
        try:
            x = int(body.get("x"))  # type: ignore[arg-type]
            y = int(body.get("y"))  # type: ignore[arg-type]
        except (TypeError, ValueError) as exc:
            raise HTTPException(400, f"x and y are required for {action}") from exc
        viewport_y = page.evaluate(
            "(y) => { window.scrollTo(0, Math.max(0, y - window.innerHeight / 2));"
            " return y - window.scrollY; }",
            y,
        )
        if action == "click_page_at":
            page.mouse.click(x, int(viewport_y))
        else:
            page.mouse.dblclick(x, int(viewport_y))
        with contextlib.suppress(Exception):  # noqa: BLE001 - no navigation is fine
            page.wait_for_timeout(400)
            page.wait_for_load_state("domcontentloaded", timeout=8000)
    elif action == "find_in_page":
        return _execute_find_in_page(page, session, body)
    elif action == "page_info":
        pass
    elif action == "keyboard_type":
        text = str(body.get("text") or "")[:4000]
        if not text:
            raise HTTPException(400, "text is required for keyboard_type")
        page.keyboard.type(text)
    elif action == "wait":
        selector = str(body.get("selector") or "").strip()
        timeout = int(body.get("timeout") or 10_000)
        if not selector:
            raise HTTPException(400, "selector is required for wait")
        page.wait_for_selector(selector, timeout=timeout)
    elif action == "press":
        key = str(body.get("key") or "Enter")
        page.keyboard.press(key)
    elif action == "scroll":
        selector = str(body.get("selector") or "").strip()
        y_value = body.get("y", body.get("deltaY"))
        if selector:
            page.locator(selector).scroll_into_view_if_needed(timeout=10_000)
        elif y_value is not None:
            page.evaluate(f"window.scrollBy(0, {int(y_value)})")
        else:
            raise HTTPException(400, "selector or y is required for scroll")
    elif action == "aria":
        return _execute_aria_snapshot(backend, page, session, action)
    else:
        raise HTTPException(400, f"unsupported browser action: {action}")
    return None


def _action_detail(action: str, body: dict[str, Any]) -> str:
    return str(
        body.get("selector")
        or body.get("text")
        or body.get("y")
        or (
            f"{body.get('x')},{body.get('y')}"
            if body.get("x") is not None and body.get("y") is not None
            else action
        )
    )


def register_browser_session_lifecycle_routes(router: APIRouter, ctx: _BrowserRouteContext) -> None:
    """Register browser launch, status, viewport, reset, and data-clear routes."""
    backend = ctx.backend

    @router.get("/api/browser/system-info")
    def api_browser_system_info() -> dict[str, Any]:
        return browser_system_info(backend._detect_browsers)

    @router.post("/api/browser/launch")
    def api_browser_launch(request: Request, body: dict[str, Any]) -> dict[str, Any]:
        session_id = str(body.get("session_id") or "").strip()
        if not session_id:
            raise HTTPException(400, "session_id is required")
        session = ctx.ensure_owned_session(
            request,
            session_id,
            headless=bool(body.get("headless", backend.browser_config_state["headless"])),
            project_id=backend._session_project_id(session_id, body),
            profile_id=backend._session_profile_id(session_id, body),
        )
        backend.browser_session_center.update_settings(session, body)
        return {
            "status": "launched",
            "session": backend.browser_session_center.snapshot(session),
        }

    @router.get("/api/browser/session/status")
    def api_browser_session_status(
        request: Request,
        session_id: str = Query(default="default"),
    ) -> dict[str, Any]:
        try:
            session = ctx.owned_session(request, session_id, missing_ok=True)
            snapshot = (
                backend.browser_session_center.snapshot(session)
                if session is not None
                else backend.browser_session_center.missing_snapshot(session_id)
            )
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        return {"exists": session is not None, "session": snapshot}

    @router.get("/api/browser/session/health")
    def api_browser_session_health(
        request: Request,
        session_id: str = Query(default="default"),
        limit: int = Query(default=10, ge=1, le=100),
    ) -> dict[str, Any]:
        try:
            ctx.owned_session(request, session_id, missing_ok=True)
            return backend.browser_session_center.health_report(session_id, limit=limit)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc

    @router.post("/api/browser/session/ensure")
    def api_browser_session_ensure(request: Request, body: dict[str, Any]) -> dict[str, Any]:
        session_id = str(body.get("session_id") or "default").strip()
        session = ctx.ensure_owned_session(
            request,
            session_id,
            headless=body.get("headless") if "headless" in body else None,
            project_id=backend._session_project_id(session_id, body),
            profile_id=backend._session_profile_id(session_id, body),
        )
        backend.browser_session_center.update_settings(session, body)
        return {"status": "ready", "session": backend.browser_session_center.snapshot(session)}

    @router.post("/api/browser/session/viewport")
    def api_browser_session_viewport(request: Request, body: dict[str, Any]) -> dict[str, Any]:
        session_id = str(body.get("session_id") or "default").strip()
        if not session_id:
            raise HTTPException(400, "session_id is required")
        session = ctx.ensure_owned_session(
            request,
            session_id,
            headless=body.get("headless") if "headless" in body else None,
            project_id=backend._session_project_id(session_id, body),
            profile_id=backend._session_profile_id(session_id, body),
        )
        backend.browser_session_center.update_settings(
            session,
            {
                "viewport_width": body.get("width", body.get("viewport_width")),
                "viewport_height": body.get("height", body.get("viewport_height")),
            },
        )
        width, height = backend._session_viewport(session)
        page = session.get("page")
        if page is not None:
            try:
                page.set_viewport_size({"width": width, "height": height})
            except backend._browser_runtime_errors() as exc:
                backend._record_browser_action(
                    session,
                    "viewport",
                    f"{width}x{height}",
                    status="failed",
                    error=str(exc),
                    metadata={"width": width, "height": height},
                )
                raise HTTPException(500, f"browser viewport update failed: {exc}") from exc
        backend._record_browser_action(
            session,
            "viewport",
            f"{width}x{height}",
            metadata={"width": width, "height": height},
        )
        return {"ok": True, "session": backend.browser_session_center.snapshot(session)}

    @router.post("/api/browser/session/reset")
    def api_browser_session_reset(request: Request, body: dict[str, Any]) -> dict[str, Any]:
        session_id = str(body.get("session_id") or "default").strip()
        if not session_id:
            raise HTTPException(400, "session_id is required")
        ctx.owned_session(request, session_id, missing_ok=True)
        session = backend.browser_session_center.pop(session_id)
        if session is not None:
            backend._close_real_browser_session(session)
        if bool(body.get("relaunch", False)):
            session = ctx.ensure_owned_session(
                request,
                session_id,
                headless=body.get("headless") if "headless" in body else None,
                project_id=backend._session_project_id(session_id, body),
                profile_id=backend._session_profile_id(session_id, body),
            )
            backend.browser_session_center.update_settings(session, body)
            return {
                "ok": True,
                "status": "ready",
                "session": backend.browser_session_center.snapshot(session),
            }
        return {
            "ok": True,
            "status": "closed",
            "session": backend.browser_session_center.missing_snapshot(session_id),
        }

    @router.post("/api/browser/data/clear")
    def api_browser_data_clear(request: Request) -> dict[str, Any]:
        principal = ctx.principal(request)
        sessions = list(backend.browser_sessions.items())
        if ctx.require_auth:
            sessions = [
                (session_id, session)
                for session_id, session in sessions
                if principal is not None and session.get("owner_actor_id") == principal.actor_id
            ]
        profile_root = Path("data/browser_sessions/profiles").resolve()
        profile_dirs: set[Path] = set()
        for session_id, _session in sessions:
            removed = backend.browser_session_center.pop(session_id)
            if removed is None:
                continue
            backend._close_real_browser_session(removed)
            raw_profile_dir = str(removed.get("profile_dir") or "").strip()
            if raw_profile_dir:
                profile_dirs.add(Path(raw_profile_dir).resolve())
        if not ctx.require_auth and profile_root.exists():
            profile_dirs.update(path.resolve() for path in profile_root.iterdir())
        removed_profiles = 0
        for profile_dir in profile_dirs:
            if profile_dir == profile_root or profile_root not in profile_dir.parents:
                continue
            if not profile_dir.exists() or not profile_dir.is_dir():
                continue
            shutil.rmtree(profile_dir)
            removed_profiles += 1
        return {
            "ok": True,
            "closed_sessions": len(sessions),
            "removed_profiles": removed_profiles,
        }


def register_browser_session_interaction_routes(
    router: APIRouter, ctx: _BrowserRouteContext
) -> None:
    """Register browser navigate, action, screenshot, page-info, and extract routes."""
    backend = ctx.backend

    @router.post("/api/browser/navigate")
    def api_browser_navigate(request: Request, body: dict[str, Any]) -> dict[str, Any]:
        session_id = str(body.get("session_id") or "").strip()
        url = str(body.get("url") or "").strip()
        if not session_id:
            raise HTTPException(400, "session_id is required")
        if not url:
            raise HTTPException(400, "url is required")
        session = ctx.ensure_owned_session(
            request,
            session_id,
            project_id=backend._session_project_id(session_id, body),
            profile_id=backend._session_profile_id(session_id, body),
        )
        return backend._navigate_browser_session(session, url)

    @router.post("/api/browser/action")
    def api_browser_action(request: Request, body: dict[str, Any]) -> dict[str, Any]:
        session_id = str(body.get("session_id") or "").strip()
        action = str(body.get("action") or "").strip()
        if not session_id:
            raise HTTPException(400, "session_id is required")
        if not action:
            raise HTTPException(400, "action is required")
        session = ctx.owned_session(request, session_id)
        assert session is not None
        if action == "back":
            return backend._move_browser_history(session, -1)
        if action == "forward":
            return backend._move_browser_history(session, 1)
        if action == "reload":
            return backend._reload_browser_session(session)
        if backend._ensure_real_browser_session(session):
            page = session.get("page")
            if page is not None:
                try:
                    immediate = _execute_page_action(backend, page, session, action, body)
                    if immediate is not None:
                        return immediate
                    session["current_url"] = page.url
                    session["current_title"] = page.title()
                    backend._record_browser_action(session, action, _action_detail(action, body))
                    return {
                        "ok": True,
                        "url": str(session.get("current_url") or ""),
                        "title": str(session.get("current_title") or ""),
                    }
                except HTTPException:
                    raise
                except backend._browser_runtime_errors() as exc:
                    backend._record_browser_action(
                        session,
                        action,
                        str(body.get("selector") or body.get("text") or body.get("y") or action),
                        status="failed",
                        error=str(exc),
                    )
                    raise HTTPException(
                        status_code=500,
                        detail={
                            "error": f"browser action failed: {exc}",
                            "replay_evidence": backend._browser_replay_evidence(
                                session_id, session
                            ),
                        },
                    ) from exc
        detail = str(
            body.get("selector")
            or body.get("text")
            or (
                f"{body.get('x')},{body.get('y')}"
                if body.get("x") is not None and body.get("y") is not None
                else action
            )
        )
        backend._record_browser_action(session, action, detail)
        return {
            "ok": True,
            "url": str(session.get("current_url") or ""),
            "title": str(session.get("current_title") or ""),
        }

    @router.get("/api/browser/screenshot/base64")
    def api_browser_screenshot_base64(request: Request, session_id: str) -> dict[str, Any]:
        session = ctx.owned_session(request, session_id)
        assert session is not None
        backend._record_browser_action(session, "screenshot", str(session.get("current_url") or ""))
        return backend._browser_screenshot_payload(session)

    @router.get("/api/browser/page-info")
    def api_browser_page_info(request: Request, session_id: str) -> dict[str, Any]:
        session = ctx.owned_session(request, session_id)
        assert session is not None
        return {
            "url": str(session.get("current_url") or ""),
            "title": str(session.get("current_title") or ""),
        }

    @router.get("/api/browser/extract-text")
    def api_browser_extract_text(request: Request, session_id: str) -> dict[str, Any]:
        session = ctx.owned_session(request, session_id)
        assert session is not None
        url = str(session.get("current_url") or "")
        title = str(session.get("current_title") or "")
        text = ""
        if backend._ensure_real_browser_session(session):
            page = session.get("page")
            if page is not None:
                try:
                    url = page.url
                    title = page.title()
                    text = page.locator("body").inner_text(timeout=5_000)
                    session["current_url"] = url
                    session["current_title"] = title
                except backend._browser_runtime_errors():
                    text = ""
        if not text and url:
            try:
                from runtime.safety.auth.url_guard import safe_urlopen

                raw, _headers = safe_urlopen(
                    url, timeout=8.0, read_cap_bytes=256_000, allow_private=False
                )
                html_text = raw.decode("utf-8", errors="replace")
                text = re.sub(r"(?is)<(script|style)[^>]*>.*?</\1>", " ", html_text)
                text = re.sub(r"(?s)<[^>]+>", " ", text)
                text = html.unescape(re.sub(r"\s+", " ", text)).strip()
            except (ValueError, urllib.error.URLError, TimeoutError, OSError):
                text = ""
        backend._record_browser_action(session, "extract", url)
        max_chars = 20_000
        return {
            "url": url,
            "title": title,
            "text": text[:max_chars],
            "truncated": len(text) > max_chars,
            "textLength": len(text),
        }


def register_browser_session_inspection_routes(
    router: APIRouter, ctx: _BrowserRouteContext
) -> None:
    """Register browser session listing, action log, replay case, and close routes."""
    backend = ctx.backend

    @router.get("/api/browser/sessions")
    def api_browser_sessions(request: Request) -> dict[str, Any]:
        principal = ctx.principal(request)
        visible_sessions: Any = backend.browser_sessions.values()
        if ctx.require_auth:
            visible_sessions = [
                session
                for session in visible_sessions
                if principal is not None and session.get("owner_actor_id") == principal.actor_id
            ]
        sessions = [
            backend.browser_session_center.snapshot(session) for session in visible_sessions
        ]
        sessions.sort(key=lambda item: item["last_activity"], reverse=True)
        return {"sessions": sessions, "count": len(sessions)}

    @router.get("/api/browser/action-log")
    def api_browser_action_log(
        request: Request,
        session_id: str,
        limit: int = Query(default=50, ge=1, le=500),
    ) -> dict[str, Any]:
        session = ctx.owned_session(request, session_id)
        assert session is not None
        actions = list(session.get("actions", []))[-limit:]
        return {"actions": actions}

    @router.get("/api/browser/session/replay-case")
    def api_browser_session_replay_case(
        request: Request,
        session_id: str,
        limit: int = Query(default=100, ge=1, le=500),
    ) -> dict[str, Any]:
        session = ctx.owned_session(request, session_id)
        assert session is not None
        actions = list(session.get("actions", []))[-limit:]
        health = backend.browser_session_center.health_report(session_id, limit=min(limit, 100))
        identity = browser_session_replay_identity(
            session_id=session_id,
            actions=[action for action in actions if isinstance(action, dict)],
            health=health,
        )
        return {
            "schema": "echo.browser_session_replay_case.v1",
            "case_id": identity["case_id"],
            "fingerprint": identity["fingerprint"],
            "session_id": session_id,
            "replay_ready": bool(actions),
            "health": health,
            "session": backend.browser_session_center.snapshot(session),
            "actions": actions,
            "action_count": len(actions),
            "last_action": actions[-1] if actions else None,
        }

    @router.post("/api/browser/session/replay-case/queue")
    def api_browser_session_replay_case_queue(
        request: Request,
        body: dict[str, Any],
    ) -> dict[str, Any]:
        session_id = str(body.get("session_id") or "default").strip()
        if not session_id:
            raise HTTPException(400, "session_id is required")
        limit = max(1, min(500, int(body.get("limit") or 100)))
        replay_case = api_browser_session_replay_case(
            request=request, session_id=session_id, limit=limit
        )
        if not replay_case.get("replay_ready"):
            raise HTTPException(409, "browser replay case has no actions to review")
        queued = backend._queue_browser_replay_case(
            replay_case,
            reason=str(body.get("reason") or ""),
            priority=str(body.get("priority") or ""),
        )
        return {
            "ok": True,
            "schema": "echo.browser_session_replay_case_queue.v1",
            "replay_case": replay_case,
            "queue": queued,
        }

    @router.post("/api/browser/close")
    def api_browser_close(request: Request, body: dict[str, Any]) -> dict[str, Any]:
        session_id = str(body.get("session_id") or "").strip()
        if not session_id:
            raise HTTPException(400, "session_id is required")
        ctx.owned_session(request, session_id, missing_ok=True)
        session = backend.browser_session_center.pop(session_id)
        if session is not None:
            backend._close_real_browser_session(session)
        return {"ok": True}
