"""Launch a foreground, bounded Echo endurance run. No external network required."""

from __future__ import annotations

import argparse
import hashlib
import shutil
import time
import traceback
from datetime import datetime
from pathlib import Path

if __package__:
    from .capacity import await_capacity, run_worker
    from .monitor import Dashboard
    from .review import SMOKE, WEEK, coverage_issues
    from .service import REPO, Runtime, check
else:
    from capacity import await_capacity, run_worker
    from monitor import Dashboard
    from review import SMOKE, WEEK, coverage_issues
    from service import REPO, Runtime, check


def freeze(root: Path):
    """Keep the same runtime and queue code across intentional service restarts."""
    import importlib.util

    source = root / "source"
    shutil.copytree(
        REPO / "packages/echo-runtime/runtime",
        source / "runtime",
        ignore=shutil.ignore_patterns("__pycache__", "*.pyc", ".env*", ".git"),
    )
    probe = source / "queue_probe.py"
    shutil.copyfile(Path(__file__).with_name("queue_probe.py"), probe)
    with (root / "manifest.sha256").open("w", encoding="utf-8") as stream:
        for p in sorted(source.rglob("*")):
            if p.is_file():
                print(
                    hashlib.sha256(p.read_bytes()).hexdigest(), p.relative_to(source), file=stream
                )
    spec = importlib.util.spec_from_file_location("queue_snapshot", probe)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.run_cycle


def recovery(board, service):
    await_capacity(board)
    slot = service.receipt()["scheduled_for"]
    # Cross two real minute boundaries. The older missed tick must coalesce
    # into the latest tick. No clock changes, seed timestamps or simulated days.
    service.stop()
    restart_at = (int(time.time()) // 60 + 2) * 60 + 1
    wait = restart_at - time.time()
    board.event(f"计划内停服 {int(wait)} 秒，等待错过两次定时巡检")
    board.wait(wait)
    await_capacity(board)
    # A late recovery could be immediately overwritten by the next regular tick.
    # Leave the scheduler a full minute to produce an observable catch-up receipt.
    if time.time() % 60 > 10:
        board.wait(61 - time.time() % 60)
        await_capacity(board)
    board.event("正在重启隔离服务，核对持久化偏好与补跑记录")
    first_possible_slot = int(time.time()) // 60 * 60
    service.start()
    service.verify_memory()
    result = service.receipt(after=slot)
    check(result["catch_up"] is True, "重启后未合并补跑")
    recovered = datetime.fromisoformat(result["scheduled_for"]).timestamp()
    check(
        recovered >= first_possible_slot and -2 <= time.time() - recovered < 80,
        f"补跑回执不在重启后的有效时间段 · {result['scheduled_for']}",
    )
    board.event(
        f"服务已恢复，偏好保持正确，巡检合并为一份 · {slot} → {result['scheduled_for']}",
        "ok",
        restarts=1,
        catchups=1,
    )


def check_fresh_receipt(service):
    last = service.receipt()
    age = time.time() - datetime.fromisoformat(last["scheduled_for"]).timestamp()
    check(-2 <= age <= 90, "定时巡检已停止产生新回执")


def exercise(board, service):
    board.event("冻结本轮运行时代码，启动隔离的 Echo 服务")
    cycle = freeze(board.root)
    board.members = service.members
    await_capacity(board)
    service.start()
    service.seed()
    board.begin()
    board.event("实测开始，定时巡检、目标与修正后的语言偏好核对通过", "ok")
    next_queue = next_disconnect = next_restart = 0
    watch_until = 0

    def on_filled(enqueued, peak, pending):
        with board.lock:
            board.counts["peak"] = max(peak, board.counts["peak"])
            board.counts["pending"] = pending
            board.event(f"领取进程已中断，正在接管并核对 {pending} 项未完成任务", enqueued=enqueued)

    while True:
        board.wait()
        board.progress()
        start = board.elapsed()
        if start >= board.duration:
            break
        if start >= next_disconnect:
            await_capacity(board)
            board.event("正在中断测试客户端的实时连接")
            service.disconnect()
            board.event("实时连接已重新建立，心跳与记忆召回正常", "ok", reconnects=1)
            next_disconnect = (int(start // 600) + 1) * 600
        if start >= next_queue:
            await_capacity(board)
            index = board.counts["cycles"]
            size = 128 if index % 24 == 0 else 32
            board.event(f"正在压入 {size} 项协作任务，模拟领取后进程退出")
            result = cycle(
                board.root / "workers",
                index,
                size,
                source=board.root / "source",
                on_filled=on_filled,
                run_worker=lambda *args, **kwargs: run_worker(board, *args, **kwargs),
            )
            with board.lock:
                board.counts["pending"] = result["pending"]
                board.event(
                    f"{size} 份协作交付物已核对，接管 {result['requeued']} 项，用时 {result['elapsed_ms'] / 1000:.1f} 秒",
                    "ok",
                    cycles=1,
                    **{k: result[k] for k in ("processed", "duplicates", "lost")},
                )
            board._record("queue", dict(cycle=index, **result))
            next_queue = (int(start // 900) + 1) * 900
        if start >= next_restart:
            board.progress()
            recovery(board, service)
            watch_until = board.elapsed() + 90
            next_restart = (int(start // 21600) + 1) * 21600
        service.ping()
        service.get("/api/health")
        check_fresh_receipt(service)
        with board.lock:
            board.counts["checks"] += 1
            recall = board.counts["checks"] % 20 == 1
        if recall:
            service.verify_memory()
            board.event("持续监测中，服务心跳、任务回执和记忆召回正常", "ok")
        if board.elapsed() >= board.duration:
            break
        board.wait(
            min(5 if board.elapsed() < watch_until else 30, board.duration - board.elapsed())
        )
    service.ping()
    service.verify_memory()
    check_fresh_receipt(service)
    issues = coverage_issues(board.counts, board.duration)
    check(not issues, "未通过完整性或覆盖检查 · " + ", ".join(issues))
    board.wait()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=13679)
    parser.add_argument("--api-port", type=int, default=18579)
    parser.add_argument(
        "--smoke", action="store_true", help="Separate short run, never included in the seven days"
    )
    args = parser.parse_args()
    root = (
        REPO
        / "test-results/echo-endurance"
        / (("smoke-" if args.smoke else "live-") + datetime.now().strftime("%Y%m%d-%H%M%S"))
    )
    root.mkdir(parents=True, exist_ok=False)
    print("本轮记录", root, flush=True)
    board = Dashboard(root, args.port, SMOKE if args.smoke else WEEK)
    status, text = "failed", "未完成"
    try:
        service = Runtime(root, args.api_port)
        try:
            exercise(board, service)
        finally:
            service.stop()
        status, text = "passed", "短测完成" if args.smoke else "连续七天运行核验完成"
    except KeyboardInterrupt:
        status, text = "stopped", "测试已被手动停止"
    except Exception as exc:
        text = type(exc).__name__ + " · " + str(exc)[:180]
        (root / "failure.log").write_text(traceback.format_exc(), encoding="utf-8")
    finally:
        board.close(status, text)
    return int(board.status != "passed")


if __name__ == "__main__":
    raise SystemExit(main())
