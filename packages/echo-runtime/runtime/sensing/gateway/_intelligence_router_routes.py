"""Route registration helpers extracted from intelligence_router.py."""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request


def register_subscription_routes(
    router: APIRouter,
    *,
    path: Path,
    auth: Any,
    read_store: Any,
    write_store: Any,
    draft_subscription_fn: Any,
) -> None:
    @router.get("/api/intelligence/subscriptions")
    def list_subscriptions(request: Request) -> dict[str, Any]:
        auth(
            request
        )  # AUTH-OK: actor-agnostic; _auth requires operator for shared reports and subscriptions
        data = read_store(path)
        return {"subscriptions": data["subscriptions"]}

    @router.post("/api/intelligence/subscriptions/draft")
    def draft_subscription(
        request: Request,
        body: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        auth(
            request
        )  # AUTH-OK: actor-agnostic; _auth requires operator for shared reports and subscriptions
        payload = body or {}
        goal = str(payload.get("goal") or "").strip()
        if not goal:
            raise HTTPException(status_code=400, detail="goal is required")
        return {"draft": draft_subscription_fn(goal)}

    @router.post("/api/intelligence/subscriptions")
    def create_subscription(
        request: Request,
        body: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        auth(
            request
        )  # AUTH-OK: actor-agnostic; _auth requires operator for shared reports and subscriptions
        payload = body or {}
        topic = str(payload.get("topic") or "").strip()
        if not topic:
            raise HTTPException(status_code=400, detail="topic is required")

        keywords = payload.get("keywords")
        if not isinstance(keywords, list) or not keywords:
            keywords = [topic]

        subscription = {
            "id": f"sub_{uuid4().hex[:12]}",
            "topic": topic,
            "display_name": str(payload.get("display_name") or topic).strip() or topic,
            "keywords": [str(item).strip() for item in keywords if str(item).strip()],
            "enabled": bool(payload.get("enabled", True)),
            "last_run": None,
            "created_at": datetime.now(UTC).isoformat(),
            "cadence": str(payload.get("cadence") or "每天").strip() or "每天",
            "schedule_time": str(payload.get("schedule_time") or "00:00").strip() or "00:00",
            "schedule_day": str(payload.get("schedule_day") or "1").strip() or "1",
            "timezone": str(payload.get("timezone") or "Asia/Shanghai").strip() or "Asia/Shanghai",
            "instructions": str(payload.get("instructions") or "").strip(),
            "sources": payload.get("sources")
            if isinstance(payload.get("sources"), list)
            else ["web", "news"],
        }

        data = read_store(path)
        existing = {str(item.get("topic", "")).strip().lower() for item in data["subscriptions"]}
        if topic.lower() in existing:
            raise HTTPException(status_code=409, detail="subscription already exists")

        data["subscriptions"].insert(0, subscription)
        write_store(path, data)
        return subscription

    @router.patch("/api/intelligence/subscriptions/{sub_id}")
    def update_subscription(
        request: Request,
        sub_id: str,
        body: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        auth(
            request
        )  # AUTH-OK: actor-agnostic; _auth requires operator for shared reports and subscriptions
        payload = body or {}
        data = read_store(path)
        for item in data["subscriptions"]:
            if item.get("id") != sub_id:
                continue
            if "enabled" in payload:
                item["enabled"] = bool(payload["enabled"])
            if "display_name" in payload:
                item["display_name"] = str(payload["display_name"]).strip() or item["display_name"]
            if "keywords" in payload and isinstance(payload["keywords"], list):
                item["keywords"] = [
                    str(keyword).strip() for keyword in payload["keywords"] if str(keyword).strip()
                ]
            if "cadence" in payload:
                item["cadence"] = str(payload["cadence"]).strip() or item.get("cadence", "每天")
            if "schedule_time" in payload:
                item["schedule_time"] = str(payload["schedule_time"]).strip() or item.get(
                    "schedule_time", "09:00"
                )
            if "schedule_day" in payload:
                item["schedule_day"] = str(payload["schedule_day"]).strip() or item.get(
                    "schedule_day", "1"
                )
            if "timezone" in payload:
                item["timezone"] = str(payload["timezone"]).strip() or item.get(
                    "timezone", "Asia/Shanghai"
                )
            if "instructions" in payload:
                item["instructions"] = str(payload["instructions"]).strip()
            if "sources" in payload and isinstance(payload["sources"], list):
                item["sources"] = [
                    str(source).strip() for source in payload["sources"] if str(source).strip()
                ]
            write_store(path, data)
            return item
        raise HTTPException(status_code=404, detail="subscription not found")

    @router.delete("/api/intelligence/subscriptions/{sub_id}")
    def delete_subscription(request: Request, sub_id: str) -> dict[str, Any]:
        auth(
            request
        )  # AUTH-OK: actor-agnostic; _auth requires operator for shared reports and subscriptions
        data = read_store(path)
        before = len(data["subscriptions"])
        data["subscriptions"] = [item for item in data["subscriptions"] if item.get("id") != sub_id]
        if len(data["subscriptions"]) == before:
            raise HTTPException(status_code=404, detail="subscription not found")
        write_store(path, data)
        return {"ok": True, "id": sub_id}


def register_report_and_run_routes(
    router: APIRouter,
    *,
    path: Path,
    auth: Any,
    read_store: Any,
    write_store: Any,
    run_subscription_fn: Any,
    remember_report_fn: Any,
    run_enabled_fn: Any,
    search_fn: Any,
    fetch_fn: Any,
    remember_reports: bool,
) -> None:
    @router.post("/api/intelligence/subscriptions/{sub_id}/run")
    def run_subscription(
        request: Request,
        sub_id: str,
        body: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        auth(
            request
        )  # AUTH-OK: actor-agnostic; _auth requires operator for shared reports and subscriptions
        data = read_store(path)
        subscription = next(
            (item for item in data["subscriptions"] if item.get("id") == sub_id),
            None,
        )
        if subscription is None:
            raise HTTPException(status_code=404, detail="subscription not found")
        report = run_subscription_fn(
            subscription,
            search_fn=search_fn,
            fetch_fn=fetch_fn,
            max_results_per_query=int((body or {}).get("max_results_per_query") or 5),
        )
        report["memory_written"] = remember_report_fn(report) if remember_reports else False
        subscription["last_run"] = report["created_at"]
        data["reports"] = [report, *data["reports"]][:200]
        write_store(path, data)
        return {"ok": True, "subscription": subscription, "report": report}

    @router.post("/api/intelligence/run")
    def run_enabled_subscriptions(
        request: Request,
        body: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        auth(
            request
        )  # AUTH-OK: actor-agnostic; _auth requires operator for shared reports and subscriptions
        payload = body or {}
        return run_enabled_fn(
            path,
            search_fn=search_fn,
            fetch_fn=fetch_fn,
            remember_reports=remember_reports,
            include_disabled=bool(payload.get("include_disabled", False)),
            due_only=bool(payload.get("due_only", False)),
            max_subscriptions=int(payload.get("max_subscriptions") or 10),
            max_results_per_query=int(payload.get("max_results_per_query") or 5),
        )

    @router.get("/api/intelligence/reports")
    def list_reports(request: Request, topic: str | None = None) -> dict[str, Any]:
        auth(
            request
        )  # AUTH-OK: actor-agnostic; _auth requires operator for shared reports and subscriptions
        data = read_store(path)
        reports = data["reports"]
        if topic:
            reports = [item for item in reports if item.get("topic") == topic]
        return {"reports": reports}

    @router.get("/api/intelligence/reports/{report_id}")
    def get_report(request: Request, report_id: str) -> dict[str, Any]:
        auth(
            request
        )  # AUTH-OK: actor-agnostic; _auth requires operator for shared reports and subscriptions
        data = read_store(path)
        for report in data["reports"]:
            if report.get("id") == report_id:
                return report
        raise HTTPException(status_code=404, detail="report not found")
