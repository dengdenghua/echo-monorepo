"""Tests for the zero-Electron Win32 native overlay controller & packet pipeline."""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

from runtime.execution.suckers import computer_feedback, computer_native_overlay
from runtime.execution.suckers.computer_native_overlay import (
    NativeOverlayController,
    compute_overlay_layout,
    poll_feedback_file_once,
    validate_overlay_packet,
)


def test_validate_overlay_packet_sanitizes_and_strips_unsafe_fields() -> None:
    session = "a" * 32
    packet_id = "b" * 32
    now = 1_700_000_000_000
    raw = {
        "session": session,
        "id": packet_id,
        "kind": "guide",
        "phase": "active",
        "mode": "guide",
        "at": now - 100,
        "x": 200,
        "y": 150,
        "rect": {"x": 120, "y": 110, "width": 160, "height": 48},
        "intent": "  点击\n导出\t按钮  " + ("z" * 60),
        "text": "sensitive-input",
        "keys": ["ctrl", "v"],
    }
    clean = validate_overlay_packet(raw, session=session, now_ms=now)
    assert clean is not None
    assert clean["kind"] == "guide"
    assert clean["mode"] == "guide"
    assert clean["rect"] == {"x": 120, "y": 110, "width": 160, "height": 48}
    assert len(clean["intent"]) == 48
    assert "\n" not in clean["intent"]
    assert "text" not in clean
    assert "keys" not in clean
    assert "session" not in clean

    assert validate_overlay_packet({**raw, "session": "other"}, session=session, now_ms=now) is None
    assert validate_overlay_packet({**raw, "at": now - 5000}, session=session, now_ms=now) is None
    assert validate_overlay_packet({**raw, "kind": "exec"}, session=session, now_ms=now) is None
    for at in (float("nan"), float("inf"), -float("inf")):
        event = {**raw, "at": at}
        assert validate_overlay_packet(event) is None
        assert validate_overlay_packet(event, session=session, now_ms=now) is None
    for value in ([], {}):
        for key in ("kind", "phase"):
            assert validate_overlay_packet({**raw, key: value}) is None
        clean = validate_overlay_packet({**raw, "mode": value})
        assert clean is not None and "mode" not in clean


def test_compute_overlay_layout_handles_rect_top_edge_and_crosshair() -> None:
    # Near top of screen -> pill flips below box; stays clamped inside screen bounds.
    top_layout = compute_overlay_layout(
        {
            "kind": "guide",
            "phase": "active",
            "mode": "guide",
            "rect": {"x": 1850, "y": 4, "width": 120, "height": 40},
            "intent": "点击导出",
        },
        screen_size=(1920, 1080),
    )
    assert top_layout["caption"] == "AI · 指引 · 点击导出"
    assert top_layout["dashed"] is True
    assert top_layout["has_rect"] is True
    assert top_layout["win_x"] + top_layout["win_w"] <= 1920
    # Pill is placed below target box when top edge is < pill_h + 14.
    assert top_layout["pill_local"][1] >= top_layout["target_local"][3]

    # Point-only click event -> crosshair ellipse centered on (x, y)
    pt_layout = compute_overlay_layout(
        {"kind": "click", "phase": "done", "x": 500, "y": 400, "intent": "确认保存"},
        screen_size=(1920, 1080),
    )
    assert pt_layout["caption"] == "AI · 已点击 · 确认保存"
    assert pt_layout["has_rect"] is False
    assert pt_layout["dashed"] is False


def test_controller_and_file_watcher_update_surface(tmp_path: Path) -> None:
    shown: list[dict[str, Any]] = []

    class _MockSurface:
        def show(self, layout: dict[str, Any]) -> bool:
            shown.append(layout)
            return True

        def hide(self) -> None:
            return None

        def close(self) -> None:
            return None

    ctrl = NativeOverlayController(surface=_MockSurface(), screen_size_reader=lambda: (1280, 720))
    session = "c" * 32
    feedback_file = tmp_path / "feedback.json"
    now = int(time.time() * 1000)
    feedback_file.write_text(
        json.dumps(
            {
                "session": session,
                "id": "d" * 32,
                "kind": "guide",
                "phase": "active",
                "at": now,
                "rect": {"x": 200, "y": 160, "width": 140, "height": 44},
                "intent": "选择文件",
            }
        ),
        encoding="utf-8",
    )
    marker = poll_feedback_file_once(feedback_file, session, ctrl, now_ms=now + 10)
    assert marker
    assert len(shown) == 1
    assert shown[0]["caption"] == "AI · 指引 · 选择文件"
    # Same packet marker does not repaint redundantly.
    marker2 = poll_feedback_file_once(
        feedback_file, session, ctrl, last_id_phase=marker, now_ms=now + 20
    )
    assert marker2 == marker
    assert len(shown) == 1


