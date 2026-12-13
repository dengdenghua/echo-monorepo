import json
from types import SimpleNamespace

import pytest

from runtime.execution import workbuddy_desktop_balance as desktop
from runtime.execution.workbuddy_desktop_ocr import _profile_anchor, _validated_words


@pytest.mark.parametrize(
    ("amount", "expected"),
    [
        ("361.42", 361.42),
        ("1,047.99", 1047.99),
        ("0", 0),
        ("—", None),
        ("", None),
        ("NaN", None),
        ("-3", None),
        ("2,03", None),
        ("100 积分", None),
        (True, None),
    ],
)
def test_profile_balance_projection(amount, expected):
    raw = json.dumps({"account_name": "Owner", "amount": amount}).encode()
    result = desktop._read_labels(raw, desktop.station_day())
    assert result == (None if expected is None else {"account_name": "Owner", "balance": expected})


def test_daily_receipt_only_with_confirmed_same_day_and_visible_amount(monkeypatch):
    monkeypatch.setattr(desktop, "station_day", lambda: "2026-12-10")
    raw = json.dumps({"account_name": "Owner", "amount": "0", "claimed_today": 100}).encode()
    assert desktop._read_labels(raw, "2026-12-10")["daily"] == {
        "date": "2026-12-10",
        "state": "claimed",
        "amount": 100,
    }
    assert "daily" not in desktop._read_labels(raw, "2026-12-09")


def test_an_unreadable_or_missing_account_is_unknown():
    for raw in (b"", b"{}", b"0", b'{"account_name":"","amount":"0"}'):
        assert desktop._read_labels(raw, desktop.station_day()) is None


def test_passive_read_never_opens_menu(monkeypatch):
    monkeypatch.setattr(desktop.sys, "platform", "win32")
    monkeypatch.setattr(desktop.subprocess, "CREATE_NO_WINDOW", 0, raising=False)
    commands = []

    def run(command, **options):
        commands.append(command[-1].splitlines()[0])
        assert options["timeout"] <= 8
        return SimpleNamespace(returncode=0, stdout=b'{"account_name":"Owner","amount":"12.32"}')

    monkeypatch.setattr(desktop.subprocess, "run", run)
    assert desktop.read_desktop_balance()["balance"] == 12.32
    assert desktop.read_desktop_balance(open_menu=True)["balance"] == 12.32
    assert commands == ["$openProfile=$false", "$openProfile=$true"]


@pytest.mark.parametrize(
    ("first", "second", "label", "expected"),
    [
        ("361．42", "361.42", "积分余额", "361.42"),
        ("0", "0", "积分余额", "0"),
        ("1.63", "1.68", "积分余额", None),
        ("36L42", "361.42", "积分余额", None),
        ("36L42", "36L42", "积分余额", None),
        ("361，42", "361，42", "积分余额", None),
        ("361.42", "361.42", "上次扣分", None),
    ],
)
def test_profile_ocr_requires_all_account_labels_and_agreeing_numeric_reads(
    first, second, label, expected
):
    labels = [
        {"x": i * 20, "y": row * 300 + 20, "text": char}
        for row, line in enumerate(["登华", label, "升级套餐", "购买积分"])
        for i, char in enumerate(line)
    ]
    numbers = [
        {"x": i * 20, "y": row * 125 + (70 if char in "．." else 30), "text": char}
        for row, line in enumerate([first, second])
        for i, char in enumerate(line)
    ]
    assert _validated_words({"labels": labels, "numbers": numbers}) == (
        None if expected is None else {"account_name": "登华", "amount": expected}
    )


def test_account_card_anchor_requires_one_matching_shape():
    pytest.importorskip("numpy")
    image = pytest.importorskip("PIL.Image")
    draw = pytest.importorskip("PIL.ImageDraw")
    frame = image.new("RGB", (800, 700), "white")
    assert _profile_anchor(frame) is None
    shape = draw.Draw(frame)
    shape.rounded_rectangle((33, 350, 189, 373), 5, fill=(108, 116, 246))
    shape.text((80, 355), "Plan", fill="white")
    assert _profile_anchor(frame) == (33, 350, 1.0)
    shape.rounded_rectangle((33, 450, 189, 473), 5, fill=(108, 116, 246))
    assert _profile_anchor(frame) is None
