"""Regression tests for the 95-point Echo AI production polish."""

from __future__ import annotations

import logging
import os
import time
from types import SimpleNamespace

import pytest

from runtime.adapters.channels import weixin_bot
from runtime.adapters.channels.weixin_bot import WeixinBotChannel, WeixinBotError
from runtime.core.cerebrum._react_model_stream_helpers import _is_context_limit_error
from runtime.core.cerebrum.react_repeat_tool_guards import _normalize_tool_args
from runtime.execution.engine_packages import installer as installer_module
from runtime.execution.engine_packages import releases
from runtime.execution.engine_packages.installer import (
    EngineInstallError,
    InstallJob,
    _classify_install_error,
    _cleanup_stale_staging,
    _sanitize_install_detail,
)
from runtime.sensing.gateway.engine_packages_router import EngineInstallJob
from runtime.sensing.model_router import Message, ModelRequest, prepare_cached_messages
from runtime.sensing.model_router.anthropic_router import AnthropicModelRouter
from runtime.sensing.model_router.models import ToolSpec
from runtime.tentacle.llm.skill_manifest import SkillManifestLoader


def test_npm_install_retries_with_isolated_cache_on_transient_integrity_error(tmp_path, monkeypatch):
    seen_calls: list[dict[str, object]] = []
    dest = tmp_path / ".staging" / "engine-1"
    dest.mkdir(parents=True)

    def fake_run(cmd, **kwargs):
        env = dict(kwargs.get("env") or {})
        seen_calls.append({"cmd": list(cmd), "cache": env.get("npm_config_cache")})
        if len(seen_calls) == 1:
            return SimpleNamespace(
                returncode=1,
                stdout=b"",
                stderr=b"npm error code EINTEGRITY\nnpm error sha512 mismatch",
            )
        return SimpleNamespace(returncode=0, stdout=b"added 1 package", stderr=b"")

    monkeypatch.setattr(releases.subprocess, "run", fake_run)
    releases._run_npm_install(
        ["npm", "install"],
        ["--no-save", "pkg@1.0.0"],
        dest,
        {"npm_config_cache": str(tmp_path / ".npm-cache")},
    )

    assert len(seen_calls) == 2
    assert "--prefer-online" in seen_calls[1]["cmd"]
    assert seen_calls[1]["cache"] != str(tmp_path / ".npm-cache")
    assert ".npm-cache-retry-" in str(seen_calls[1]["cache"])


def test_cleanup_stale_staging_removes_only_expired_dirs(tmp_path):
    staging = tmp_path / ".staging"
    old_dir = staging / "old-job"
    fresh_dir = staging / "fresh-job"
    old_dir.mkdir(parents=True)
    fresh_dir.mkdir(parents=True)
    stale_ts = time.time() - 3600
    os.utime(old_dir, (stale_ts, stale_ts))

    removed = _cleanup_stale_staging(tmp_path, max_age_s=1800.0)

    assert removed == 1
    assert not old_dir.exists()
    assert fresh_dir.exists()


def test_sanitize_install_detail_strips_secrets_and_caps_length():
    raw = (
        "fetch https://alice:s3cr3t@registry.example.com/pkg\n"
        "Authorization: Bearer abcdef12345 token=xyz987 api_key=secretkey123 "
        + ("x" * 240)
    )
    sanitized = _sanitize_install_detail(raw, max_len=140)
    assert sanitized is not None
    assert "s3cr3t" not in sanitized
    assert "abcdef12345" not in sanitized
    assert "xyz987" not in sanitized
    assert "secretkey123" not in sanitized
    assert "https://***:***@registry.example.com/pkg" in sanitized
    assert len(sanitized) <= 140
    assert sanitized.endswith("…")


@pytest.mark.parametrize(
    ("exc", "expected_code"),
    [
        (TimeoutError("download timed out after 30s"), "network_timeout"),
        (RuntimeError("ProxyError: Cannot connect to proxy 127.0.0.1:7890"), "proxy_error"),
        (RuntimeError("npm error code ETARGET no matching version"), "registry_etarget"),
        (RuntimeError("npm error code EINTEGRITY sha512 checksum mismatch"), "integrity_mismatch"),
        (ValueError("engine version smoke test failed"), "verify_failed"),
        (PermissionError("Access is denied writing binary"), "permission_denied"),
        (RuntimeError("EBUSY resource temporarily unavailable"), "busy"),
        (OSError("ENOSPC: no space left on device"), "disk_full"),
        (EngineInstallError("download_failed", "token=abc"), "download_failed"),
        (RuntimeError("unexpected glitch"), "update_failed"),
    ],
)
def test_classify_install_error_maps_structured_codes(exc, expected_code):
    code, detail = _classify_install_error(exc, default_code="update_failed")
    assert code == expected_code
    assert detail is not None
    if expected_code == "download_failed":
        assert "abc" not in detail


def test_install_job_snapshot_and_router_model_carry_error_detail():
    job = InstallJob(
        engine="codebuddy",
        version="2.188.0",
        state="failed",
        error="registry_etarget",
        error_detail="npm error code ETARGET",
    )
    snap = job.snapshot()
    assert snap["error_detail"] == "npm error code ETARGET"
    model = EngineInstallJob(**snap)
    assert model.error_detail == "npm error code ETARGET"


