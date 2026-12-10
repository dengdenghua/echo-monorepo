import asyncio
import sys
from types import SimpleNamespace

import pytest

from runtime.execution import codebuddy_credits as portal
from runtime.execution import codebuddy_rewards as rewards
from runtime.safety.auth.scope import TenantScope


@pytest.mark.parametrize(
    ("payload", "expected"),
    [
        ({"data": {"TotalCredits": 0}}, 0),
        ({"code": 0, "data": {"TotalCredits": "34.75"}}, 34.75),
        ({"code": 10085, "data": {"TotalCredits": 12}}, None),
        ({"data": {"TotalCredits": False}}, None),
        ({"data": {"TotalCredits": -1}}, None),
        ({"data": {"TotalCredits": "NaN"}}, None),
        ({"data": {"TotalCredits": None}}, None),
        ({"data": {}}, None),
    ],
)
def test_official_balance(payload, expected):
    assert portal._balance(payload) == expected


@pytest.mark.asyncio
async def test_connection_is_scoped_and_refreshes_after_restart(tmp_path, monkeypatch):
    monkeypatch.setattr(portal, "app_paths", lambda: SimpleNamespace(data_dir=tmp_path))
    calls = []
    replies = iter([("ready", 0.0), ("ready", 42.5), ("sign_in", None)])

    def visit(folder, interactive, stop, claim_id):
        folder.mkdir(parents=True, exist_ok=True)
        calls.append(interactive)
        status, amount = next(replies)
        return {"status": status, "balance": amount}

    monkeypatch.setattr(portal, "_read_portal", visit)
    owner = TenantScope("a", "user")
    other = TenantScope("b", "user")
    service = portal.CodeBuddyCredits()
    detached = {
        "status": "sign_in",
        "balance": None,
        "rewards": None,
        "rewards_login_required": False,
        "claim_result": None,
    }
    assert service.status(owner) == detached
    assert service.status(owner, connect=True)["status"] == "connecting"
    assert service.status(owner, connect=True)["status"] == "connecting"
    await asyncio.gather(*(s.task for s in service._sessions.values() if s.task))
    assert service.status(owner) == {**detached, "status": "ready", "balance": 0.0}
    assert service.status(other) == detached
    await service.close()

    restarted = portal.CodeBuddyCredits()
    assert restarted.status(owner)["status"] == "loading"
    await asyncio.gather(*(s.task for s in restarted._sessions.values() if s.task))
    assert restarted.status(owner) == {**detached, "status": "ready", "balance": 42.5}
    assert restarted.status(owner, refresh=True) == {
        **detached,
        "status": "loading",
        "balance": None,
    }
    await asyncio.gather(*(s.task for s in restarted._sessions.values() if s.task))
    assert restarted.status(owner) == detached
    assert calls == [True, False, False]
    await restarted.close()


@pytest.mark.asyncio
async def test_claim_requires_a_current_offer_and_concurrent_clicks_share_one_request(
    tmp_path, monkeypatch
):
    monkeypatch.setattr(portal, "app_paths", lambda: SimpleNamespace(data_dir=tmp_path))
    calls = []
    offer = {"id": "completed_a", "title": "Completed task", "credits": 50}

    def visit(folder, interactive, stop, claim_id):
        folder.mkdir(parents=True, exist_ok=True)
        calls.append(claim_id)
        if claim_id:
            return {"status": "ready", "balance": 44, "rewards": [], "claim_result": "claimed"}
        return {"status": "ready", "balance": 0, "rewards": [offer]}

    monkeypatch.setattr(portal, "_read_portal", visit)
    owner = TenantScope("tenant", "member")
    service = portal.CodeBuddyCredits()
    service.status(owner, connect=True)
    await asyncio.gather(*(s.task for s in service._sessions.values() if s.task))
    assert (
        service.status(TenantScope("tenant", "other"), claim_id=offer["id"])["claim_result"]
        == "no_longer_available"
    )
    for _ in range(2):
        assert service.status(owner, claim_id=offer["id"])["status"] == "claiming"
    with pytest.raises(portal.CodeBuddyCreditsBusy):
        service.status(owner, claim_id="another_reward")
    await asyncio.gather(*(s.task for s in service._sessions.values() if s.task))
    assert service.status(owner)["balance"] == 44
    assert service.status(owner, claim_id=offer["id"])["claim_result"] == "no_longer_available"
    assert calls == [None, offer["id"]]
    await service.close()


def test_browser_claim_requires_enabled_official_offer_and_receipt():
    """Exercise the browser adapter with isolated portal fixtures and no external traffic."""
    pw = pytest.importorskip("playwright.sync_api")
    base = "https://" + rewards.HOST
    task = {
        "task_code": "task_a",
        "title": "Task A",
        "reward_credit": 20,
        "accept_status": "completed",
    }
    tasks = [task, {**task, "task_code": "future", "accept_status": "in_progress"}]
    receipt = {"code": 20001, "data": None}
    posts = []
    html = """<script>
      fetch('/v2/activity/growth/tasks').then(r=>r.json()).then(() => {
        document.body.innerHTML = `<div class="gs-task-shell-full">
          <button dt-eid="growth_task_action" dt-remark='{"kind":"claim","taskCode":"task_a"}'>领取奖励</button>
          <button dt-eid="growth_task_action" dt-remark='{"kind":"claim","taskCode":"future"}'>领取奖励</button>
        </div>`;
        document.querySelector('button').onclick=()=>fetch('/activity/growth/tasks/task_a/claim',{method:'POST'});
      })
    </script>"""

    def serve(route):
        req = route.request
        if req.url == rewards.TASKS_PAGE:
            route.fulfill(content_type="text/html", body=html)
        elif req.url == base + rewards.TASKS_PATH and req.method == "GET":
            route.fulfill(json={"code": 0, "data": {"tasks": tasks}})
        elif req.url == base + "/activity/growth/tasks/task_a/claim" and req.method == "POST":
            posts.append("task_a")
            route.fulfill(json=receipt)
        else:
            route.abort()

    with pw.sync_playwright() as driver:
        try:
            browser = driver.chromium.launch(
                **({"channel": "msedge"} if sys.platform == "win32" else {})
            )
        except pw.Error as error:
            if (
                "not found" in str(error).lower()
                or "executable doesn't exist" in str(error).lower()
            ):
                pytest.skip("Browser required for the isolated portal fixture")
            raise
        try:
            page = browser.new_page()
            page.route("**/*", serve)
            assert rewards.portal_rewards(page, None) == (
                [{"id": "task_a", "title": "Task A", "credits": 20}],
                None,
            )
            assert rewards.portal_rewards(page, "future")[1] == "no_longer_available"
            assert posts == []
            assert rewards.portal_rewards(page, "task_a")[1] == "unconfirmed"
            receipt.update(code=0, data={"credit": 20})
            assert rewards.portal_rewards(page, "task_a")[1] == "claimed"
            task["accept_status"] = "claimed"
            assert rewards.portal_rewards(page, "task_a") == ([], "no_longer_available")
            assert len(posts) == 2
        finally:
            browser.close()