def test_computer_feedback_routes_to_file_or_native_overlay(
    tmp_path: Path,
    monkeypatch,
) -> None:
    native_calls: list[dict[str, Any]] = []
    monkeypatch.setattr(
        computer_native_overlay,
        "show_native_overlay",
        lambda pkt: native_calls.append(pkt) or True,
    )
    monkeypatch.setenv("ECHO_NATIVE_OVERLAY", "force")
    monkeypatch.delenv("ECHO_AUTOMATION_FEEDBACK_FILE", raising=False)
    monkeypatch.delenv("ECHO_AUTOMATION_FEEDBACK_SESSION", raising=False)

    # Without file endpoint on Windows, falls back cleanly to show_native_overlay;
    # on non-Windows returns False without error.
    ok = computer_feedback.publish_intent_overlay(
        "guide",
        "active",
        x=300,
        y=220,
        rect={"x": 250, "y": 200, "width": 100, "height": 40},
        intent="点击确认",
        mode="guide",
    )
    import sys

    if sys.platform == "win32":
        assert ok is True
        assert len(native_calls) == 1
        assert native_calls[0]["intent"] == "点击确认"
    else:
        assert ok is False

    # With Echo Shell feedback endpoint set, writes atomically to file (and skips native fallback).
    fb_file = tmp_path / "shell-feedback.json"
    session = "e" * 32
    monkeypatch.setenv("ECHO_AUTOMATION_FEEDBACK_FILE", str(fb_file))
    monkeypatch.setenv("ECHO_AUTOMATION_FEEDBACK_SESSION", session)
    assert (
        computer_feedback.publish_intent_overlay("click", "active", x=100, y=120, intent="提交")
        is True
    )
    payload = json.loads(fb_file.read_text(encoding="utf-8"))
    assert payload["session"] == session
    assert payload["kind"] == "click"
    assert payload["intent"] == "提交"


def test_note_arrow_and_clear_overlay_layouts_and_registry() -> None:
    note_layout = compute_overlay_layout(
        {
            "kind": "note",
            "phase": "active",
            "x": 400,
            "y": 240,
            "note": "这里切换深色模式",
            "ttl_ms": 12000,
        },
        screen_size=(1920, 1080),
    )
    assert note_layout["kind"] == "note"
    assert note_layout["caption"] == "这里切换深色模式"
    assert note_layout["ttl_ms"] == 12000

    arrow_layout = compute_overlay_layout(
        {
            "kind": "arrow",
            "phase": "active",
            "x": 600,
            "y": 300,
            "from_x": 520,
            "from_y": 220,
            "intent": "点这里",
        },
        screen_size=(1920, 1080),
    )
    assert arrow_layout["kind"] == "arrow"
    assert "arrow_local" in arrow_layout
    assert arrow_layout["caption"] == "AI · 点这里"

    hidden: list[bool] = []

    class _HideSurface:
        def show(self, layout: dict[str, Any]) -> bool:
            return True

        def hide(self) -> None:
            hidden.append(True)

        def close(self) -> None:
            return None

    ctrl = NativeOverlayController(surface=_HideSurface(), screen_size_reader=lambda: (1280, 720))
    assert (
        ctrl.show_event({"kind": "note", "phase": "active", "x": 100, "y": 100, "note": "hi"})
        is True
    )
    assert ctrl.last_layout is not None
    assert ctrl.show_event({"kind": "clear", "phase": "done"}) is True
    assert ctrl.last_layout is None
    assert hidden == [True]

    reg = computer_native_overlay.ScreenAnnotationRegistry()
    a1 = reg.add(kind="note", x=100, y=200, text="便签 1", ttl_ms=10000)
    a2 = reg.add(kind="arrow", x=300, y=400, text="箭头", ttl_ms=10000)
    assert len(reg.list_active()) == 2
    assert reg.clear(a1["id"]) == 1
    assert [item["id"] for item in reg.list_active()] == [a2["id"]]
    assert reg.clear() == 1
    assert reg.list_active() == []


