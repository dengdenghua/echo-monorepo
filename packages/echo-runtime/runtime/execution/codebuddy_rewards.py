"""Claim a completed credit reward using the same control as the official task page."""

from __future__ import annotations

import json
import re
from typing import Any
from urllib.parse import urlsplit

HOST = "www.workbuddy.cn"
TASKS_PAGE = f"https://{HOST}/profile/growth-center/tasks"
TASKS_PATH = "/v2/activity/growth/tasks"
TASK_CODE = re.compile(r"[A-Za-z0-9_-]{1,128}")


def _response_matches(response: Any, path: str, method: str) -> bool:
    url = urlsplit(response.url)
    return (
        url.scheme == "https"
        and url.netloc == HOST
        and url.path == path
        and response.request.method == method
    )


def _data(response: Any) -> dict | None:
    if not response.ok:
        return None
    payload = response.json()
    if isinstance(payload, dict) and type(payload.get("code")) is int and payload["code"] == 0:
        data = payload.get("data")
        return data if isinstance(data, dict) else None
    return None


def _eligible(tasks: list) -> dict[str, dict]:
    offers = {}
    for task in tasks:
        if not isinstance(task, dict):
            continue
        code, title, amount = task.get("task_code"), task.get("title"), task.get("reward_credit")
        if (
            isinstance(code, str)
            and TASK_CODE.fullmatch(code)
            and code != "first_buddy"
            and isinstance(title, str)
            and title.strip()
            and type(amount) is int
            and amount > 0
            and task.get("accept_status") == "completed"
            and task.get("has_reward", True) is True
            and not task.get("locked")
        ):
            offers[code] = {"id": code, "title": title, "credits": amount}
    return offers


def portal_rewards(page: Any, claim_id: str | None) -> tuple[list[dict] | None, str | None]:
    """A missing or failed task list is unknown. Reads never click a control."""
    from playwright.sync_api import Error

    result = "unconfirmed" if claim_id else None
    try:
        with page.expect_response(
            lambda r: _response_matches(r, TASKS_PATH, "GET"), timeout=12_000
        ) as listing:
            page.goto(TASKS_PAGE, wait_until="commit", timeout=15_000)
        data = _data(listing.value)
        if data is None or not isinstance(data.get("tasks"), list):
            return None, result
        offers = _eligible(data["tasks"])
        shell = page.locator(".gs-task-shell-full")
        shell.wait_for(timeout=12_000)
        if urlsplit(page.url)._replace(query="", fragment="").geturl() != TASKS_PAGE:
            return None, result
        available = []
        for button in shell.locator('button[dt-eid="growth_task_action"]:enabled').all():
            raw_marker = button.get_attribute("dt-remark") or "{}"
            marker = json.loads(raw_marker)
            code = marker.get("taskCode")
            if marker.get("kind") != "claim" or code not in offers or not button.is_visible():
                continue
            available.append(offers[code])
            if claim_id == code:
                path = f"/activity/growth/tasks/{code}/claim"
                with page.expect_response(
                    lambda r, expected=path: _response_matches(r, expected, "POST"), timeout=12_000
                ) as receipt:
                    # Reordering a task list must never redirect a click to its neighbour.
                    target = shell.locator(
                        'button[dt-eid="growth_task_action"]:enabled'
                        f"[dt-remark={json.dumps(raw_marker, ensure_ascii=False)}]"
                    )
                    target.click(timeout=5_000)
                if _data(receipt.value) is not None:
                    return None, "claimed"
                return None, result
        return available, ("no_longer_available" if claim_id else None)
    except (Error, ValueError, TypeError, AttributeError):
        return None, result
