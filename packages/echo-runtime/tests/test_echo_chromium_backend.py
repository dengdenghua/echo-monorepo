"""Tests for Echo-Chromium native IPC client, EchoChromiumBackend, and routing."""

from __future__ import annotations

import json

from runtime.execution.suckers import browser_skills
from runtime.execution.suckers.browser_backend import (
    TRACK_PRIORITY,
    BrowserBackend,
    Track,
    resolve_backend,
)
from runtime.execution.suckers.browser_backends import (
    EchoChromiumBackend,
    ElectronBackend,
    ExtensionBackend,
)
from runtime.execution.suckers.echo_chromium_client import (
    EchoChromiumClient,
    EchoChromiumError,
    probe_ego_pipe_available,
)


class _StubEgoTransport:
    def __init__(self, *, fail_reject: bool = False) -> None:
        self.sent: list[dict] = []
        self._responses: list[str] = []
        self._fail_reject = fail_reject

    def send_line(self, line: str) -> None:
        pkt = json.loads(line)
        self.sent.append(pkt)
        method = pkt.get("method")
        req_id = pkt.get("reqId")
        if method == "listTaskSpaces":
            self._responses.append(json.dumps({"reqId": req_id, "result": []}))
        elif method == "createTaskSpace":
            self._responses.append(
                json.dumps(
                    {"reqId": req_id, "result": {"taskSpaceId": 42, "name": pkt["params"]["name"]}}
                )
            )
        elif method == "listTabs":
            self._responses.append(
                json.dumps({"reqId": req_id, "result": [{"id": 1, "url": "https://example.com"}]})
            )
        elif method == "snapshot":
            self._responses.append(
                json.dumps(
                    {
                        "reqId": req_id,
                        "result": {"url": "https://example.com", "nodes": [{"role": "document"}]},
                    }
                )
            )
        elif method == "closeTaskSpace" and self._fail_reject:
            self._responses.append(
                json.dumps(
                    {"reqId": req_id, "reject": {"message": "locked", "error_code": "EGO_LOCKED"}}
                )
            )
        elif method == "sendCDPMessage":
            cdp = json.loads(pkt["params"]["message"])
            cdp_id = cdp["id"]
            cdp_method = cdp["method"]
            self._responses.append(
                json.dumps(
                    {
                        "event": "cdpMessage",
                        "payload": json.dumps({"method": "Page.loadEventFired"}),
                    }
                )
            )
            if cdp_method == "Target.getTargets":
                res = {"targetInfos": [{"targetId": "T1", "type": "page"}]}
            elif cdp_method == "Target.attachToTarget":
                res = {"sessionId": "S1"}
            elif cdp_method == "Page.navigate":
                res = {"frameId": "F99"}
            elif cdp_method == "Runtime.evaluate":
                res = {
                    "result": {
                        "value": {
                            "ok": True,
                            "url": "https://example.com",
                            "title": "Ex",
                            "text": "body text",
                        }
                    }
                }
            elif cdp_method == "Page.captureScreenshot":
                res = {"data": "aGVsbG8="}
            else:
                res = {}
            self._responses.append(
                json.dumps(
                    {"event": "cdpMessage", "payload": json.dumps({"id": cdp_id, "result": res})}
                )
            )

    def recv_line(self) -> str:
        if not self._responses:
            return ""
        return self._responses.pop(0)

    def close(self) -> None:
        pass


def test_track_priority_and_resolution():
    assert TRACK_PRIORITY[0] is Track.EXTENSION
    assert Track.ECHO_CHROMIUM in TRACK_PRIORITY
    assert TRACK_PRIORITY.index(Track.ECHO_CHROMIUM) < TRACK_PRIORITY.index(Track.ELECTRON)
    assert TRACK_PRIORITY[-1] is Track.PLAYWRIGHT

    ext = ExtensionBackend(lambda a, p: {"ok": True}, available_probe=lambda: False)
    echo_chr = EchoChromiumBackend(lambda a, p: {"ok": True}, available_probe=lambda: True)
    electron = ElectronBackend(lambda a, p: {"ok": True}, available_probe=lambda: True)
    assert resolve_backend([electron, echo_chr, ext]) is echo_chr


def test_echo_chromium_backend_protocol_and_verbs():
    calls: list[tuple[str, dict]] = []

    def fake_transport(action: str, payload: dict) -> dict:
        calls.append((action, payload))
        return {"ok": True, "url": "https://example.com"}

    backend = EchoChromiumBackend(fake_transport, available_probe=lambda: True)
    assert isinstance(backend, BrowserBackend)
    assert backend.navigate("https://example.com").ok is True
    assert backend.click("#btn").ok is True
    assert backend.type("#input", "abc", clear=True).ok is True
    assert backend.scroll(delta_y=150).ok is True
    assert backend.wait("#done", timeout_ms=3000).ok is True
    assert backend.state().ok is True
    assert backend.extract().ok is True
    assert backend.screenshot().ok is True
    assert [c[0] for c in calls] == [
        "navigate",
        "click",
        "type",
        "scroll",
        "wait",
        "state",
        "extract",
        "screenshot",
    ]


