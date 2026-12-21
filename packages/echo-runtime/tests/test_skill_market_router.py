from __future__ import annotations

import base64
import io
import json
import zipfile
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.platform.plugins.skill_market import SkillMarket
from runtime.safety.auth import Identity, IdentityStore
from runtime.sensing.gateway.skill_market_router import create_skill_market_router


class _FakeSkillMarket:
    def list_installed(self):
        return []


def _make_zip_b64(entries: dict[str, bytes | str], *, symlink_entry: str | None = None) -> str:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for name, data in entries.items():
            zf.writestr(name, data)
        if symlink_entry is not None:
            info = zipfile.ZipInfo(symlink_entry)
            info.external_attr = 0o120777 << 16
            zf.writestr(info, "/etc/passwd")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def test_skill_market_router_requires_auth_when_enabled() -> None:
    store = IdentityStore()
    store.add(Identity(actor_id="alice"), api_key_plaintext="sk-alice")
    app = FastAPI()
    app.include_router(
        create_skill_market_router(
            skill_market=_FakeSkillMarket(),
            identity_store=store,
            require_auth=True,
        )
    )
    client = TestClient(app)

    assert client.get("/api/skills/market/installed").status_code == 401
    assert (
        client.get(
            "/api/skills/market/installed",
            headers={"Authorization": "Bearer sk-alice"},
        ).status_code
        == 200
    )


def test_skill_market_import_archive_installs_overwrites_and_blocks_unsafe_zips(
    tmp_path: Path,
) -> None:
    store = IdentityStore()
    store.add(Identity(actor_id="member", roles=("member",)), api_key_plaintext="sk-member")
    store.add(Identity(actor_id="admin", roles=("admin",)), api_key_plaintext="sk-admin")
    market = SkillMarket(skills_dir=tmp_path / "skills", use_remote=False)
    app = FastAPI()
    app.include_router(
        create_skill_market_router(
            skill_market=market,
            identity_store=store,
            require_auth=True,
        )
    )
    client = TestClient(app)

    valid_zip = _make_zip_b64(
        {
            "living-room-weather/SKILL.md": (
                "---\n"
                "name: living-room-weather\n"
                "version: 1.0.0\n"
                "description: Living room weather briefing\n"
                "---\n\n# Weather\n"
            ),
        }
    )

    # Non-admin user is rejected
    forbidden = client.post(
        "/api/skills/market/import-archive",
        headers={"Authorization": "Bearer sk-member"},
        json={"filename": "living-room-weather.zip", "content_base64": valid_zip},
    )
    assert forbidden.status_code == 403

    # Admin installs successfully
    installed = client.post(
        "/api/skills/market/import-archive",
        headers={"Authorization": "Bearer sk-admin"},
        json={"filename": "living-room-weather.zip", "content_base64": valid_zip},
    )
    assert installed.status_code == 200
    assert installed.json()["status"] == "installed"
    assert installed.json()["name"] == "living-room-weather"
    assert (tmp_path / "skills" / "living-room-weather" / "SKILL.md").is_file()
    meta = json.loads(
        (tmp_path / "skills" / "living-room-weather" / "meta.json").read_text(encoding="utf-8")
    )
    assert meta["version"] == "1.0.0"

    # Re-importing without overwrite returns already_installed
    duplicate = client.post(
        "/api/skills/market/import-archive",
        headers={"Authorization": "Bearer sk-admin"},
        json={"filename": "living-room-weather.zip", "content_base64": valid_zip},
    )
    assert duplicate.status_code == 200
    assert duplicate.json()["status"] == "already_installed"

    # Re-importing with overwrite updates cleanly
    updated_zip = _make_zip_b64(
        {
            "SKILL.md": "# Weather v2\n",
            "meta.json": json.dumps({"name": "living-room-weather", "version": "1.1.0"}),
        }
    )
    updated = client.post(
        "/api/skills/market/import-archive",
        headers={"Authorization": "Bearer sk-admin"},
        json={
            "filename": "living-room-weather.zip",
            "content_base64": updated_zip,
            "overwrite": True,
        },
    )
    assert updated.status_code == 200
    assert updated.json()["status"] == "updated"
    assert updated.json()["version"] == "1.1.0"

    # Zip-Slip traversal is rejected
    traversal_zip = _make_zip_b64({"../evil/SKILL.md": "# Evil\n"})
    assert (
        client.post(
            "/api/skills/market/import-archive",
            headers={"Authorization": "Bearer sk-admin"},
            json={"filename": "evil.zip", "content_base64": traversal_zip},
        ).status_code
        == 400
    )

    # Symlink entry is rejected
    symlink_zip = _make_zip_b64({"SKILL.md": "# Link\n"}, symlink_entry="leak")
    assert (
        client.post(
            "/api/skills/market/import-archive",
            headers={"Authorization": "Bearer sk-admin"},
            json={"filename": "symlink.zip", "content_base64": symlink_zip},
        ).status_code
        == 400
    )

    # Archive without SKILL.md is rejected
    no_skill_zip = _make_zip_b64({"README.md": "not a skill"})
    assert (
        client.post(
            "/api/skills/market/import-archive",
            headers={"Authorization": "Bearer sk-admin"},
            json={"filename": "readme.zip", "content_base64": no_skill_zip},
        ).status_code
        == 400
    )