def test_composite_overlay_layout_merges_multiple_annotations() -> None:
    events = [
        {
            "kind": "note",
            "phase": "active",
            "x": 120,
            "y": 140,
            "note": "步骤一：选图表",
            "ttl_ms": 10000,
        },
        {
            "kind": "arrow",
            "phase": "active",
            "x": 640,
            "y": 420,
            "from_x": 560,
            "from_y": 350,
            "intent": "点这里",
            "ttl_ms": 6000,
        },
    ]
    composite = computer_native_overlay.compute_composite_overlay_layout(
        events, screen_size=(1920, 1080)
    )
    assert composite is not None
    assert composite["kind"] == "composite"
    assert len(composite["items"]) == 2
    assert composite["ttl_ms"] == 10000
    assert composite["win_x"] >= 0 and composite["win_y"] >= 0
    assert composite["win_x"] + composite["win_w"] <= 1920
    assert composite["win_y"] + composite["win_h"] <= 1080
    assert "arrow_local" in composite["items"][1]

    shown: list[dict[str, Any]] = []

    class _MultiSurface:
        def show(self, layout: dict[str, Any]) -> bool:
            shown.append(layout)
            return True

        def hide(self) -> None:
            shown.append({"hidden": True})

        def close(self) -> None:
            return None

    ctrl = NativeOverlayController(surface=_MultiSurface(), screen_size_reader=lambda: (1920, 1080))
    assert ctrl.show_events(events) is True
    assert shown[-1]["kind"] == "composite"
    assert ctrl.show_events([]) is True
    assert shown[-1] == {"hidden": True}


def test_composite_annotations_route_through_echo_shell_sidecar_file(
    tmp_path: Path, monkeypatch
) -> None:
    fb_file = tmp_path / "shell-composite.json"
    session = "f" * 32
    monkeypatch.setenv("ECHO_AUTOMATION_FEEDBACK_FILE", str(fb_file))
    monkeypatch.setenv("ECHO_AUTOMATION_FEEDBACK_SESSION", session)

    annotations = [
        {"id": "ann_1", "kind": "note", "x": 120, "y": 140, "text": "先看这里", "ttl_ms": 9000},
        {
            "id": "ann_2",
            "kind": "arrow",
            "x": 520,
            "y": 320,
            "from_x": 450,
            "from_y": 260,
            "text": "点击导出",
            "ttl_ms": 5000,
        },
    ]
    assert computer_feedback.publish_composite_annotations(annotations) is True
    assert fb_file.is_file()
    raw = json.loads(fb_file.read_text(encoding="utf-8"))
    assert raw["kind"] == "composite"
    assert len(raw["events"]) == 2

    shown: list[dict[str, Any]] = []

    class _SidecarSurface:
        def show(self, layout: dict[str, Any]) -> bool:
            shown.append(layout)
            return True

        def hide(self) -> None:
            return None

        def close(self) -> None:
            return None

    ctrl = NativeOverlayController(
        surface=_SidecarSurface(), screen_size_reader=lambda: (1920, 1080)
    )
    marker = poll_feedback_file_once(fb_file, session, ctrl, now_ms=raw["at"] + 10)
    assert ":composite:2" in marker
    assert len(shown) == 1
    assert shown[0]["kind"] == "composite"
    assert len(shown[0]["items"]) == 2

    # Same marker does not trigger a duplicate repaint.
    marker2 = poll_feedback_file_once(
        fb_file, session, ctrl, last_id_phase=marker, now_ms=raw["at"] + 20
    )
    assert marker2 == marker
    assert len(shown) == 1


def test_offline_diagnostics_do_not_emit_or_clear_live_feedback(monkeypatch):
    from runtime.evals.computer_use_eval import run_computer_use_benchmark

    lookups = []
    deliveries = []
    monkeypatch.setattr(computer_feedback, "_feedback_endpoint", lambda: lookups.append(True))
    monkeypatch.setattr(
        computer_feedback,
        "_show_native_overlay_fallback",
        lambda event: deliveries.append(event) is None,
    )
    report = run_computer_use_benchmark(probe_desktop=False)
    assert report["failed"] == 0
    assert not deliveries and not lookups
    with computer_feedback.simulated_input_feedback():
        with computer_feedback.simulated_input_feedback():
            assert not computer_feedback.publish_intent_overlay("click", phase="active", x=5, y=4)
        assert not computer_feedback.clear_intent_overlay()
    assert not lookups
    assert computer_feedback.publish_intent_overlay("click", phase="active", x=5, y=4)
    assert len(deliveries) == 1


