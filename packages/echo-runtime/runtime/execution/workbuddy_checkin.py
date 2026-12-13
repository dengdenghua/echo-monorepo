"""Buddy station check-in using the account's existing first-party web session."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any

STATION_ZONE = timezone(timedelta(hours=8))
ALLOWED_ORIGINS = {"https://www.workbuddy.cn", "https://www.codebuddy.cn"}


def station_day() -> str:
    return datetime.now(STATION_ZONE).date().isoformat()


def _post(request: Any, origin: str, action: str) -> dict | None:
    from playwright.sync_api import Error

    if origin not in ALLOWED_ORIGINS:
        return None
    try:
        response = request.post(
            f"{origin}/v2/billing/meter/{action}",
            data={},
            timeout=8_000,
            max_redirects=0,
        )
        try:
            if not response.ok:
                return None
            payload = response.json()
            if (
                isinstance(payload, dict)
                and type(payload.get("code")) is int
                and payload["code"] == 0
            ):
                data = payload.get("data")
                return data if isinstance(data, dict) else None
        finally:
            response.dispose()
    except (Error, ValueError):
        return None
    return None


def daily_status(request: Any, origin: str) -> dict | None:
    day = station_day()
    data = _post(request, origin, "checkin-activity-status")
    if not data or day != station_day():
        return None
    if data.get("active") is False:
        return {"state": "inactive", "date": day}
    amount, checked = data.get("daily_credit"), data.get("today_checked_in")
    if (
        data.get("active") is not True
        or type(checked) is not bool
        or type(amount) is not int
        or amount <= 0
    ):
        return None
    return {"state": "claimed" if checked else "available", "amount": amount, "date": day}


def claim_daily(request: Any, origin: str, selected_day: str) -> tuple[dict | None, str]:
    daily = daily_status(request, origin)
    if daily is None:
        return None, "unconfirmed"
    if (
        daily["state"] != "available"
        or daily["date"] != selected_day
        or station_day() != selected_day
    ):
        return daily, "no_longer_available"
    receipt = _post(request, origin, "daily-checkin")
    current = daily_status(request, origin)
    if (
        receipt is not None
        and receipt.get("credit_delayed") is not True
        and type(receipt.get("credit")) is int
        and receipt["credit"] > 0
        and current
        and current["date"] == selected_day
        and current["state"] == "claimed"
    ):
        return current, "claimed"
    return current, "unconfirmed"
