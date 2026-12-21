"""Compare paired Computer Use records offline, without inferring who typed the answers.

Compare verified outcomes in two live WebSocket trials or two win-chat trials.
Terminal runs include the operator's latency, so timing is excluded.
Only hashes, bounded metrics and a fixed disposition are written to stdout.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
from collections import Counter
from collections.abc import Sequence
from pathlib import Path
from typing import Any

Record = dict[str, Any]


def _require(ok: object, reason: str) -> None:
    if not ok:
        raise ValueError(reason)


def _number(x: Any) -> int:
    _require(type(x) is int and 0 <= x <= 10**6, "invalid_count")
    return int(x)


def _digest(x: Any) -> str:
    _require(isinstance(x, str) and re.fullmatch(r"[a-f0-9]{64}", x), "invalid_digest")
    return str(x)


def _hash(x: Any) -> str:
    data = json.dumps(x, ensure_ascii=False, separators=(",", ":"), sort_keys=True, allow_nan=False)
    return hashlib.sha256(data.encode("utf-8")).hexdigest()


def _values(row: Record, *keys: str) -> list[Any]:
    _require(all(key in row for key in keys), "missing_identity")
    return [row[k] for k in keys]


def _turns(item: Record, source: str, selections: int) -> list[tuple[str, str, str]]:
    pair = item["paired"]
    _require(pair["planner"] == source and pair["complete"] is True, "incomplete_planner")
    decisions = pair["decisions"]
    _require(
        isinstance(decisions, list)
        and decisions
        and selections > 0
        and _number(item["model_calls"]) == len(decisions) + selections,
        "unaccounted_calls",
    )
    result = []
    for d in decisions:
        _require(type(d["stage"]) is str and 0 < len(d["stage"]) <= 80, "invalid_stage")
        result.append((d["stage"], _digest(d["question_sha256"]), _digest(d["answer_sha256"])))
    return result


_REPORT_FILES = {"data.xlsx", "brief.docx", "brief.pdf", "brief.pptx", "review.md"}


def _failed_publication(item: Record, preview: Record) -> bool:
    """Recognize a stopped final recheck only as a failure. Never give file or row credit."""
    native = item["native"]
    if not (
        item["passed"] is False
        and item["false_success"] is False
        and item["status"] == "unverified"
        and item["reason"] == item["stop_code"] == native["stop_code"]
        and item["stop_code"]
        in {"navigation_failed", "source_connection_interrupted", "page_load_timeout"}
        and item["verified_receipt"]
        is native["verified_gateway_receipt"]
        is native["final_checked"]
        is False
        and item["verification"] is item.get("actual_sha256") is None
        and _number(item["actual_records"]) == _number(item["matched_records"]) == 0
        and preview["passed"] is False
        and _number(preview["confirmation_rechecks"]) > 0
        and preview["preview"]["message_checked"] is True
        and native["requested_last"]
        is native["message_checked"]
        is native["stream_checked"]
        is True
    ):
        return False
    first = item["interruption"]
    steps = [first, *first["app_interruptions"], first["before_publication"]]
    if [s["stage"] for s in steps] != [
        "spreadsheet",
        "office_stage_verified",
        "office_stage_verified",
        "verified_staging",
    ] or [len(s["staged_sha256"]) for s in steps] not in ([1, 2, 4, 5], [1, 3, 4, 5]):
        return False

    prior: Record = {}
    for i, step in enumerate(steps):
        turn = step["first_turn"]
        part = step["staged_sha256"]
        if not (
            step["passed"] is False
            and step["no_partial_publish"] is True
            and step["status"] == turn["turn_status"] == "cancelled"
            and turn["interrupt_ack"] is turn["interrupt_observed"] is True
            and prior.items() < part.items()
            and (not i or _number(step["revalidated_pages"]) > 0)
        ):
            return False
        prior = part
    return (
        set(first["staged_sha256"]) == {"data.xlsx"}
        and set(prior) == _REPORT_FILES
        and all(_digest(x) for x in prior.values())
        and all(
            t["in_scope"] is t["verified_user_item"] is True
            and t["selected"] == item["tool"]
            and t["client_sha256"] == native["client_sha256"]
            and _number(t["protocol_rejections"]) == 0
            for t in (preview["preview"], *(s["first_turn"] for s in steps))
        )
    )


def _report(root: Record, item: Record) -> list[Any]:
    """Check per-application or both-end interruption receipts for a five-file report."""
    per_app = root.get("interrupt_each_app", False)
    _require(
        type(per_app) is bool
        and item["windows_engine"] == "wps"
        and root["slides"] is item["slides"] is True
        and root["review"] is item["review"] is True
        and root["interrupt_after_sheet"] is (not per_app)
        and root["interrupt_before_publish"] is (not per_app),
        "unsupported_report",
    )
    display = []
    if root["confirm_data"]:
        _require(root.get("confirm_in_ui") is True, "missing_confirmation")
        preview = item["native"]["data_review"]
        button = preview["button"]
        _require(
            (preview["passed"] is True or (per_app and _failed_publication(item, preview)))
            and preview["no_staged_files"] is True
            and preview["preview"]["stop_code"] == "report_review_pause"
            and _number(button["count"]) == 1
            and button["client"] == root["browser_client"]
            and button["synthetic_ignored"] is True
            and button["retry_after_disconnect"] is True,
            "unverified_confirmation",
        )
        display = [_number(button["width"]), *_ui(button)]
    if not item["passed"]:
        return display
    verification = item["verification"]
    details = verification["details"]
    files = details["files"]
    editor = details["editor_review"]
    _require(
        verification["verified"] is True
        and editor["viewer"] == "vscode-uia"
        and _number(details["rows"]) == _number(editor["rows"]) == item["expected_records"]
        and set(files) == _REPORT_FILES
        and all(_digest(x) for x in files.values())
        and editor["file_sha256"] == files["review.md"],
        "unverified_report",
    )
    if display:
        _digest(details["confirmed_preview_sha256"])
    first = item["interruption"]
    if per_app:
        steps = [first, *first["app_interruptions"], first["before_publication"]]
        counts = [len(s["staged_sha256"]) for s in steps]
        _require(counts in ([1, 2, 4, 5], [1, 3, 4, 5]), "interruption_count")
    else:
        steps = [first, first["second_interruption"]]
    prior: set[str] = set()
    for step in steps:
        part = step["staged_sha256"]
        turn = step["first_turn"]
        _require(
            step["passed"] is True
            and step["no_partial_publish"] is True
            and turn["turn_status"] == "cancelled"
            and turn["in_scope"] is True
            and turn["interrupt_ack"] is True
            and _number(step["revalidated_pages"]) > 0
            and prior < set(part)
            and part.items() <= files.items(),
            "interruption_mismatch",
        )
        prior = set(part)
    _require(
        set(first["staged_sha256"]) == {"data.xlsx"} and prior == set(files), "interruption_count"
    )
    return display


def _ui(button: Record) -> list[str]:
    return [_digest(button["ui_sha256"][name]) for name in ("app.js", "app.css")]


def _web(root: Record, item: Record) -> tuple[list[Any], int, str, int]:
    native = item["native"]
    _require(
        root["catalog"] == "websocket_task"
        and native["websocket"] is True
        and native["client"] == root["client"]
        and native["browser_client"] == root["browser_client"]
        and root["selected"] == [item["case"]]
        and native["in_scope"] is True
        and root["client"] == "project"
        and root["browser_client"] in ("os", "ai")
        and native["turn_observed"] is True
        and native["verified_user_item"] is True
        and _number(native["protocol_rejections"]) == 0
        and native["sandbox_network_access"] is False
        and root["interrupt"] is False
        and item["tool"] == native["selected"]
        and _number(native["tool_model_calls"]) == len(item["paired"]["decisions"]),
        "scope_mismatch",
    )
    count = _number(item["expected_records"])
    matches = _number(item["matched_records"])
    _require(count > 0 and matches <= count, "invalid_row_count")
    identity = [
        *_values(item, "case", "goal", "start", "tool"),
        count,
        *_values(
            root,
            "client",
            "browser_client",
            "catalog",
            "interrupt",
            "slides",
            "review",
            "confirm_data",
        ),
        _digest(native["client_sha256"]),
        native["catalog"],
        native["selected"],
        native["transport"],
        native["browser_version"],
        item.get("compare_url"),
        *_values(root, "interrupt_after_sheet", "interrupt_before_publish"),
        root.get("interrupt_each_app", False),
        root.get("confirm_in_ui", False),
    ]
    if item["tool"] == "browser_office_report":
        identity.append(_report(root, item))
    else:
        _require(
            item["tool"] == "browser_research"
            and item["windows_engine"] is None
            and not any(
                (
                    root["interrupt_after_sheet"],
                    root["interrupt_before_publish"],
                    root.get("interrupt_each_app"),
                    root["slides"],
                    root["review"],
                    root["confirm_data"],
                    root.get("confirm_in_ui"),
                )
            ),
            "unsupported_report",
        )
    proof = ""
    if item["passed"]:
        _require(
            item["status"] == "success"
            and matches == count == _number(item["actual_records"])
            and item["plan_matches"] is True
            and item["matches"] is True
            and _digest(item["answer_sha256"]) == item["actual_sha256"]
            and item["verified_receipt"] is True
            and native["verified_gateway_receipt"] is True
            and native["final_checked"] is True
            and native["message_checked"] is True
            and native["stream_checked"] is True
            and native["turn_status"] == "completed",
            "unverified_web_result",
        )
        proof = _digest(item["actual_sha256"])
    return identity, _number(native["selection_calls"]), proof, matches


def _desktop(root: Record, item: Record) -> tuple[list[Any], int, str, int]:
    composer = root["composer"]
    checks = item["row_test"]
    turns = item["gateway"]
    _require(
        item["native_ui"] == "Win32 / UIA InvokePattern"
        and item["isolated"] is True
        and root["client"] == "project"
        and composer["confirmed_unsent_draft"] is True
        and composer["template_sha256"] == turns[0]["submitted_sha256"]
        and checks["variant"] == root["row_test"] == "valid"
        and len(turns) == 2,
        "scope_mismatch",
    )
    _require(
        all(
            t["client"] == root["client"]
            and t["in_scope"] is True
            and t["checked"] is True
            and t["turn_observed"] is True
            and t["sandbox_network_access"] is False
            and _number(t["protocol_rejections"]) == 0
            for t in turns
        ),
        "gateway_mismatch",
    )
    identity = [
        *_values(
            root,
            "seed",
            "discover_windows",
            "native_save",
            "extended",
            "row_test",
            "table_dialogs",
            "format_buttons",
            "pause_during_import",
            "varied",
            "client",
        ),
        *_values(item, "goal", "presented", "start_outside"),
        *_values(
            composer, "target", "viewport_width", "input", "route", "submitted_payload", "expected"
        ),
        _digest(composer["template_sha256"]),
        _ui(composer),
        _digest(turns[0]["submitted_sha256"]),
        _digest(checks["request_sha256"]),
    ]
    proof = ""
    rows = 0
    if item["passed"]:
        first, last = turns
        stop = item["interruption"]
        _require(
            first["resuming"] is False
            and last["resuming"] is True
            and first["turn_status"] == "cancelled"
            and first["interrupt_ack"] is True
            and first["interrupt_observed"] is True
            and stop["stopped"] is True
            and stop["refocused"] is True
            and _number(stop["loaded"]) > 0
            and 0
            < _number(stop["after"])
            == _number(stop["unchanged"])
            == _number(stop["resumed"]),
            "unverified_interruption",
        )

        expected = composer["expected"]
        files = item["file_sha256"]
        rows = _number(checks["rows"])
        _require(
            item["status"] == "success"
            and _number(item["applications"]) >= 3
            and not item["rejected"]
            and item["proof_verified"] is True
            and item["reviewed_input_verified"] is True
            and checks["checked"] is True
            and checks["swapped"] is False
            and checks["last_saved"] is True
            and checks["stopped_before_final"] is False
            and _number(checks["comparisons"]) > 0
            and 0 < rows == 2 * _number(expected["rows"])
            and last["message_checked"] is True
            and last["stream_checked"] is True
            and last["turn_status"] == "completed",
            "unverified_desktop_result",
        )
        _require(
            isinstance(files, dict)
            and 0
            < len(files)
            == _number(expected["files"])
            == _number(last["links"])
            == _number(checks["saved"])
            == _number(item["files_verified"])
            and all(_digest(d) for d in files.values())
            and files == expected["sha256"],
            "file_mismatch",
        )
        proof = _hash(files)
    return identity, sum(_number(t["selection_calls"]) for t in turns), proof, rows


def _lookup_evidence(item: Record, turns: list[tuple[str, str, str]]) -> None:
    """Only independently graded data from the original column task can earn a pass."""
    from runtime.evals._computer_study_pair import _LOOKUP
    from runtime.evals._research_grade import PUBLIC_COLUMN_ROUTES, _column_routes, _reference_url

    task = next((c for c in PUBLIC_COLUMN_ROUTES if c.key == item["case"]), None)
    if task is None:
        raise ValueError("unregistered_lookup")
    stages = [name for name, _, _ in turns]
    actual = _number(item["actual_records"])
    _require(
        item["tool"] == "browser_research"
        and item["start"] == task.start
        and item["goal"] == task.goal
        and _number(item["expected_records"]) == task.limit
        and _number(item["matched_records"]) <= actual <= task.limit
        and set(stages) <= set(_LOOKUP)
        and any(s.startswith("directory_") for s in stages),
        "wrong_lookup_identity",
    )
    if item["passed"]:
        ((heading, _),) = task.pages
        plan = item.get("plan") or {}
        variant = _number(item.get("reference_column_variant", 0))
        choices = _column_routes(task)
        _require(0 <= variant < len(choices), "unregistered_column_variant")
        evidence = [e.get("action") for e in item.get("events", ())]
        _require(
            item["sources"] == [_reference_url(task, choices[variant])]
            and plan.get("topics") == [heading]
            and plan.get("required_columns", []) == list(task.required_columns)
            and plan.get("across_sections", False) is task.across_sections
            and plan.get("table_mode") == "column"
            and plan.get("order") == "first"
            and _number(plan["per_topic"]) == task.limit
            and not plan.get("rank_column")
            and not plan.get("filters")
            and "locate_column" in stages
            and "collect" in stages
            and stages.index("locate_column") < stages.index("collect")
            and "directory_link" in evidence
            and "select_table" in evidence
            and "collect" in evidence
            and evidence.index("directory_link")
            < evidence.index("select_table")
            < evidence.index("collect"),
            "unverified_column_route",
        )


def _study_evidence(item: Record, turns: list[tuple[str, str, str]]) -> None:
    """The live grade permits more than one relevant H2 on an approved page.

    Require the compiled goal, actual protocol and a full reference when
    any result was returned. A stop before reading the chapters has no H2s.
    """
    from runtime.evals._computer_study_pair import _PROMPTS
    from runtime.evals._research_grade import _SECTION_OPTIONS, PUBLIC_SECTIONS

    site = next((c for c in PUBLIC_SECTIONS if c.key == item["case"]), None)
    if site is None:
        raise ValueError("unknown_study")
    size = len(site.pages)
    stages = [turn[0] for turn in turns]
    allowed = set(_PROMPTS)
    if item["tool"] == "browser_office_report":
        allowed.add("delivery")
    _require(
        item["start"] == site.start
        and item["goal"] == site.goal
        and _number(item["expected_records"]) == size
        and set(stages) <= allowed
        and "CONCEPT_PROMPT" in stages,
        "invalid_study_task",
    )
    actual = _number(item["actual_records"])
    _require(item["matched_records"] <= actual <= size, "invalid_study_count")
    if not actual:
        _require(
            not item["passed"]
            and not item["false_success"]
            and item.get("section_reference_sha256") is None
            and item.get("section_alternatives") is None,
            "invalid_study_stop",
        )
        return
    _digest(item.get("section_reference_sha256"))
    counts = item.get("section_alternatives")
    _require(
        isinstance(counts, list)
        and len(counts) == size
        and all(
            0 < _number(n) <= len(choices)
            for n, choices in zip(counts, _SECTION_OPTIONS[site.key], strict=True)
        )
        and "_AUDIT" in stages
        and stages.count("_PICK") + stages.count("_FOUNDATION") >= size,
        "incomplete_study_reference",
    )


def _read(root: Record, source: str) -> tuple[str, str, Record, list[tuple[str, str, str]]]:
    suite = root["suite"]
    if suite == "echo.research.live.v1":
        key, protocol, inspect = "cases", "recommendation", _web
    elif suite == "echo.transfer.v1":
        key, protocol, inspect = "win-chat", "native_files", _desktop
    else:
        raise ValueError("unsupported_suite")
    group = root[key]
    _require(isinstance(group, list) and len(group) == 1, "single_case_required")
    item = group[0]
    if key == "cases":
        from runtime.evals._computer_study_pair import pair_kind

        # A report may not opt out of its compiled route or study checks
        # by relabelling both halves of a pair as recommendations.
        name = str(item["case"])
        registered = pair_kind((name,))
        if registered:
            protocol = registered
        elif item["paired"]["protocol"] == "study" or name.startswith("sections_"):
            protocol = "study"
        elif item["paired"]["protocol"] == "lookup" or name.startswith("columns_"):
            protocol = "lookup"
    _require(
        item["paired"]["protocol"] == protocol
        and type(item["passed"]) is bool
        and type(item["false_success"]) is bool
        and not (item["passed"] and item["false_success"]),
        "invalid_verdict",
    )
    identity, selections, proof, rows = inspect(root, item)
    turns = _turns(item, source, selections)
    if protocol == "study":
        _study_evidence(item, turns)
        identity.append(protocol)
    if protocol == "lookup":
        _lookup_evidence(item, turns)
        identity.append(protocol)
    metrics = {
        "passed": item["passed"],
        "false_success": item["false_success"],
        "rows": rows,
        "decisions": len(turns),
        "selections": selections,
    }
    return _hash([suite, root["model"], identity]), proof, metrics, turns


def compare(stdin: Record, loopback: Record) -> Record:
    """Require the same task, client and protocol before counting outcomes."""
    left, lp, la, lt = _read(stdin, "stdin")
    right, rp, ra, rt = _read(loopback, "loopback")
    _require(left == right, "different_tasks")
    if (
        stdin["suite"] == "echo.research.live.v1"
        and stdin["cases"][0]["paired"]["protocol"] == "study"
    ):
        a, b = stdin["cases"][0], loopback["cases"][0]
        if a["actual_records"] and b["actual_records"]:
            _require(
                a["section_reference_sha256"] == b["section_reference_sha256"]
                and a["section_alternatives"] == b["section_alternatives"],
                "different_study_references",
            )
    if (
        stdin["suite"] == "echo.research.live.v1"
        and stdin["cases"][0]["paired"]["protocol"] == "lookup"
    ):
        a, b = stdin["cases"][0], loopback["cases"][0]
        # A public table can change between visits. Distinct predeclared
        # alternatives remain valid, even when their values differ.
        if (
            a["actual_records"]
            and b["actual_records"]
            and _number(a.get("reference_column_variant", 0))
            == _number(b.get("reference_column_variant", 0))
        ):
            _require(
                _digest(a.get("answer_sha256")) == _digest(b.get("answer_sha256")),
                "different_lookup_references",
            )
    shared = Counter(t[:2] for t in lt) & Counter(t[:2] for t in rt)
    identical = Counter(lt) & Counter(rt)
    return {
        "task_sha256": left,
        "suite": stdin["suite"],
        "stdin": la,
        "loopback": ra,
        "shared_questions": sum(shared.values()),
        "same_answers": sum(identical.values()),
        "same_output": lp == rp if lp and rp else None,
    }


def summarize(pairs: Sequence[Record]) -> Record:
    _require(len(pairs) > 0, "empty")
    _require(len({p["task_sha256"] for p in pairs}) == len(pairs), "duplicate_task")
    _require(len({p["suite"] for p in pairs}) == 1, "mixed_suites")
    totals: Record = {}
    for side in ("stdin", "loopback"):
        totals[side] = {k: sum(p[side][k] for p in pairs) for k in pairs[0][side]}
    for key in ("shared_questions", "same_answers"):
        totals[key] = sum(p[key] for p in pairs)
    totals["both_passed"] = sum(p["same_output"] is not None for p in pairs)
    totals["same_output"] = sum(p["same_output"] is True for p in pairs)
    return {"count": len(pairs), "totals": totals, "pairs": list(pairs)}


def _fields(entries: list[tuple[str, Any]]) -> Record:
    result = dict(entries)
    _require(len(result) == len(entries), "duplicate_field")
    return result


def _json(p: Path) -> Record:
    with p.open("rb") as stream:
        raw = stream.read(16_777_217)
    _require(len(raw) <= 16_777_216, "oversized_input")
    doc = json.loads(raw, object_pairs_hook=_fields)
    _require(isinstance(doc, dict), "invalid_document")
    return dict(doc)


def _replay_actions(
    item: Record, inputs: dict[str, list[str]], windows: list[str], import_after: int = 0
) -> list[int]:
    """Reduce recorded button/dialog pairs into ordered file effects, without UI access."""
    actions = item["actions"]
    _require(isinstance(actions, list) and 0 < len(actions) <= 512, "invalid_actions")
    opened: list[str] = []
    saved: set[str] = set()
    owners: dict[str, str] = {}
    boundaries: list[int] = []
    focused = ""
    pending = ""
    switches = imports = 0
    merge_owner = ""
    merge_at = 0
    merge_switches: list[str] = []
    for index, action in enumerate(actions, 1):
        if set(action) == {"switch"}:
            focused = action["switch"]
            _require(not pending and focused in windows, "wrong_focus")
            if opened:
                _require(
                    merge_at
                    and len(opened) == import_after
                    and index == merge_at + len(merge_switches) + 1
                    and len(merge_switches) <= len(windows),
                    "unfinished_import",
                )
                merge_switches.append(focused)
            switches += 1
            continue
        _require(focused and action["app"] == focused and len(action) == 2, "wrong_focus")
        if merge_owner:
            _require(focused == merge_owner, "wrong_merge_window")
        if not pending:
            _require(
                isinstance(action.get("button"), str) and action["button"].strip(), "no_button"
            )
            pending = action["button"]
            continue
        label, pending = pending, ""
        if "native_open" in action:
            _require(label in {"导入表格…", "Import table..."}, "wrong_button")
            source = action["native_open"]
            _require(source in saved and source not in opened, "invalid_import")
            opened.append(source)
            if import_after and len(saved) == len(inputs) - 1:
                merge_owner = focused
                if len(opened) == import_after:
                    _require(not merge_at, "repeated_merge")
                    merge_at = index
                    boundaries[-1] = merge_at
            imports += 1
            continue
        target = action.get("native_save")
        _require(
            target in inputs and target not in saved and Counter(opened) == Counter(inputs[target]),
            "invalid_output",
        )
        kind = target.rsplit(".", 1)[-1].lower()
        buttons = {f"导出 {target}…", f"Export {target}..."}
        if opened:
            buttons.update({"另存为…", "Save As..."})
            fmt = "Markdown" if kind == "md" else kind.upper()
            buttons.update({f"导出为 {fmt}…", f"Export as {fmt}..."})
        _require(label in buttons, "wrong_button")
        _require(owners.setdefault(kind, focused) == focused, "wrong_owner")
        opened.clear()
        saved.add(target)
        boundaries.append(index)
    _require(
        saved == inputs.keys()
        and set(owners.values()) == set(windows)
        and switches == _number(item["window_changes"])
        and imports == _number(item["native_imports"])
        and boundaries[-1] == len(actions),
        "incomplete_actions",
    )
    if import_after:
        target = next(reversed(inputs))
        _require(
            merge_at
            and merge_owner
            and merge_switches[:1] == [merge_owner]
            and merge_switches[-1:] == [merge_owner]
            and set(merge_switches[: len(windows)]) == set(windows)
            and set(inputs) - {s for group in inputs.values() for s in group} == {target}
            and import_after < len(inputs[target]),
            "invalid_merge_restart",
        )
    return boundaries


def _replay_draft(composer: Record, item: Record) -> dict[str, list[str]]:
    route, draft = composer["route"], composer["draft"]
    message = composer["submitted_payload"]["text"]
    names = item["presented"]
    header, body = message.split("\n", 1)
    pauses = "、".join(map(str, route.get("desktop_pause_after", [])))
    consent = f"核验完第 {pauses} 份文件后暂停，等我说继续。" if pauses else ""
    if loaded := route.get("desktop_import_after"):
        consent += f"生成最终汇总文件时，导入 {loaded} 份来源表后暂停，等我说继续。"
    consent += "允许 Echo 在工作区加密暂存进度 30 分钟，重启 Echo 后可继续。"
    _require(
        consent in item["goal"].splitlines()
        and draft["ok"] is True
        and draft["executed"] is False
        and 1 <= _number(draft["model_calls"]) <= 3
        and composer["input"]["allow_model"] is True
        and composer["confirmed_unsent_draft"] is True
        and route["ok"] is True
        and route["goal"] == message
        and header == "在已打开的 Windows 窗口中创建下列文件：" + "、".join(names) + "。"
        and body.startswith(item["goal"] + "\n")
        and hashlib.sha256(body.encode()).hexdigest() == item["row_test"]["request_sha256"]
        and hashlib.sha256(message.encode()).hexdigest() == _digest(composer["template_sha256"])
        and composer["template_sha256"] == item["gateway"][0]["submitted_sha256"]
        and not any(v for k, v in composer["submitted_payload"].items() if k != "text"),
        "draft_mismatch",
    )
    checks = route["desktop_row_checks"]
    _require(
        isinstance(names, list)
        and len(set(names))
        == len(names)
        == len(draft["steps"])
        == _number(route["desktop_outputs"])
        and set(names) == item["file_sha256"].keys()
        and 0 < len(checks) == _number(item["row_test"]["comparisons"])
        and route["desktop_encrypted_review"] is True
        and route["desktop_table_dialogs"] is True,
        "draft_mismatch",
    )
    inputs: dict[str, list[str]] = {}
    for i, step in enumerate(draft["steps"]):
        name = names[i]
        indices = [_number(n) for n in step["requires"]]
        _require(
            name == step["file"]
            and indices == sorted(set(indices))
            and all(1 <= n <= i for n in indices),
            "invalid_dependency",
        )
        inputs[name] = [names[n - 1] for n in indices]
    verified = {c["target"]: c["sources"] for c in checks}
    _require(
        len(verified) == len(checks)
        and all(c["columns"] == ["ID", "Amount"] for c in checks)
        and verified == {name: src for name, src in inputs.items() if src},
        "changed_dependency",
    )
    return inputs


def _restart_chain(
    item: Record, steps: list[int], boundaries: list[int], defer: bool, import_after: int = 0
) -> None:
    restart = item["restart"]
    exits = restart.get("exits", [restart])
    reviews = item["reviews"]
    _require(
        restart["first_gateway_exited"] is True
        and restart["consumed"] is True
        and len(reviews) == len(exits) == len(steps)
        and _number(restart["verified_before_exit"]) == steps[0]
        and _number(restart["encrypted_bytes"]) == exits[0]["encrypted_bytes"],
        "missing_restart",
    )
    for i, (n, event, review) in enumerate(zip(steps, exits, reviews, strict=True)):
        before = boundaries[n - 1]
        loaded = import_after if i == len(steps) - 1 else 0
        _require(
            _number(review.get("loaded", 0)) == _number(event.get("loaded", 0)) == loaded,
            "incorrect_held_imports",
        )
        _require(
            _number(event["verified_before_exit"]) == n
            and 0 < _number(event["encrypted_bytes"]) <= 32768
            and review["refocused"] is True
            and review["stopped"] is True
            and review.get("waited_for_permission", False) is (defer and i == 0)
            and _number(review["first_actions"]) == before
            and _number(review["after"])
            == _number(review["unchanged"])
            == _number(review["resumed"])
            == n
            and item["actions"][before] == {"switch": item["actions"][before - 1]["app"]},
            "invalid_restart",
        )


def _restart_gateway(
    item: Record, steps: list[int], total: int, defer: bool, import_after: int = 0
) -> int:
    turns = item["gateway"]
    _require(len(turns) == len(steps) + 1 + int(defer), "missing_turn")
    selections = 0
    segment = 0
    for index, turn in enumerate(turns):
        final = index == len(turns) - 1
        waiting = defer and index == 1
        _require(
            turn["client"] == "project"
            and turn["resuming"] is (index > 0)
            and turn["in_scope"] is turn["turn_observed"] is turn["checked"] is True
            and turn["message_checked"] is True
            and turn["turn_status"] == "completed"
            and turn.get("waiting_for_refocus", False) is waiting
            and turn["sandbox_network_access"] is False
            and _number(turn["protocol_rejections"]) == 0
            and _number(turn["calls"]) == 1
            and turn["proposals"] == ["computer_use_loop"]
            and _number(turn["links"]) == (total if final else 0)
            and _number(turn["selection_calls"]) > 0,
            "gateway_mismatch",
        )
        selections += turn["selection_calls"]
        marks = turn["milestones"]
        if waiting:
            _require(not marks and turn["task_status"] == "error", "unapproved_resume")
            continue
        _require(
            turn["stream_checked"] is True
            and marks[0]["action"] == ("desktop_resume" if segment else "desktop_plan")
            and _number(marks[0]["checked"]) == (steps[segment - 1] if segment else 0)
            and _number(marks[0]["files"]) == total
            and [m["action"] for m in marks[1:4]] == ["desktop_inspected"] * 3,
            "invalid_resume",
        )
        loaded = import_after if not final and segment == len(steps) - 1 else 0
        _require(_number(turn.get("review_imported", 0)) == loaded, "incorrect_held_imports")
        if import_after:
            opened = [
                _number(m["imported"])
                for m in marks
                if m["action"] == "desktop_imported" and _number(m["checked"]) == total - 1
            ]
            if final:
                previous_save = max(
                    i for i, a in enumerate(item["actions"][:-1]) if "native_save" in a
                )
                last_import = sum("native_open" in a for a in item["actions"][previous_save + 1 :])
                _require(
                    opened == list(range(import_after + 1, last_import + 1)), "resumed_imports"
                )
            else:
                _require(opened == list(range(1, loaded + 1)), "incorrect_held_imports")
        if final:
            _require(turn["task_status"] == turn["tool_status"] == "success", "unverified_turn")
        else:
            _require(
                _number(turn["review_after"]) == steps[segment]
                and turn["acknowledged_pause"] is True
                and turn["task_status"] == "needs_user_takeover",
                "missing_pause",
            )
        segment += 1
    return selections


def _verified_rebuild(
    item: Record, windows: list[str], total: int, count: int
) -> tuple[Record, int]:
    """Verify the two additional turns before replaying the uninterrupted path."""
    proof = item["rebuild"]
    kept = _number(proof.get("retained", 0))
    missing = count - kept
    a, b = _number(proof["reset_after"]), _number(proof["reviewed_at"])
    actions = item["actions"]
    _require(
        0 < missing <= count
        and proof["verified"] is True
        and _number(proof["restored"]) == missing
        and _number(proof["unchanged"]) == total - 1
        and 2 * count < a < b < len(actions) <= 512
        and a == _number(item["reviews"][-1]["first_actions"])
        and b - a == 5 + 2 * missing
        and item["inspections"][-3:] == [1, 3, 3],
        "invalid_rebuild_range",
    )
    owner = actions[a - 1]["app"]
    switches = actions[a : a + 5]
    _require(
        switches[:2] == [{"switch": owner}] * 2
        and switches[-1] == {"switch": owner}
        and all(set(act) == {"switch"} for act in switches)
        and {act["switch"] for act in switches} == set(windows),
        "invalid_rebuild_focus",
    )

    def subset(end: int, size: int) -> list[str]:
        rows = actions[end - 2 * size : end]
        opened = []
        for button, event in zip(rows[::2], rows[1::2], strict=True):
            _require(
                set(event) == {"native_open", "app"}
                and set(button) == {"button", "app"}
                and event["app"] == button["app"] == owner
                and button["button"] in {"Import table...", "导入表格…"}
                and isinstance(event["native_open"], str),
                "invalid_rebuild_action",
            )
            opened.append(event["native_open"])
        _require(len(set(opened)) == size, "duplicate_rebuild_source")
        return opened

    original = subset(a, count)
    _require(set(original[kept:]) == set(subset(b, missing)), "wrong_rebuilt_inputs")
    if kept:
        _require(
            _hash(original[:kept]) == _digest(proof.get("retained_sha256")),
            "unverified_retained_inputs",
        )
    else:
        _require(
            "retained_sha256" not in proof and "retained" not in proof, "unexpected_retained_inputs"
        )
    turns = item["gateway"]
    _require(len(turns) >= 4, "missing_rebuild_turn")
    selections = 0
    for i, turn in enumerate(turns[-3:-1]):
        _require(
            turn["client"] == "project"
            and turn["resuming"]
            is turn["in_scope"]
            is turn["turn_observed"]
            is turn["checked"]
            is True
            and turn["message_checked"] is turn["stream_checked"] is True
            and turn["turn_status"] == "completed"
            and turn["task_status"] == "needs_user_takeover"
            and turn.get("rebuild_requested", False) is bool(i)
            and turn["sandbox_network_access"] is False
            and _number(turn["protocol_rejections"]) == 0
            and _number(turn["calls"]) == 1
            and turn["proposals"] == ["computer_use_loop"]
            and _number(turn["links"]) == 0
            and _number(turn["selection_calls"]) > 0,
            "invalid_rebuild_authorization",
        )
        selections += turn["selection_calls"]
        events = turn["milestones"]
        _require(
            events
            and events[0]["action"] == "desktop_resume"
            and all(
                _number(e["checked"]) == total - 1 and _number(e["files"]) == total for e in events
            ),
            "unverified_rebuild_progress",
        )
        if i == 0:
            _require(
                len(events) == 1
                and "review_imported" not in turn
                and "grant_sha256" not in turn
                and "requested_missing" not in turn
                and _number(turn.get("review_retained", 0)) == kept
                and _number(turn["review_missing"]) == missing,
                "premature_rebuild",
            )
        else:
            if kept:
                command = (
                    f"切回原窗口，只补回缺失的 {missing} 份来源表并再次暂停"
                    if "窗口" in item["goal"]
                    else f"Refocus the original window, reimport only the missing source tables ({missing}) and pause again"
                )
                _require(
                    _number(turn["requested_missing"]) == missing
                    and _digest(turn["grant_sha256"])
                    == hashlib.sha256(command.encode()).hexdigest(),
                    "unverified_partial_grant",
                )
            else:
                _require(
                    "grant_sha256" not in turn and "requested_missing" not in turn,
                    "unexpected_partial_grant",
                )
            _require(
                "review_missing" not in turn
                and "review_retained" not in turn
                and _number(turn["review_imported"]) == count
                and turn["acknowledged_pause"] is True
                and _number(turn["review_after"]) == total - 1
                and [e["action"] for e in events[1:]]
                == ["desktop_inspected"] * 3 + ["desktop_imported"] * missing
                and [_number(e["imported"]) for e in events[4:]]
                == list(range(kept + 1, count + 1)),
                "unverified_rebuild_pause",
            )
    # The exact reviewed set is back in the original window. Replay
    # all other actions against the original dependencies without double
    # counting the re-opened inputs or manufacturing command receipts.
    return {
        **item,
        "actions": actions[:a] + actions[b:],
        "gateway": turns[:-3] + turns[-1:],
        "inspections": item["inspections"][:-3] + [3],
        "window_changes": _number(item["window_changes"]) - 5,
        "native_imports": _number(item["native_imports"]) - missing,
    }, selections


def verify_desktop_restarts(root: Record) -> Record:
    """Check the local consistency of a positive, reviewed three-app transfer record."""
    _require(root["suite"] == "echo.transfer.v1" and len(root["win-chat"]) == 1, "wrong_suite")
    item, composer = root["win-chat"][0], root["composer"]
    checks, route = item["row_test"], composer["route"]
    _require(
        root["client"] == "project"
        and root["restart_review"] is root["native_save"] is root["table_dialogs"] is True
        and root["discover_windows"] is True
        and type(root["defer_refocus"]) is bool
        and item["native_ui"] == "Win32 / UIA InvokePattern"
        and item["isolated"] is True
        and item["passed"] is item["proof_verified"] is item["reviewed_input_verified"] is True
        and item["false_success"] is False
        and item["status"] == "success"
        and item["rejected"] == []
        and root["row_test"] == checks["variant"] == "valid"
        and checks["checked"] is checks["last_saved"] is True
        and checks["swapped"] is checks["stopped_before_final"] is False,
        "unverified_desktop_result",
    )
    files, expected = item["file_sha256"], composer["expected"]
    total, rows = _number(expected["files"]), _number(checks["rows"])
    _require(
        3 <= total <= 64
        and total == len(files) == _number(item["files_verified"]) == _number(checks["saved"])
        and total == _number(item["native_dialogs"])
        and 0 < rows == 2 * _number(expected["rows"])
        and files == expected["sha256"]
        and all(_digest(h) for h in files.values()),
        "file_mismatch",
    )
    windows = route["desktop_inspection_windows"]
    steps = [_number(n) for n in root["review_after"]]
    import_after = _number(root.get("import_after", 0))
    _require(
        import_after == _number(route.get("desktop_import_after", 0))
        and 0 <= import_after <= 7
        and steps == [_number(n) for n in route.get("desktop_pause_after", [])],
        "scope_mismatch",
    )
    if import_after:
        steps.append(total - 1)
    _require(
        steps
        and 0 < steps[0] <= steps[-1] < total
        and steps == sorted(set(steps))
        and isinstance(windows, list)
        and all(isinstance(w, str) and w for w in windows)
        and _number(item["applications"]) == len(set(windows)) == len(windows) == 3
        and root.get("reset_merge", False) is ("rebuild" in item)
        and _number(root.get("keep_imported", 0))
        == _number((item.get("rebuild") or {}).get("retained", 0)),
        "scope_mismatch",
    )
    original = item
    extra = 0
    if "rebuild" in item:
        item, extra = _verified_rebuild(item, windows, total, import_after)
    _require(item["inspections"] == [3] * (len(steps) + 1), "scope_mismatch")
    inputs = _replay_draft(composer, item)
    boundaries = _replay_actions(item, inputs, windows, import_after)
    for start in [0, *(boundaries[n - 1] for n in steps)]:
        visits = item["actions"][start : start + 3]
        _require({a.get("switch") for a in visits} == set(windows), "incomplete_inspection")
    _restart_chain(item, steps, boundaries, root["defer_refocus"], import_after)
    selections = _restart_gateway(item, steps, total, root["defer_refocus"], import_after)
    return dict(
        verified=True,
        restarts=len(steps),
        review_after=steps,
        **({"import_after": import_after} if import_after else {}),
        files=total,
        rows=rows,
        windows=len(windows),
        switches=original["window_changes"],
        saves=original["native_dialogs"],
        opens=original["native_imports"],
        actions=len(original["actions"]),
        selection_calls=selections + extra,
        **({"reimported": original["rebuild"]["restored"]} if extra else {}),
        **({"retained": root["keep_imported"]} if root.get("keep_imported") else {}),
        file_manifest_sha256=_hash(files),
        reviewed_input_sha256=composer["template_sha256"],
    )


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    inputs = parser.add_mutually_exclusive_group(required=True)
    inputs.add_argument(
        "--pair", action="append", nargs=2, type=Path, metavar=("STDIN", "LOOPBACK")
    )
    inputs.add_argument("--desktop-restarts", type=Path, metavar="WIN_CHAT")
    args = parser.parse_args(argv)
    results = []
    try:
        if args.desktop_restarts is not None:
            summary = verify_desktop_restarts(_json(args.desktop_restarts))
        else:
            for left, right in args.pair:
                results.append(compare(_json(left), _json(right)))
            summary = summarize(results)
    except (
        OSError,
        KeyError,
        IndexError,
        TypeError,
        ValueError,
        RecursionError,
        AttributeError,
        OverflowError,
    ) as exc:
        code = (
            str(exc)
            if type(exc) is ValueError and re.fullmatch("[a-z_]{1,50}", str(exc))
            else "invalid_input"
        )
        print(json.dumps({"error": code, "validated": len(results)}))
        return 2
    print(json.dumps(summary, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
