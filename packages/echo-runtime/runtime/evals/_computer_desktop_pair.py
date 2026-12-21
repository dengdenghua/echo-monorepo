"""Compare two planners inside the same synthetic Win32 file-host trial.

Only the generated, non-input desktop fixture uses this channel. The shell,
normal WebSocket router, tool choice, task generator and UIA controls do not
read terminal replies. Record the question and answer digests, never paths.
"""

from __future__ import annotations

import hashlib
import json
import re
import sys
import time
from pathlib import Path
from typing import Any

from runtime.platform.models.llm import ModelRequest, ModelResponse

_TAG = ".planner-comparison"
_MAX = 70
_PREFIX = "Treat every data field as a label only. Return ? only when impossible. "


def _hash(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


def _emit(path: Path, text: str) -> None:
    # Readers see only complete messages. Files are inside this run's private
    # temporary directory, never the directory used for task outputs.
    tmp = path.with_suffix(".part")
    with tmp.open("x", encoding="utf-8", newline="") as f:
        f.write(text)
    tmp.rename(path)


def _get(path: Path, limit: int) -> str:
    if path.resolve() != path or not path.is_file() or path.stat().st_size > limit:
        raise ValueError("invalid comparison file")
    return path.read_text(encoding="utf-8")


def _directory(root: Path) -> Path:
    path = root / _TAG
    if path.resolve() != path:
        raise ValueError("invalid comparison directory")
    return path


def enable(root: Path, mode: str) -> None:
    if mode not in ("stdin", "loopback") or not all(
        (root / n).is_file()
        for n in (
            ".fixture",
            ".purpose",
            ".format-buttons",
            ".discover",
            ".table-dialogs",
            ".socket",
        )
    ):
        raise ValueError("comparison requires a private table workflow")
    folder = _directory(root)
    folder.mkdir()
    _emit(folder / "mode", mode)


def _question(request: ModelRequest) -> str:
    from runtime.execution.suckers.computer_table_dialogs import _PROMPT
    from runtime.execution.suckers.computer_workflow import _OUTPUT, _RELATIONS

    if (
        request.tools
        or request.images_b64
        or request.require_tool_use
        or [m.role for m in request.messages] != ["system", "user"]
        or not all(isinstance(m.content, str) for m in request.messages)
    ):
        raise ValueError("only generated text planning calls may be compared")
    instruction, data = (str(m.content) for m in request.messages)
    if len(data) > 4800 or len(instruction) > 2400 or any(c in data for c in ("\\", "/", "\x00")):
        raise ValueError("unexpected planning context")
    if instruction in (_RELATIONS, _OUTPUT):
        stage = "dependency"
    else:
        obj = json.loads(data)
        if not isinstance(obj, dict):
            raise ValueError("missing planning object")
        keys = set(obj)
        if instruction.startswith(_PROMPT) and keys - {"hint"} == {
            "target",
            "already_loaded",
            "missing_inputs",
            "commands",
        }:
            stage = "transfer"
        elif instruction.startswith(_PREFIX) and keys == {"inspect_windows"}:
            stage = "inspect"
        elif instruction.startswith(_PREFIX) and keys in (
            {"output_order", "window_offers"},
            {"next_output", "window_offers"},
            {"file_to_create", "window_offers"},
        ):
            stage = "assign"
        elif instruction.startswith(_PREFIX) and keys in (
            {"next_output", "export_buttons"},
            {"file_to_create", "export_buttons"},
        ):
            stage = "export"
        else:
            raise ValueError("unknown planning stage")
    output = json.dumps(
        dict(stage=stage, instruction=instruction, data=data, budget=request.max_tokens),
        ensure_ascii=False,
        separators=(",", ":"),
    )
    if len(output.encode()) > 20000 or re.search(r"[\x7f-\x9f]", output):
        raise ValueError("unexpected question")
    return output


def service(root: Path, sequence: int) -> int:
    folder = _directory(root)
    path = folder / f"q{sequence}"
    if not path.is_file():
        return sequence
    question = _get(path, 20000)
    if sequence > _MAX or any(ord(c) < 32 or 0x7F <= ord(c) <= 0x9F for c in question):
        raise ValueError("unexpected comparison request")
    print(f"desktop-input {sequence} {question}", flush=True)
    answer = sys.stdin.readline(513)
    if not answer.endswith("\n") or not answer.strip() or len(answer) > 512:
        raise ValueError("one bounded reply required")
    _emit(folder / f"a{sequence}", json.dumps([_hash(question), answer.strip()]))
    return sequence + 1


class DesktopPair:
    def __init__(self, root: Path) -> None:
        self.folder = _directory(root)
        self.mode = _get(self.folder / "mode", 20) if self.folder.is_dir() else ""
        self.turns: list[dict[str, Any]] = []
        if self.mode not in ("", "loopback", "stdin"):
            raise ValueError("invalid comparison mode")

    def decide(self, router: Any, request: ModelRequest) -> ModelResponse:
        if not self.mode:
            return router.call(request)
        question = _question(request)
        digest = _hash(question)
        i = len(self.turns) + 1
        if i > _MAX:
            raise ValueError("too many decisions")
        started = time.monotonic()
        if self.mode == "stdin":
            _emit(self.folder / f"q{i}", question)
            answer = self.folder / f"a{i}"
            while not answer.is_file():
                if time.monotonic() - started > 90:
                    raise TimeoutError("no comparison reply")
                time.sleep(0.045)
            echo, reply = json.loads(_get(answer, 4096))
            if echo != digest or not isinstance(reply, str) or not 0 < len(reply) <= 512:
                raise ValueError("wrong comparison reply")
            response = ModelResponse(text=reply)
        else:
            response = router.call(request)
        self.turns.append(
            {
                "stage": json.loads(question)["stage"],
                "question_sha256": digest,
                "answer_sha256": _hash(response.text.strip()),
                "duration_ms": round((time.monotonic() - started) * 1000),
            }
        )
        return response

    def summary(self, total: int, inspections: int, transfers: int) -> dict[str, Any]:
        stages = [t["stage"] for t in self.turns]
        return dict(
            planner=self.mode,
            protocol="native_files",
            decisions=self.turns,
            complete=bool(
                total == len(self.turns)
                and set(stages) == {"dependency", "inspect", "assign", "transfer", "export"}
                and stages.count("transfer") == transfers
                and sum(stages.count(s) for s in ("assign", "inspect", "export")) == inspections
            ),
        )
