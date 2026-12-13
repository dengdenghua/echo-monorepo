"""Run a fresh, synthetic two-source delivery through Echo across a process restart.

Default mode uses local JSON readers. --local-port runs the two extraction tasks
via Echo's actual model router against an explicitly selected loopback model.
The test owner is scripted. No model output is executed or used as a file path.
--start 40 --trials 20 selects zero-based cases 40 through 59. Each case
retains the one-based trial directory name used by earlier reports.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import multiprocessing
import os
import statistics
import sys
import tempfile
import threading
import time
from contextlib import nullcontext
from pathlib import Path

SOURCES = ("warehouse.json", "dispatch.json")
PROJECT = "reconcile"
REPORT = "reconciliation.md"


def check(ok, reason):
    if not ok:
        raise ValueError(reason)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _unique_fields(pairs):
    data = dict(pairs)
    check(len(data) == len(pairs), "duplicate source field")
    return data


def _shipped(text):
    record = json.loads(text, object_pairs_hook=_unique_fields)
    check(isinstance(record, dict), "invalid shipment record")
    value = record.get("shipped")
    check(type(value) is int and value >= 0, "invalid shipped quantity")
    return value


def extract(text, port, model):
    if not port:
        return _shipped(text), 0, 0
    import httpx
    from runtime.sensing.model_router import Message, ModelRequest, OpenAIModelRouter

    prompt = (
        "Return the value of the shipped key in this JSON object. "
        "Output a single integer.\n"
        f"{text}\nshipped ="
    )
    with httpx.Client(trust_env=False, timeout=45) as client:
        router = OpenAIModelRouter(
            base_url=f"http://127.0.0.1:{port}/v1",
            api_key="local-synthetic-eval",
            default_model=model,
            client=client,
        )
        response = router.call(
            ModelRequest(
                model=model,
                messages=[Message(role="user", content=prompt)],
                temperature=0.0,
                max_tokens=48,
            )
        )
    answer = response.text.strip()
    check(answer.isascii() and answer.isdecimal(), "model did not return a quantity")
    return int(answer), response.input_tokens, response.output_tokens


def read_sources(root, port, model):
    from runtime.execution.parallel_agents import ParallelAgentOrchestrator

    # Neither reader can finish unless the scheduler starts both.
    ready = threading.Barrier(len(SOURCES), timeout=10)

    def reader(description, *, subagent_name, **_):
        check(description in SOURCES, "unknown source")
        ready.wait()
        path = root / description
        # Bind the evidence to the bytes the reader actually saw. The source
        # may change while a local model is still generating its response.
        raw = path.read_bytes()
        count, tokens_in, tokens_out = extract(raw.decode("utf-8"), port, model)
        return json.dumps(
            dict(
                source=description,
                sha256=hashlib.sha256(raw).hexdigest(),
                count=count,
                input_tokens=tokens_in,
                output_tokens=tokens_out,
                worker=subagent_name,
            )
        )

    pool = ParallelAgentOrchestrator(
        max_concurrency=2, task_runner=reader, worker_isolation="thread"
    )
    try:
        batch = pool.dispatch(
            [
                {"task_id": name, "description": name, "subagent_name": Path(name).stem}
                for name in SOURCES
            ],
            max_concurrency=2,
        )
        deadline = time.monotonic() + 65
        while any(item.status in ("pending", "running") for item in batch.results):
            check(time.monotonic() < deadline, "reader timeout")
            time.sleep(0.02)
            batch = pool.get_batch(batch.batch_id)
        check(
            batch.completed_tasks == len(SOURCES),
            f"reader failure: {[(r.status, r.error) for r in batch.results]}",
        )
        return {r.task_id: json.loads(r.result) for r in batch.results}
    finally:
        pool.shutdown(wait=True)


def reconcile(root, data):
    check(set(data) == set(SOURCES), "missing evidence")
    lines = ["# Shipment reconciliation", ""]
    for name in SOURCES:
        entry = data[name]
        check(entry["worker"] == Path(name).stem and entry["source"] == name, "wrong source")
        raw = (root / name).read_bytes()
        check(entry["sha256"] == hashlib.sha256(raw).hexdigest(), "source changed after collection")
        check(
            type(entry["count"]) is int and entry["count"] == _shipped(raw),
            f"wrong count for {name}: {entry['count']}",
        )
        lines.append(f"- [{name}]({name}) · {entry['count']} · SHA256 `{entry['sha256']}`")
    delta = data[SOURCES[0]]["count"] - data[SOURCES[1]]["count"]
    return "\n".join([*lines, "", f"Warehouse minus dispatch = {delta}", ""])


def run_phase(root, phase, port, model, expected_fingerprint=None):
    check(phase in {"collect", "publish"}, "unknown delivery phase")
    os.environ.update(ECHO_HOME=str(root), ECHO_DATA_DIR=str(root / "data"), ECHO_KEYCHAIN="off")
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "packages/echo-runtime"))
    from runtime.projectos.acceptance import delivery_fingerprint
    from runtime.projectos.engine import ProjectEngine
    from runtime.projectos.model import Milestone, Task
    from runtime.projectos.owner_decisions import OwnerDecisionError, accept_delivery
    from runtime.projectos.store import ProjectStore

    store = ProjectStore(root / "projects")

    def collect(*_):
        check(phase == "collect", "reader replayed after restart")
        return read_sources(root, port, model)

    def publish(*_):
        check(phase == "publish", "report published before approval")
        content = reconcile(root, store.get_task("collect").output)
        report = root / REPORT
        with report.open("x", encoding="utf-8", newline="\n") as stream:
            stream.write(content)
        return {"artifact": REPORT, "sha256": digest(report)}

    engine = ProjectEngine(
        store,
        generate_milestones=lambda _: [
            Milestone(
                id="review",
                name="Review",
                goal="Check records",
                spec={"requires_owner_acceptance": True},
            ),
            Milestone(id="deliver", name="Deliver", goal="Publish report", dependencies=["review"]),
        ],
        decompose_tasks=lambda ms: [
            Task(
                id="collect", milestone_id=ms.id, type="research", goal=ms.goal, team_mode="cluster"
            )
            if ms.id == "review"
            else Task(id="publish", milestone_id=ms.id, type="analysis", goal=ms.goal)
        ],
        run_task_team=collect,
        execute_task=publish,
    )
    if phase == "collect":
        engine.plan("Reconciliation", "Compare shipments", project_id=PROJECT)
    result = engine.run(PROJECT, max_ticks=3)
    check(
        "awaiting_owner_acceptance:review" in result["history"][-1]["events"],
        f"review gate not reached: {result['history'][-1]['events']} {store.get_task('collect').output}",
    )
    check(not (root / REPORT).exists(), "early delivery")
    task = store.get_task("collect")
    check(task.attempts == 1, "unexpected retry")
    content = reconcile(root, task.output)
    fingerprint = delivery_fingerprint(store.get_milestone("review"), [task])
    if phase == "collect":
        return {"fingerprint": fingerprint, "pid": os.getpid(), "evidence": task.output}
    check(fingerprint == expected_fingerprint, "reviewed delivery changed on restart")
    try:
        accept_delivery(store, PROJECT, "review", actor="test-owner", expected_fingerprint="stale")
    except OwnerDecisionError as exc:
        check(exc.code == "DELIVERY_CHANGED", "unexpected stale review response")
    else:
        raise ValueError("stale approval accepted")
    accept_delivery(store, PROJECT, "review", actor="test-owner", expected_fingerprint=fingerprint)
    check(engine.run(PROJECT)["final_status"] == "done", "delivery failed")
    saved = ProjectStore(root / "projects")
    report = root / REPORT
    check(report.read_text("utf-8") == content, "wrong report")
    check(saved.get_task("publish").output["sha256"] == digest(report), "artifact hash mismatch")
    check(
        saved.get_task("collect").attempts == saved.get_task("publish").attempts == 1,
        "replayed work",
    )
    events = saved.events_for_project(PROJECT)
    check(
        sum(e["kind"] == "project.delivery_accepted" for e in events) == 1,
        "missing or repeated approval",
    )
    return {"fingerprint": fingerprint, "pid": os.getpid(), "report_sha256": digest(report)}


def trial(root, n, port, model):
    root.mkdir()
    counts = (42 + n * 7, 39 + n * 8)
    for index, (name, shipped) in enumerate(zip(SOURCES, counts, strict=True)):
        fields = [("ordered", max(counts) + 17), ("shipped", shipped), ("returns", n % 5)]
        offset = (n + index) % len(fields)
        record = dict(fields[offset:] + fields[:offset])
        with (root / name).open("x", encoding="utf-8") as stream:
            stream.write(json.dumps(record))
    start = time.monotonic()
    context = multiprocessing.get_context("spawn")
    results = []
    for phase in ("collect", "publish"):
        expected = results[0]["fingerprint"] if results else None
        with context.Pool(1) as worker:
            results.append(
                worker.apply_async(run_phase, (root, phase, port, model, expected)).get(timeout=150)
            )
            worker.close()
            worker.join()
    first, second = results
    check(first["fingerprint"] == second["fingerprint"], "reviewed delivery changed on restart")
    check(
        (root / REPORT)
        .read_text("utf-8")
        .endswith(f"Warehouse minus dispatch = {counts[0] - counts[1]}\n"),
        "incorrect signed difference",
    )
    return {
        "ok": True,
        "seconds": round(time.monotonic() - start, 3),
        "collect": first,
        "publish": second,
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--local-port", type=int)
    parser.add_argument("--model")
    parser.add_argument("--trials", type=int, default=1)
    parser.add_argument(
        "--start", type=int, default=0, help="First synthetic case index, zero-based (default 0)"
    )
    parser.add_argument(
        "--output", type=Path, help="New directory for synthetic inputs, reports and evidence"
    )
    args = parser.parse_args(argv)
    if args.start < 0:
        parser.error("--start must be nonnegative")
    if not 1 <= args.trials <= 100:
        parser.error("choose 1 to 100 trials")
    if args.local_port is not None and not (
        1 <= args.local_port <= 65535 and args.model and args.model.strip()
    ):
        parser.error("a valid local port and model name are required together")
    if args.model is not None and args.local_port is None:
        parser.error("--model requires --local-port")
    scratch_dir = (
        tempfile.TemporaryDirectory(prefix="echo-delivery-")
        if args.output is None
        else nullcontext()
    )
    with scratch_dir as scratch:
        output = args.output if args.output is not None else Path(scratch) / "runs"
        try:
            output.mkdir(parents=True, exist_ok=False)
        except FileExistsError:
            parser.error(f"output already exists, choose a new directory: {output}")
        rows = []
        end_exclusive = args.start + args.trials
        for case_index in range(args.start, end_exclusive):
            directory = f"trial-{case_index + 1}"
            try:
                result = trial(output / directory, case_index, args.local_port, args.model)
            except Exception as exc:
                result = {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
            rows.append({"case_index": case_index, "directory": directory, **result})
        times = sorted(r["seconds"] for r in rows if r["ok"])
        summary = {
            "mode": "local_model_extraction" if args.local_port else "json_readers",
            "model": args.model,
            "approval": "scripted_test_owner",
            "start": args.start,
            "end_exclusive": end_exclusive,
            "trials": len(rows),
            "passed": len(times),
            "success_rate": len(times) / len(rows),
            "success_median_s": statistics.median(times) if times else None,
            "success_p95_s": times[math.ceil(0.95 * len(times)) - 1] if times else None,
            "cost": None,
            "runs": rows,
        }
        payload = json.dumps(summary, ensure_ascii=False, indent=2)
        with (output / "evidence.json").open("x", encoding="utf-8", newline="\n") as stream:
            stream.write(payload + "\n")
        print(payload)
        return int(len(times) != len(rows))


if __name__ == "__main__":
    sys.exit(main())
