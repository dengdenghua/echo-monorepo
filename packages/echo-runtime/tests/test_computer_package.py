"""Release browser selection and local diagnostics. Never launch a user's Office suite."""

from types import SimpleNamespace
from unittest.mock import Mock

import pytest

from runtime.execution.suckers import browser_launch


def _installed(tmp_path, monkeypatch):
    backend = tmp_path / "backend" / "echo-backend.exe"
    backend.parent.mkdir()
    backend.touch()
    monkeypatch.setattr(
        browser_launch,
        "sys",
        SimpleNamespace(executable=str(backend), platform="win32", frozen=True),
    )
    chrome = tmp_path / "lean-browser" / "Chrome-bin" / "chrome.exe"
    chrome.parent.mkdir(parents=True)
    return chrome


def test_release_chromium_uses_fixed_package_and_no_profile(tmp_path, monkeypatch):
    exe = _installed(tmp_path, monkeypatch)
    monkeypatch.setenv("EGO_CHROME_EXE", str(tmp_path / "unrelated.exe"))
    assert browser_launch.bundled_chromium() is None
    exe.touch()
    assert browser_launch.bundled_chromium() is None
    (tmp_path / "manifest.json").write_text("{}", encoding="utf-8")
    engine = Mock()
    assert browser_launch.launch_chromium(engine, headless=True) is engine.launch.return_value
    engine.launch.assert_called_once_with(executable_path=str(exe), headless=True)
    engine.launch_persistent_context.assert_not_called()
    for kwargs in ({"channel": "msedge"}, {"executable_path": str(tmp_path / "explicit")}):
        engine.reset_mock()
        browser_launch.launch_chromium(engine, **kwargs)
        engine.launch.assert_called_once_with(**kwargs)
    engine.reset_mock()
    engine.launch.side_effect = PermissionError("blocked")
    with pytest.raises(PermissionError):
        browser_launch.launch_chromium(engine, headless=True)
    assert engine.launch.call_count == 1


def test_release_browser_does_not_follow_a_link_outside_the_package(tmp_path, monkeypatch):
    exe = _installed(tmp_path, monkeypatch)
    (tmp_path / "manifest.json").touch()
    other = tmp_path / "other.exe"
    other.touch()
    try:
        exe.symlink_to(other)
    except OSError:
        pytest.skip("symlink creation is not available")
    assert browser_launch.bundled_chromium() is None


@pytest.mark.parametrize("mode", ["development", "wrong_platform", "wrong_layout"])
def test_development_fallback_only_for_missing_playwright_build(mode, tmp_path, monkeypatch):
    exe = _installed(tmp_path, monkeypatch)
    (tmp_path / "manifest.json").touch()
    exe.touch()
    if mode == "development":
        monkeypatch.setattr(browser_launch.sys, "frozen", False)
    elif mode == "wrong_platform":
        browser_launch.sys.platform = "linux"
    else:
        browser_launch.sys.executable = str(exe)
    engine = Mock()
    engine.launch.side_effect = [RuntimeError("Executable doesn't exist"), "ok"]
    assert browser_launch.launch_chromium(engine, headless=True) == "ok"
    assert [c.kwargs for c in engine.launch.call_args_list] == [
        {"headless": True},
        {"headless": True, "channel": "chromium"},
    ]


def test_offline_diagnostic_never_opens_office_by_default(monkeypatch):
    from runtime.evals import computer_package
    from runtime.execution.suckers import windows_report
    from tests.conftest import requires_chromium

    requires_chromium()
    import sys

    monkeypatch.setattr(computer_package, "_check_windows_automation", lambda: None)
    if sys.platform != "win32":
        monkeypatch.setattr(computer_package, "_check_local_review", lambda: False)
    monkeypatch.setattr(
        windows_report, "write_report", lambda *args: pytest.fail("WPS not requested")
    )
    result = computer_package.check()
    assert result["rows"] == 2 and len(result["sha256"]) == 64
    assert result["table_relocated"] is True and "resumed_files" not in result
    assert result["desktop_manifest_limit"] == 12
    assert result["separate_export_sources"] == [2, 3]
    assert result["selected_file_sources"] == [1, 6]
    assert result["directory_card_changed"] is True
    assert result["desktop_import_sources"] == 2
    assert result["desktop_encrypted_review"] is (sys.platform == "win32")
    assert result["desktop_encrypted_merge_review"] is (sys.platform == "win32")
    assert result["guided_form_submissions"] == [1, 1, 0, 0]
    assert result["field_cue_submissions"] == [1, 1, 0, 0, 0]
    assert result["comparison_rows"] == 4
    assert result["linked_form_submissions"] == [1, 0]
    assert result["model_columns"] == 2
    assert result["elapsed_rows"] == 2
    assert result["annual_change_rows"] == 2
    assert result["search_rows"] == 2
    assert result["reading_rows"] == 1
    assert result["study_rows"] == 2
    assert result["study_sections"] == 2
    assert result["number_rows"] == 1
    assert result["parameter_rows"] == 2
    assert result["linked_detail_rows"] == 2
    assert "wps_files" not in result


def test_presentation_diagnostic_cannot_open_wps_implicitly():
    from runtime.evals import computer_package

    with pytest.raises(ValueError, match="slides_require_wps"):
        computer_package.check(slides=True)
    with pytest.raises(ValueError, match="review_requires_slides"):
        computer_package.check(wps=True, review=True)


def test_release_check_omits_system_details_on_failure(monkeypatch, capsys):
    import json

    from runtime.evals import computer_package

    def failed(**kw):
        raise RuntimeError("secret profile path")

    monkeypatch.setattr(computer_package, "check", failed)
    assert computer_package.main(wps=False) == 1
    assert json.loads(capsys.readouterr().out) == {"ok": False, "error": "RuntimeError"}
