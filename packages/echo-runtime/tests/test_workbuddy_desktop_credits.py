import asyncio
from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from runtime.execution import codebuddy_credits as portal
from runtime.execution import workbuddy_desktop_balance as native
from runtime.execution import workbuddy_desktop_credits as desktop
from runtime.safety.auth.scope import TenantScope


@pytest.mark.asyncio
async def test_only_bound_actor_reads_visible_balance_and_restart_keeps_observation(
    tmp_path, monkeypatch
):
    owner = TenantScope("tenant", "a")
    other = TenantScope("tenant", "b")

    def paths():
        return SimpleNamespace(data_dir=tmp_path)

    monkeypatch.setattr(portal, "app_paths", paths)
    monkeypatch.setattr(desktop, "app_paths", paths)
    monkeypatch.setattr(desktop, "sys", SimpleNamespace(platform="win32"))
    today = desktop.station_day()
    visible = {
        "account_name": "W",
        "balance": 628.25,
        "daily": {"state": "claimed", "amount": 100, "date": today},
    }
    probe = Mock(side_effect=[visible, None, {"account_name": "Other", "balance": 10}])
    monkeypatch.setattr(native, "read_desktop_balance", probe)
    service = portal.CodeBuddyCredits()
    assert (await service.read(other, refresh=True))["balance"] is None
    assert not probe.called
    fresh = await service.read(owner, refresh=True, shell_owner=True)
    assert fresh["source"] == "workbuddy_desktop"
    assert fresh["balance"] == 628.25
    assert fresh["daily"]["amount"] == 100
    assert probe.call_args.kwargs == {"open_menu": True}
    assert (await service.read(owner)) == fresh
    assert probe.call_count == 1
    assert service.status(owner, claim_id=f"daily:{today}")["claim_result"] == "no_longer_available"
    await service.close()

    restarted = portal.CodeBuddyCredits()
    assert (await restarted.read(other))["balance"] is None
    assert (await restarted.read(owner)) == fresh
    assert probe.call_args.kwargs == {"open_menu": False}
    await restarted.close()

    changed = portal.CodeBuddyCredits()
    assert (await changed.read(owner))["balance"] is None
    assert desktop._snapshot(desktop._read(desktop._receipt_path(owner))) is None
    await changed.close()


def test_unseen_and_expired_activity_stay_unknown(tmp_path, monkeypatch):
    path = tmp_path / "bound.json"
    desktop._write(
        path,
        {
            "account_name": "W",
            "balance": 0,
            "observed_at": 1,
            "daily": {"state": "claimed", "amount": 100, "date": "1999-01-01"},
        },
    )
    monkeypatch.setattr(native, "read_desktop_balance", lambda **kwargs: None)
    assert desktop._observe(path, open_menu=True, allow_bind=True, require_fresh=True) is None
    result = desktop._observe(path, open_menu=False, allow_bind=False)
    assert result["balance"] == 0
    assert "daily" not in result


@pytest.mark.asyncio
async def test_linked_portal_refresh_keeps_owners_last_desktop_amount_until_official_read(
    tmp_path, monkeypatch
):
    owner = TenantScope("t", "owner")
    other = TenantScope("t", "other")
    monkeypatch.setattr(portal, "app_paths", lambda: SimpleNamespace(data_dir=tmp_path))
    monkeypatch.setattr(desktop, "app_paths", lambda: SimpleNamespace(data_dir=tmp_path))
    monkeypatch.setattr(desktop, "sys", SimpleNamespace(platform="win32"))
    monkeypatch.setattr(portal, "_read_portal", lambda *args: {"status": "ready", "balance": 71.25})
    for scope in (owner, other):
        folder = portal.tenant_scoped_path(tmp_path / "codebuddy-portal", scope)
        folder.mkdir(parents=True)
        (folder / "connected").touch()
    desktop._write(
        desktop._receipt_path(owner), {"account_name": "W", "balance": 0, "observed_at": 100}
    )
    service = portal.CodeBuddyCredits()
    try:
        loading = await service.read(owner)
        assert loading["status"] == "loading"
        assert loading["balance"] == 0
        assert loading["source"] == "workbuddy_desktop"
        assert loading["observed_at"] == 100
        assert (await service.read(other))["balance"] is None
        await asyncio.gather(*(s.task for s in service._sessions.values() if s.task))
        ready = await service.read(owner)
        assert ready["status"] == "ready"
        assert ready["balance"] == 71.25
        assert "desktop_account" not in ready
    finally:
        await service.close()


@pytest.mark.asyncio
async def test_refresh_of_unreadable_window_keeps_original_timestamp(tmp_path, monkeypatch):
    monkeypatch.setattr(desktop, "app_paths", lambda: SimpleNamespace(data_dir=tmp_path))
    monkeypatch.setattr(desktop, "sys", SimpleNamespace(platform="win32"))
    probe = Mock(return_value=None)
    monkeypatch.setattr(native, "read_desktop_balance", probe)
    owner = TenantScope("t", "owner")
    desktop._write(
        desktop._receipt_path(owner), {"account_name": "W", "balance": 8.1, "observed_at": 100}
    )
    service = desktop.WorkBuddyDesktopCredits()
    for _ in range(2):
        result = await service.read(owner, refresh=True, shell_owner=False)
        assert result["desktop_refresh_unavailable"] is True
        assert result["observed_at"] == 100
        assert result["balance"] == 8.1
    probe.assert_called_once_with(open_menu=True)


def test_new_read_replaces_previous_amount_and_keeps_same_day_claim(tmp_path, monkeypatch):
    path = tmp_path / "balance.json"
    daily = {"state": "claimed", "amount": 100, "date": desktop.station_day()}
    desktop._write(path, {"account_name": "W", "balance": 82.3, "observed_at": 1, "daily": daily})
    monkeypatch.setattr(
        native, "read_desktop_balance", lambda **kw: {"account_name": "W", "balance": 0}
    )
    result = desktop._observe(path, open_menu=True, allow_bind=False)
    assert result["balance"] == 0
    assert result["observed_at"] > 1
    assert result["daily"] == daily
    assert "desktop_refresh_unavailable" not in result
