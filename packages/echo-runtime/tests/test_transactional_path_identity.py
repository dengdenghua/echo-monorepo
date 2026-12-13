from __future__ import annotations

import os
from pathlib import Path

import pytest

from runtime.platform.io.transactional import _windows_lock_key, path_transaction


@pytest.mark.parametrize(
    ("short", "extended"),
    [
        (r"C:\Work\Demo\Data\state.json", r"\\?\c:\work\DEMO\data\state.json"),
        (r"\\SERVER\Share\Data\state.json", r"\\?\UNC\server\share\data\state.json"),
        ("//server/share/data/state.json", "//?/unc/server/share/Data/state.json"),
    ],
)
def test_windows_lock_identity(short: str, extended: str) -> None:
    assert _windows_lock_key(short) == _windows_lock_key(extended)


def test_windows_device_and_volume_prefixes_are_preserved() -> None:
    assert _windows_lock_key(r"\\?\Volume{a}\file") == r"\\?\volume{a}\file"
    assert _windows_lock_key(r"\\.\C:\file") != _windows_lock_key(r"C:\file")
    assert _windows_lock_key(r"\\server\share1\state") != _windows_lock_key(
        r"\\server\share2\state"
    )


def test_transaction_is_reentrant_across_first_write(tmp_path: Path) -> None:
    path = tmp_path / "fresh" / "state.json"
    alternate = path
    if os.name == "nt" and path.drive.endswith(":"):
        alternate = Path("\\\\?\\" + str(path))
    with path_transaction(path), path_transaction(alternate) as target:
        target.write_text("ok", encoding="utf-8")
    assert path.read_text(encoding="utf-8") == "ok"
