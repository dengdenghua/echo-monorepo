"""Export multi-step eval trajectories into SFT, DPO, and repair-hint datasets."""

from __future__ import annotations

import json
from collections import Counter, defaultdict
from collections.abc import Iterable, Sequence
from pathlib import Path
from typing import Any


def _trial_to_chatml(trial: dict[str, Any]) -> dict[str, Any]:
    messages = trial.get("messages")
    if not isinstance(messages, list) or not messages:
        prompt = str(trial.get("prompt") or trial.get("task_id") or "")
        steps = trial.get("tool_trace") or []
        synth: list[dict[str, Any]] = [{"role": "user", "content": prompt}]
        if steps:
            synth.append(
                {
                    "role": "assistant",
                    "content": None,
                    "tool_calls": [
                        {
                            "id": f"call_{idx}",
                            "type": "function",
                            "function": {
                                "name": str(step.get("tool") or ""),
                                "arguments": json.dumps(step.get("args") or {}, ensure_ascii=False),
                            },
                        }
                        for idx, step in enumerate(steps)
                    ],
                }
            )
            for idx, step in enumerate(steps):
                synth.append(
                    {
                        "role": "tool",
                        "tool_call_id": f"call_{idx}",
                        "content": json.dumps({"ok": step.get("ok", True)}, ensure_ascii=False),
                    }
                )
        synth.append({"role": "assistant", "content": str(trial.get("final_text") or trial.get("reason") or "completed")})
        messages = synth

    return {
        "messages": messages,
        "metadata": {
            "task_id": str(trial.get("task_id") or ""),
            "category": str(trial.get("category") or ""),
            "model": str(trial.get("model") or ""),
            "ttft_ms": float(trial.get("ttft_ms") or 0.0),
            "cost_usd": float(trial.get("cost_usd") or 0.0),
            "tool_calls": int(trial.get("tool_calls") or 0),
        },
    }


def export_sft_jsonl(trials: Sequence[dict[str, Any]], output_path: Path | str) -> int:
    """Write all passing trajectories to ``output_path`` in JSONL format."""
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    passing = [_trial_to_chatml(t) for t in trials if t.get("passed")]
    lines = [json.dumps(row, ensure_ascii=False) for row in passing]
    out.write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")
    return len(passing)


def export_dpo_pairs_jsonl(
    trials_or_grouped: Iterable[dict[str, Any]],
    output_path: Path | str,
) -> int:
    """Build chosen/rejected preference pairs per task_id when both outcomes exist."""
    grouped: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for t in trials_or_grouped:
        grouped[str(t.get("task_id") or "")].append(t)

    pairs: list[str] = []
    for task_id, group in sorted(grouped.items()):
        chosen_list = [t for t in group if t.get("passed")]
        rejected_list = [t for t in group if not t.get("passed")]
        if not chosen_list or not rejected_list:
            continue
        chosen = _trial_to_chatml(chosen_list[0])
        rejected = _trial_to_chatml(rejected_list[0])
        prompt = str(chosen_list[0].get("prompt") or rejected_list[0].get("prompt") or task_id)
        pairs.append(
            json.dumps(
                {
                    "task_id": task_id,
                    "category": str(chosen_list[0].get("category") or ""),
                    "prompt": prompt,
                    "chosen": chosen["messages"],
                    "rejected": rejected["messages"],
                },
                ensure_ascii=False,
            )
        )

    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(pairs) + ("\n" if pairs else ""), encoding="utf-8")
    return len(pairs)


def distill_tool_repair_hints(
    trials: Sequence[dict[str, Any]],
    output_path: Path | str,
) -> dict[str, Any]:
    """Aggregate recurring failure modes by category for prompt/tool refinement."""
    by_cat: dict[str, Counter[str]] = defaultdict(Counter)
    total_failed = 0
    for trial in trials:
        if trial.get("passed"):
            continue
        total_failed += 1
        cat = str(trial.get("category") or "unknown")
        reason = str(trial.get("reason") or "unknown_failure").strip()[:160]
        by_cat[cat][reason] += 1

    payload = {
        "total_trials": len(trials),
        "failed_trials": total_failed,
        "categories": {
            cat: [{"reason": r, "count": cnt} for r, cnt in counter.most_common(10)]
            for cat, counter in sorted(by_cat.items())
        },
    }
    out = Path(output_path)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return payload