def test_echo_chromium_client_wire_protocol_and_errors():
    stub = _StubEgoTransport(fail_reject=True)
    client = EchoChromiumClient(transport=stub)

    nav = client.execute_action("navigate", {"url": "https://example.com"})
    assert nav["ok"] is True
    assert nav["frameId"] == "F99"

    ext = client.execute_action("extract", {})
    assert ext["ok"] is True
    assert ext["content"] == "body text"

    shot = client.execute_action("screenshot", {})
    assert shot["ok"] is True
    assert shot["data"] == "aGVsbG8="

    state = client.execute_action("state", {})
    assert state["ok"] is True
    assert state["url"] == "https://example.com"

    try:
        client.call("closeTaskSpace", {})
        raise AssertionError("expected EchoChromiumError")
    except EchoChromiumError as err:
        assert err.error_code == "EGO_LOCKED"


def test_higher_track_backends_includes_echo_chromium_and_routes(monkeypatch):
    backends = browser_skills._higher_track_backends()
    tracks = [b.track for b in backends]
    assert tracks == [Track.EXTENSION, Track.ECHO_CHROMIUM, Track.ELECTRON]

    fake_echo = EchoChromiumBackend(
        lambda action, payload: {
            "ok": True,
            "url": payload.get("url", "https://ego.local"),
            "content": "hi",
        },
        available_probe=lambda: True,
    )
    fake_ext = ExtensionBackend(lambda a, p: {"ok": True}, available_probe=lambda: False)
    fake_elec = ElectronBackend(lambda a, p: {"ok": True}, available_probe=lambda: True)
    monkeypatch.setattr(
        browser_skills, "_higher_track_backends", lambda: [fake_ext, fake_echo, fake_elec]
    )

    result = browser_skills._dispatch_higher_track("extract", {}, url="https://ego.local")
    assert result is not None
    assert result["track"] == "echo_chromium"
    assert result["content"] == "hi"


def test_missing_pipe_probe_is_false():
    assert probe_ego_pipe_available(r"\\.\pipe\echo-chromium-nonexistent-test") is False


def test_echo_chromium_client_unwraps_real_cpp_dict_shapes_and_targets_tab_directly():
    class _CppShapeTransport:
        def __init__(self) -> None:
            self.sent: list[dict] = []
            self._responses: list[str] = []

        def send_line(self, line: str) -> None:
            pkt = json.loads(line)
            self.sent.append(pkt)
            method = pkt.get("method")
            req_id = pkt.get("reqId")
            if method == "listTaskSpaces":
                self._responses.append(
                    json.dumps(
                        {
                            "reqId": req_id,
                            "result": {
                                "taskSpaces": [
                                    {"id": 1, "name": "echo-agent", "ownership": "user"},
                                    {"id": 7, "name": "echo-agent", "ownership": "agent"},
                                ]
                            },
                        }
                    )
                )
            elif method == "listTabs":
                self._responses.append(
                    json.dumps(
                        {
                            "reqId": req_id,
                            "result": {
                                "tabs": [
                                    {
                                        "index": 0,
                                        "targetId": "T_SPACE",
                                        "url": "http://127.0.0.1/test",
                                        "active": True,
                                    }
                                ]
                            },
                        }
                    )
                )
            elif method == "snapshot":
                self._responses.append(
                    json.dumps(
                        {
                            "reqId": req_id,
                            "result": {
                                "page": {"url": "http://127.0.0.1/test", "title": "Test"},
                                "interactiveOnly": True,
                                "content": "- button 'Run' [ref=e1]",
                            },
                        }
                    )
                )
            elif method == "closeTaskSpace":
                self._responses.append(
                    json.dumps(
                        {
                            "reqId": req_id,
                            "result": {
                                "error": "Task space inactive",
                                "error_code": "EGO_TASK_SPACE_INACTIVE",
                            },
                        }
                    )
                )
            elif method == "sendCDPMessage":
                cdp = json.loads(pkt["params"]["message"])
                cdp_id = cdp["id"]
                cdp_method = cdp["method"]
                assert cdp_method != "Target.getTargets", (
                    "should attach directly via listTabs targetId"
                )
                if cdp_method == "Target.attachToTarget":
                    assert cdp["params"]["targetId"] == "T_SPACE"
                    res = {"sessionId": "S_SPACE"}
                elif cdp_method == "Page.navigate":
                    res = {"frameId": "F_SPACE"}
                else:
                    res = {}
                self._responses.append(
                    json.dumps(
                        {
                            "event": "cdpMessage",
                            "payload": json.dumps({"id": cdp_id, "result": res}),
                        }
                    )
                )

        def recv_line(self) -> str:
            return self._responses.pop(0) if self._responses else ""

        def close(self) -> None:
            pass

    stub = _CppShapeTransport()
    client = EchoChromiumClient(transport=stub)

    nav = client.execute_action("navigate", {"url": "http://127.0.0.1/test"})
    assert nav["ok"] is True
    assert client._task_space_id == 7
    assert client._cdp_session_id == "S_SPACE"

    st = client.execute_action("state", {})
    assert st["ok"] is True
    assert st["url"] == "http://127.0.0.1/test"
    assert isinstance(st["tabs"], list) and st["tabs"][0]["targetId"] == "T_SPACE"
    snap_call = next(p for p in stub.sent if p.get("method") == "snapshot")
    assert snap_call["params"]["interactiveOnly"] is True

    try:
        client.call("closeTaskSpace", {})
        raise AssertionError("expected EchoChromiumError on soft error result")
    except EchoChromiumError as err:
        assert err.error_code == "EGO_TASK_SPACE_INACTIVE"
