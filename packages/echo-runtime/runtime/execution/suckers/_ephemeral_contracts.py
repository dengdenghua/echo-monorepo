"""Shared delegation limits and incomplete-result exceptions for sub-agents."""

from __future__ import annotations

# The root planner has depth 0. Its child at 1 may delegate one more level.
MAX_DELEGATION_DEPTH: int = 2


class EphemeralRoundCapExceeded(RuntimeError):
    """Raised when the ephemeral sub-agent loop hits its round cap.

    Carries any partial text the agent produced before the cap so callers
    can decide whether to surface partial work or propagate the failure.
    Previously the runner returned a placeholder string with success=True,
    which caused parent agents to silently accept empty answers.
    """

    def __init__(self, partial_text: str, rounds: int, role_id: str) -> None:
        super().__init__(
            f"sub-agent {role_id!r} exceeded round cap ({rounds}) "
            f"without converging · {len(partial_text)} chars of partial output"
        )
        self.partial_text = partial_text
        self.rounds = rounds
        self.role_id = role_id


class EphemeralConvergedIncomplete(RuntimeError):
    """Raised when the convergence guard stops a sub-agent early because it
    only repeated identical tool calls (a loop, not progress).

    Carries the partial text produced so far. Callers must surface this as an
    explicit ``success=False`` partial result — NOT as a success — so the
    parent never mistakes a stalled partial run for a completed one.
    """

    def __init__(self, partial_text: str, rounds: int, role_id: str) -> None:
        super().__init__(
            f"sub-agent {role_id!r} converged early after {rounds} rounds "
            f"with no new progress · {len(partial_text)} chars of partial output"
        )
        self.partial_text = partial_text
        self.rounds = rounds
        self.role_id = role_id
