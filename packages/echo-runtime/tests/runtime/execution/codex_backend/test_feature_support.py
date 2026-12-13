from __future__ import annotations

import io
import json
import subprocess
from pathlib import Path

import pytest

from runtime.execution.codex_backend import feature_support
from runtime.execution.codex_backend.feature_support import (
    accepts_config_overrides,
    clear_feature_support_cache,
    default_enabled_codex_features,
    supported_codex_features,
    verify_codex_sidecar_compatibility,
)
from runtime.execution.codex_backend.security import CodexSecurityError


@pytest.fixture(autouse=True)
def _fresh_cache() -> None:
    clear_feature_support_cache()


def _fake_run(stdout: str, returncode: int = 0, calls: list[list[str]] | None = None):
    def run(argv, **kwargs):
        if calls is not None:
            calls.append(argv)
            assert kwargs["env"]["CODEX_HOME"]  # never the user's own Codex home
        return subprocess.CompletedProcess(argv, returncode, stdout=stdout, stderr="")

    return run


def test_parses_feature_names_and_caches_per_executable(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    exe = tmp_path / "codex.exe"
    exe.write_bytes(b"MZ")
    calls: list[list[str]] = []
    listing = (
        "apps                     stable  true\n"
        "api_key_model_discovery  stable  true\n"
        "hooks                    stable  false\n"
    )
    monkeypatch.setattr(feature_support.subprocess, "run", _fake_run(listing, calls=calls))

    first = supported_codex_features(str(exe))
    second = supported_codex_features(str(exe))

    assert first == frozenset({"apps", "api_key_model_discovery", "hooks"})
    assert second == first
    assert calls == [[str(exe), "features", "list"]]


@pytest.mark.parametrize("returncode, stdout", [(2, "apps stable true\n"), (0, "")])
def test_failed_or_empty_probe_is_unknown(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, returncode: int, stdout: str
) -> None:
    exe = tmp_path / "codex.exe"
    exe.write_bytes(b"MZ")
    monkeypatch.setattr(feature_support.subprocess, "run", _fake_run(stdout, returncode))

    assert supported_codex_features(str(exe)) is None


def test_missing_executable_or_launch_error_is_unknown(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert supported_codex_features(None) is None
    assert supported_codex_features(str(tmp_path / "missing.exe")) is None

    exe = tmp_path / "codex.exe"
    exe.write_bytes(b"MZ")

    def boom(*_args, **_kwargs):
        raise OSError("cannot execute")

    monkeypatch.setattr(feature_support.subprocess, "run", boom)
    assert supported_codex_features(str(exe)) is None


def test_config_overrides_are_tried_on_a_strict_app_server_start(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    exe = tmp_path / "codex.exe"
    exe.write_bytes(b"MZ")
    calls: list[list[str]] = []

    def run(argv, **kwargs):
        calls.append(argv)
        assert kwargs["env"]["CODEX_HOME"]  # never the user's own Codex home
        known = "skills.bogus=false" not in argv
        stderr = "" if known else "Error: unknown configuration field `skills.bogus`"
        return subprocess.CompletedProcess(argv, 0 if known else 1, stdout="", stderr=stderr)

    monkeypatch.setattr(feature_support.subprocess, "run", run)
    cache = tmp_path / "support.json"

    assert accepts_config_overrides(str(exe), ("skills.x=false",), cache_path=cache) is True
    assert calls[0] == [
        str(exe),
        "-c",
        "skills.x=false",
        "app-server",
        "--strict-config",
        "--listen",
        "stdio://",
    ]
    assert accepts_config_overrides(str(exe), ("skills.bogus=false",), cache_path=cache) is False
    assert accepts_config_overrides(None, ("skills.x=false",)) is False

    # A restarted backend reads the positive answer instead of starting Codex.
    clear_feature_support_cache()
    calls.clear()
    assert accepts_config_overrides(str(exe), ("skills.x=false",), cache_path=cache) is True
    assert calls == []


def test_default_enabled_features_probes_app_server_and_caches_to_disk(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    exe = tmp_path / "codex.exe"
    exe.write_bytes(b"MZ")
    cache = tmp_path / "support.json"
    spawns: list[list[str]] = []

    class _FakeProc:
        def __init__(self, stdout_text: str) -> None:
            self.stdin = io.StringIO()
            self.stdout = io.StringIO(stdout_text)
            self.stderr = io.StringIO("")
            self._rc = 0

        def poll(self) -> int:
            return self._rc

        def wait(self, timeout: float | None = None) -> int:
            del timeout
            return self._rc

        def terminate(self) -> None:
            pass

        def kill(self) -> None:
            pass

    payload = (
        '{"method":"notice"}\n'
        + json.dumps({"jsonrpc": "2.0", "id": 1, "result": {"userAgent": "test"}})
        + "\n"
        + json.dumps(
            {
                "jsonrpc": "2.0",
                "id": 2,
                "result": {
                    "config": {
                        "features": {
                            "future_default_on": True,
                            "mentions_v2": True,
                            "disabled_flag": False,
                            "null_flag": None,
                            "bad-name!": True,
                        }
                    }
                },
            }
        )
        + "\n"
    )

    def fake_popen(argv, **kwargs):
        spawns.append(argv)
        assert kwargs["env"]["CODEX_HOME"]
        return _FakeProc(payload)

    monkeypatch.setattr(feature_support.subprocess, "Popen", fake_popen)

    first = default_enabled_codex_features(str(exe), cache_path=cache)
    second = default_enabled_codex_features(str(exe), cache_path=cache)
    assert first == frozenset({"future_default_on", "mentions_v2"})
    assert second == first
    assert len(spawns) == 1

    # Restarting with a fresh memory cache reads from disk without spawning Codex.
    clear_feature_support_cache()
    spawns.clear()
    reloaded = default_enabled_codex_features(str(exe), cache_path=cache)
    assert reloaded == first
    assert spawns == []

    # Probe failures are never persisted to disk.
    bad_exe = tmp_path / "broken-codex.exe"
    bad_exe.write_bytes(b"MZ")
    monkeypatch.setattr(feature_support.subprocess, "Popen", lambda argv, **kwargs: _FakeProc(""))
    assert default_enabled_codex_features(str(bad_exe), cache_path=cache) == frozenset()
    persisted = json.loads(cache.read_text(encoding="utf-8"))
    assert not any("broken-codex.exe" in key for key in persisted)


def test_verify_codex_sidecar_compatibility_accepts_safe_and_rejects_unsafe(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from runtime.execution.codex_backend import executable_policy as policy_module
    from runtime.execution.codex_backend import security as security_module

    exe = tmp_path / "codex.exe"
    exe.write_bytes(b"MZ")
    # Windows also probes capabilities from security.prepare. Patch its own
    # imported reference so the fixture never tries to launch the stub file.
    monkeypatch.setattr(security_module, "supported_codex_features", lambda _exe: frozenset())
    monkeypatch.setattr(policy_module, "supported_codex_features", lambda _exe: frozenset())
    monkeypatch.setattr(
        policy_module,
        "default_enabled_codex_features",
        lambda _exe, cache_path=None: frozenset(),
    )
    monkeypatch.setattr(
        policy_module,
        "accepts_config_overrides",
        lambda _exe, _overrides, cache_path=None: False,
    )

    captured_env: list[dict[str, str]] = []

    def probe_ok(_path: Path, env) -> dict[str, object]:
        captured_env.append(dict(env))
        config_path = Path(env["CODEX_HOME"]) / "config.toml"
        import tomllib

        return {"config": tomllib.loads(config_path.read_text(encoding="utf-8"))}

    monkeypatch.setattr(feature_support, "_probe_app_server_config_read", probe_ok)
    verify_codex_sidecar_compatibility(str(exe))
    assert captured_env and captured_env[0]["CODEX_HOME"]

    monkeypatch.setattr(feature_support, "_probe_app_server_config_read", lambda *_a: None)
    with pytest.raises(ValueError, match="compatibility probe failed"):
        verify_codex_sidecar_compatibility(str(exe))

    monkeypatch.setattr(
        feature_support,
        "_probe_app_server_config_read",
        lambda *_a: {"config": {"approval_policy": "never"}},
    )
    with pytest.raises(CodexSecurityError, match="unsafe effective Codex configuration"):
        verify_codex_sidecar_compatibility(str(exe))
