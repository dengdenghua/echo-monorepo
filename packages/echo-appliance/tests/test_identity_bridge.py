"""Tests for appliance NAS account & TV profile bridge to Echo Identity."""

from __future__ import annotations

import sys
from pathlib import Path

_RUNTIME_ROOT = Path(__file__).resolve().parents[2] / "echo-runtime"
if str(_RUNTIME_ROOT) not in sys.path:
    sys.path.insert(0, str(_RUNTIME_ROOT))

from appliance.identity_bridge import (  # noqa: E402
    resolve_tv_profile_context,
    sync_nas_account_binding,
)
from runtime.identity import EchoIdentityStore  # noqa: E402


def test_nas_account_binds_to_existing_portable_identity(tmp_path: Path) -> None:
    store = EchoIdentityStore(tmp_path / "identity.db")
    person = store.upsert_person(
        person_id="person_denghua",
        display_name="Denghua",
        handle="denghua",
        role_type="adult",
    )
    ctx = sync_nas_account_binding(
        store,
        nas_username="denghua_nas",
        display_name="Denghua NAS",
        person_id=person.person_id,
        household_space_id="space_home_1",
        role="admin",
    )
    assert ctx.person.person_id == "person_denghua"
    assert "space_home_1" in ctx.active_space_ids
    assert any(b.binding_type == "nas_account" and b.external_id == "denghua_nas" for b in ctx.bindings)

    # Re-syncing the same NAS account is idempotent and keeps the same EchoPerson.
    ctx2 = sync_nas_account_binding(
        store,
        nas_username="denghua_nas",
        household_space_id="space_home_1",
    )
    assert ctx2.person.person_id == "person_denghua"
    assert len(store.list_persons()) == 1


def test_tv_profile_resolves_to_big_screen_viewer_and_kids_role(tmp_path: Path) -> None:
    store = EchoIdentityStore(tmp_path / "tv_identity.db")
    assert resolve_tv_profile_context(store, profile_id="kids", auto_create=False) is None

    kids = resolve_tv_profile_context(
        store,
        profile_id="kids",
        display_name="Kids Room",
        household_space_id="space_home_tv",
        auto_create=True,
    )
    assert kids is not None
    assert kids["big_screen"] is True
    assert kids["kids_filter"] is True
    assert kids["identity"].person.role_type == "child"
    assert kids["viewer"].surface == "big_screen"
    assert "space_home_tv" in kids["viewer"].space_ids

    elder = resolve_tv_profile_context(
        store,
        profile_id="elder",
        display_name="Grandparents",
        household_space_id="space_home_tv",
        auto_create=True,
    )
    assert elder is not None
    assert elder["kids_filter"] is False
    assert elder["identity"].person.role_type == "elder"
    assert elder["viewer"].surface == "big_screen"