def test_simulated_clicks_do_not_hide_feedback_from_a_concurrent_live_task(monkeypatch):
    from concurrent.futures import ThreadPoolExecutor

    deliveries = []
    monkeypatch.setattr(computer_feedback, "_feedback_endpoint", lambda: None)
    monkeypatch.setattr(
        computer_feedback,
        "_show_native_overlay_fallback",
        lambda event: deliveries.append(event["x"]) is None,
    )

    def show(x):
        return computer_feedback.publish_intent_overlay("click", phase="active", x=x, y=4)

    # A separate live worker is already running when the diagnostics start.
    with ThreadPoolExecutor(max_workers=1) as live:
        assert live.submit(show, 1).result(timeout=5)
        with computer_feedback.simulated_input_feedback():
            assert not show(2)
            assert live.submit(show, 3).result(timeout=5)
            assert not show(4)
        assert show(5)
    assert deliveries == [1, 3, 5]


def test_stroke_releases_the_pen_even_if_drawing_aborts():
    from types import SimpleNamespace

    import pytest

    selected = []
    released = []
    hdc = 0x9AB00008F

    def select(dc, obj):
        assert dc == hdc
        selected.append(obj)
        return {42: 30, 43: 31}.get(obj)

    surface = computer_native_overlay._Win32OverlaySurface.__new__(
        computer_native_overlay._Win32OverlaySurface
    )
    surface._gdi32 = SimpleNamespace(
        CreatePen=lambda *_: 42,
        GetStockObject=lambda *_: 43,
        SelectObject=select,
        DeleteObject=released.append,
    )
    with pytest.raises(RuntimeError, match="draw"), surface._outline(hdc, 0, 3, 77):
        raise RuntimeError("draw failed")
    assert selected == [42, 43, 31, 30] and released == [42]


def test_win32_annotation_on_memory_surface_and_clean_restart():
    import ctypes
    import ctypes.wintypes as w
    import os
    import sys

    import pytest

    if sys.platform != "win32" or os.getenv("ECHO_TEST_WIN32_DESKTOP") != "1":
        pytest.skip("explicit Windows test required")
    events = [
        {"kind": "click", "phase": "active", "x": 125, "y": 120, "intent": "下一步"},
        {"kind": "guide", "phase": "active", "rect": {"x": 45, "y": 50, "width": 80, "height": 30}},
        {"kind": "note", "phase": "active", "x": 50, "y": 60, "note": "中文 ▸ 示例"},
        {"kind": "arrow", "phase": "active", "x": 150, "y": 120, "from_x": 55, "from_y": 10},
    ]
    for _ in range(2):
        surface = computer_native_overlay._Win32OverlaySurface()
        try:
            assert surface._hwnd and surface._thread.is_alive()
            # No ShowWindow, screen read or foreground interaction.
            g = surface._gdi32
            for fn in (g.Ellipse, g.Rectangle, g.SetTextColor, g.SetBkMode):
                assert fn.argtypes[0] is w.HDC
            g.CreateCompatibleDC.argtypes = [w.HDC]
            g.CreateCompatibleDC.restype = w.HDC
            g.DeleteDC.argtypes = [w.HDC]
            g.DeleteDC.restype = w.BOOL
            g.CreateBitmap.argtypes = [
                ctypes.c_int,
                ctypes.c_int,
                ctypes.c_uint,
                ctypes.c_uint,
                ctypes.c_void_p,
            ]
            g.CreateBitmap.restype = w.HBITMAP
            g.GetPixel.argtypes = [w.HDC, ctypes.c_int, ctypes.c_int]
            g.GetPixel.restype = w.COLORREF
            dc = g.CreateCompatibleDC(None)
            bitmap = g.CreateBitmap(640, 480, 1, 32, None)
            original = g.SelectObject(dc, bitmap)
            try:
                assert dc and bitmap and original
                for event in events:
                    layout = compute_overlay_layout(event, screen_size=(1024, 768))
                    surface._paint_item(dc, layout)
                    x, y, *_ = layout["pill_local"]
                    assert g.GetPixel(dc, x + 2, y + 2) not in (0, 0xFFFFFFFF)
            finally:
                g.SelectObject(dc, original)
                assert g.DeleteObject(bitmap)
                assert g.DeleteDC(dc)
        finally:
            surface.close()
        assert not surface._thread.is_alive() and not surface._hwnd
