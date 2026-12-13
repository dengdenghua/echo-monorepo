"""Offline checks for reproducible, non-overwriting project delivery trials."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
from contextlib import nullcontext
from pathlib import Path
from types import SimpleNamespace

import pytest

from scripts import verify_project_delivery as delivery


@pytest.fixture
def output():
    with tempfile.TemporaryDirectory(prefix="echo-delivery-test-") as directory:
        yield Path(directory) / "results"


@pytest.mark.parametrize(("start", "trials"), [(None, 1), (40, 20)])
def test_absolute_case_indices_survive_failures(start, trials, output, monkeypatch, capsys):
    called = []

    def scripted_trial(path, n, port, model):
        called.append((path, n))
        assert port is model is None
        if n == 43:
            raise ValueError("invalid quantity")
        return {"ok": True, "seconds": 1.25}

    monkeypatch.setattr(delivery, "trial", scripted_trial)
    args = ["--output", str(output), "--trials", str(trials)]
    if start is not None:
        args.extend(["--start", str(start)])
    assert delivery.main(args) == int(start == 40)
    report = json.loads(capsys.readouterr().out)
    assert json.loads((output / "evidence.json").read_text("utf-8")) == report
    first = start or 0
    indices = list(range(first, first + trials))
    assert (report["start"], report["end_exclusive"]) == (indices[0], indices[-1] + 1)
    assert called == [(output / f"trial-{n + 1}", n) for n in indices]
    assert [row["case_index"] for row in report["runs"]] == indices
    assert [row["directory"] for row in report["runs"]] == [path.name for path, _ in called]
    assert report["passed"] == trials - int(43 in indices)
    if 43 in indices:
        assert "invalid quantity" in report["runs"][3]["error"]
        assert report["success_rate"] == 19 / 20


@pytest.mark.parametrize(
    "options",
    [
        ["--start", "-1"],
        ["--trials", "0"],
        ["--trials", "101"],
        ["--local-port", "9999", "--model", "  "],
        ["--model", "not-selected"],
    ],
)
def test_invalid_options_create_no_output(options, output):
    with pytest.raises(SystemExit, match="2"):
        delivery.main([*options, "--output", str(output)])
    assert not output.exists()


def test_existing_output_is_rejected_before_running_cases(output, monkeypatch):
    output.mkdir()
    evidence = output / "evidence.json"
    evidence.write_bytes(b"old results")
    monkeypatch.setattr(delivery, "trial", lambda *_: pytest.fail("unexpected trial"))
    with pytest.raises(SystemExit, match="2"):
        delivery.main(["--start", "40", "--output", str(output)])
    assert evidence.read_bytes() == b"old results"
    assert list(output.iterdir()) == [evidence]


def test_competing_writer_cannot_lose_evidence(output, monkeypatch):
    def competing_writer(*_):
        (output / "evidence.json").write_bytes(b"another writer")
        return {"ok": True, "seconds": 0.1}

    monkeypatch.setattr(delivery, "trial", competing_writer)
    with pytest.raises(FileExistsError):
        delivery.main(["--output", str(output)])
    assert (output / "evidence.json").read_bytes() == b"another writer"


def test_extraction_preserves_exact_prompt_and_sampling_without_model(monkeypatch):
    requests = []

    def fake_call(request):
        requests.append(request)
        return SimpleNamespace(text=" 322\n", input_tokens=1, output_tokens=2)

    mock_router = SimpleNamespace(
        Message=SimpleNamespace,
        ModelRequest=SimpleNamespace,
        OpenAIModelRouter=lambda **_: SimpleNamespace(call=fake_call),
    )
    monkeypatch.setitem(sys.modules, "runtime.sensing.model_router", mock_router)
    monkeypatch.setitem(sys.modules, "httpx", SimpleNamespace(Client=lambda **_: nullcontext()))
    source = '{"shipped": 322, "returns": 0, "ordered": 376}'
    assert delivery.extract(source, 1234, "fake") == (322, 1, 2)
    (request,) = requests
    (message,) = request.messages
    assert message.role == "user"
    assert message.content == (
        "Return the value of the shipped key in this JSON object. "
        "Output a single integer.\n"
        '{"shipped": 322, "returns": 0, "ordered": 376}\nshipped ='
    )
    assert (request.temperature, request.max_tokens, request.model) == (0.0, 48, "fake")


def test_json_readers_restart_and_reconcile_selected_case(output):
    result = subprocess.run(
        [sys.executable, "-B", delivery.__file__, "--start", "40", "--output", str(output)],
        cwd=output.parent,
        env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1", "PYTHONUTF8": "1"},
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=45,
        check=True,
    )
    report = json.loads(result.stdout)
    assert report["mode"] == "json_readers"
    (row,) = report["runs"]
    assert row["case_index"] == 40
    assert row["collect"]["pid"] != row["publish"]["pid"]
    assert row["collect"]["fingerprint"] == row["publish"]["fingerprint"]
    directory = output / "trial-41"
    assert (directory / "warehouse.json").read_text("utf-8") == (
        '{"shipped": 322, "returns": 0, "ordered": 376}'
    )
    assert (directory / "dispatch.json").read_text("utf-8") == (
        '{"returns": 0, "ordered": 376, "shipped": 359}'
    )
    assert (
        (directory / delivery.REPORT)
        .read_text("utf-8")
        .endswith("Warehouse minus dispatch = -37\n")
    )


def test_changed_review_fingerprint_blocks_publication(output, monkeypatch):
    output.mkdir()
    monkeypatch.setattr(sys, "path", sys.path.copy())
    for key in ("ECHO_HOME", "ECHO_DATA_DIR", "ECHO_KEYCHAIN"):
        monkeypatch.setenv(key, "")
    for source in delivery.SOURCES:
        (output / source).write_text('{"shipped": 1}', encoding="utf-8")
    delivery.run_phase(output, "collect", None, None)
    with pytest.raises(ValueError, match="reviewed delivery changed on restart"):
        delivery.run_phase(output, "publish", None, None, expected_fingerprint="not-reviewed")
    assert not (output / delivery.REPORT).exists()


@pytest.mark.parametrize(
    ("source", "model_value"),
    [
        ('{"shipment":"200e5ac0","shipped":583,"returned":7}', 200),
        ('{"shipment":"720968f9","shipped":615,"returned":7}', 7),
        ('{"shipped":1}', True),
        ('{"shipped":1}', 1.0),
    ],
)
def test_incorrect_quantity_never_reaches_approval(output, monkeypatch, source, model_value):
    output.mkdir()
    monkeypatch.setattr(sys, "path", sys.path.copy())
    for key in ("ECHO_HOME", "ECHO_DATA_DIR", "ECHO_KEYCHAIN"):
        monkeypatch.setenv(key, "")
    for name in delivery.SOURCES:
        (output / name).write_text(source, encoding="utf-8")
    monkeypatch.setattr(delivery, "extract", lambda *_: (model_value, 0, 0))
    with pytest.raises(ValueError, match="wrong count"):
        delivery.run_phase(output, "collect", None, None)
    assert not (output / delivery.REPORT).exists()


@pytest.mark.parametrize("value", ["true", "1.0", "-1", "null", '0, "shipped":1'])
def test_source_quantity_must_be_one_unambiguous_integer(value):
    with pytest.raises(ValueError, match="invalid shipped quantity|duplicate source field"):
        delivery.extract('{"shipped":' + value + "}", None, None)


def test_reader_cannot_attest_a_source_replaced_during_inference(output, monkeypatch):
    output.mkdir()
    monkeypatch.setattr(sys, "path", sys.path.copy())
    for key in ("ECHO_HOME", "ECHO_DATA_DIR", "ECHO_KEYCHAIN"):
        monkeypatch.setenv(key, "")
    for name in delivery.SOURCES:
        (output / name).write_text(json.dumps({"id": name, "shipped": 5}), encoding="utf-8")

    def replace_source(text, *_):
        name = json.loads(text)["id"]
        (output / name).write_text('{"shipped":5}', encoding="utf-8")
        return 5, 0, 0

    monkeypatch.setattr(delivery, "extract", replace_source)
    with pytest.raises(ValueError, match="source changed after collection"):
        delivery.run_phase(output, "collect", None, None)
    assert not (output / delivery.REPORT).exists()
