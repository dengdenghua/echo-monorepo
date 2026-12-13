from __future__ import annotations

from pathlib import Path
from subprocess import CompletedProcess
from unittest.mock import patch

import pytest

from scripts.echo_soak.queue_probe import run_cycle


def test_queue_crash_recovery_and_repeated_use(tmp_path: Path) -> None:
    marker = tmp_path / "unrelated"
    marker.write_text("keep", encoding="utf-8")
    for cycle, size in enumerate((1, 32, 64)):
        filled = []
        result = run_cycle(
            tmp_path, cycle, size, on_filled=lambda *values, sink=filled: sink.append(values)
        )
        assert filled == [(size, size, size - int(size > 1))]
        assert result["enqueued"] == result["peak"] == result["processed"] == size
        assert result["board_writes"] == size
        assert result["requeued"] == 1
        assert result["pending"] == result["lost"] == result["duplicates"] == 0
        assert list(tmp_path.iterdir()) == [marker]
    assert marker.read_text(encoding="utf-8") == "keep"


@pytest.mark.parametrize("size", [0, -1, 513, True])
def test_invalid_batch_creates_no_state(tmp_path: Path, size: int) -> None:
    with pytest.raises(ValueError, match="size"):
        run_cycle(tmp_path, 0, size)
    assert not list(tmp_path.iterdir())


def test_unexpected_clean_exit_does_not_count_as_a_crash(tmp_path: Path) -> None:
    with (
        patch("subprocess.run", return_value=CompletedProcess([], 0, "{}", "")),
        pytest.raises(RuntimeError, match="fill exit 0"),
    ):
        run_cycle(tmp_path, 0)
    assert not list(tmp_path.iterdir())