def test_installer_prepare_records_classified_error_and_detail(tmp_path, monkeypatch):
    monkeypatch.setattr(installer_module, "engines_root", lambda: tmp_path)
    monkeypatch.setattr(
        "runtime.execution.engine_packages.baseline.capture",
        lambda *_args, **_kwargs: None,
    )
    inst = installer_module.EngineInstaller()
    job = InstallJob(engine="codebuddy", version="2.188.0", state="checking")

    monkeypatch.setattr(
        "runtime.execution.engine_packages.releases.latest",
        lambda _engine: (_ for _ in ()).throw(
            RuntimeError("npm error code ETARGET Bearer topsecret")
        ),
    )
    inst._prepare(job, update=True)

    assert job.state == "failed"
    assert job.error == "registry_etarget"
    assert job.error_detail is not None
    assert "topsecret" not in job.error_detail


def test_prepare_cached_messages_marks_prefix_within_budget():
    long_chunk = "context " * 450
    msgs = [
        {"role": "user", "content": long_chunk},
        {"role": "assistant", "content": "noted " * 450},
        {"role": "user", "content": "follow up 1 " * 200},
        {"role": "assistant", "content": "working " * 200},
        {"role": "user", "content": "final turn question"},
    ]
    cached = prepare_cached_messages(
        msgs,
        has_system_cache=True,
        has_tools_cache=True,
    )
    marked = [idx for idx, m in enumerate(cached) if isinstance(m.get("content"), list)]
    # With system + tools = 2 breakpoints used, 2 remain for message prefix; final message untouched.
    assert len(marked) == 2
    assert marked[-1] == len(msgs) - 2
    assert cached[-1]["content"] == "final turn question"
    assert isinstance(msgs[0]["content"], str)


def test_anthropic_router_wires_message_prefix_cache_in_call_and_stream():
    class _SpyClient:
        def __init__(self):
            self.last_call = None
            self.last_stream = None
            self.messages = self

        def create(self, **kwargs):
            self.last_call = kwargs
            return SimpleNamespace(
                content=[SimpleNamespace(type="text", text="ok")],
                usage=SimpleNamespace(input_tokens=10, output_tokens=5),
                stop_reason="end_turn",
                model=kwargs.get("model", "claude-sonnet-4-6"),
            )

        def stream(self, **kwargs):
            self.last_stream = kwargs
            final_msg = SimpleNamespace(
                content=[SimpleNamespace(type="text", text="ok")],
                usage=SimpleNamespace(input_tokens=10, output_tokens=5),
                stop_reason="end_turn",
            )

            class _Ctx:
                def __enter__(self):
                    return self

                def __exit__(self, *_args):
                    return False

                def __iter__(self):
                    return iter(())

                def get_final_message(self):
                    return final_msg

            return _Ctx()

    client = _SpyClient()
    router = AnthropicModelRouter(client=client)
    req = ModelRequest(
        model="claude-sonnet-4-6",
        messages=[
            Message(role="system", content="system instructions " * 200),
            Message(role="user", content="prefix turn one " * 300),
            Message(role="assistant", content="prefix reply one " * 100),
            Message(role="user", content="latest prompt"),
        ],
        tools=[
            ToolSpec(
                name="read_file",
                description="read file " * 400,
                input_schema={"type": "object", "properties": {}},
            )
        ],
    )
    router.call(req)
    list(router.call_stream(req))

    for payload in (client.last_call, client.last_stream):
        assert payload is not None
        assert payload["system"][0]["cache_control"] == {"type": "ephemeral"}
        assert payload["tools"][-1]["cache_control"] == {"type": "ephemeral"}
        assert payload["messages"][-2]["content"][-1]["cache_control"] == {"type": "ephemeral"}
        assert payload["messages"][-1]["content"] == "latest prompt"


def test_context_limit_error_and_repeat_arg_canonicalization():
    assert _is_context_limit_error(RuntimeError("prompt is too long: 210000 tokens"))
    assert _is_context_limit_error(RuntimeError("request_too_large"))
    assert _is_context_limit_error(RuntimeError("上下文长度超过模型上限"))
    assert not _is_context_limit_error(ValueError("invalid temperature value"))

    a = _normalize_tool_args('{"b": 2, "a":   "hello   world"}')
    b = _normalize_tool_args({"a": "hello world", "b": 2})
    assert a == b


def test_weixin_backoff_cap_and_warning_throttle(caplog, monkeypatch):
    assert weixin_bot.BACKOFF_MAX_S == 300.0
    attempts = 0
    ch = WeixinBotChannel(bot_token="T", http_client=SimpleNamespace())

    def fail_request(*_args, **_kwargs):
        nonlocal attempts
        attempts += 1
        if attempts >= 5:
            ch._stop_event.set()
        raise WeixinBotError("offline")

    monkeypatch.setattr(ch, "_request", fail_request)
    monkeypatch.setattr(ch._stop_event, "wait", lambda _s: attempts >= 5)

    with caplog.at_level(logging.DEBUG, logger="runtime.adapters.channels.weixin_bot"):
        ch._poll_loop()

    warnings = [r for r in caplog.records if r.levelno == logging.WARNING]
    assert len(warnings) == 3


def test_inactive_device_tools_missing_dir_logs_debug_only(tmp_path, caplog):
    loader = SkillManifestLoader()
    inactive = tmp_path / ".inactive-device-tools" / "echo-android"
    active = tmp_path / "missing-custom-skills"

    with caplog.at_level(logging.DEBUG, logger="runtime.tentacle.llm.skill_manifest"):
        assert loader.load_directory(inactive) == []
        assert loader.load_directory(active) == []

    warnings = [r.message for r in caplog.records if r.levelno == logging.WARNING]
    debugs = [r.message for r in caplog.records if r.levelno == logging.DEBUG]
    assert any("missing-custom-skills" in msg for msg in warnings)
    assert not any("echo-android" in msg for msg in warnings)
    assert any("echo-android" in msg for msg in debugs)
