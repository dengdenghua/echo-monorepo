"""Shared rollout eligibility checks independent of skill deployment."""

from __future__ import annotations

import hashlib
from pathlib import Path

from runtime.platform.io import TransactionalFileError
from runtime.safety.evolution.canary import (
    CanaryConfig,
    CanaryManager,
    CanaryPersistenceError,
    CanaryPhase,
)
from runtime.safety.evolution.candidate_registry import (
    CandidateRegistry,
    CandidateRegistryError,
    CandidateStatus,
    EvolutionCandidate,
)

_TRAFFIC_PERCENT = {
    CanaryPhase.CANARY_5: 0.05,
    CanaryPhase.CANARY_25: 0.25,
    CanaryPhase.CANARY_50: 0.50,
    CanaryPhase.FULL: 1.0,
    CanaryPhase.SHADOW: 0.0,
    CanaryPhase.ROLLED_BACK: 0.0,
}


def _candidate_canary_key(candidate: EvolutionCandidate) -> str:
    digest = hashlib.sha256(candidate.deployment_key.encode("utf-8")).hexdigest()[:16]
    return f"candidate.{candidate.candidate_id}.{digest}"


def _ambient_routing_key() -> str | None:
    try:
        from runtime.platform.process.session import current_session

        session = current_session()
        if session is None:
            return None
        value = session.thread_id or session.conversation_id or session.actor or session.turn_id
        return str(value).strip() if value else None
    except (ImportError, AttributeError, TypeError):
        return None


def _bucket(candidate: EvolutionCandidate, routing_key: str) -> float:
    digest = hashlib.sha256(f"{candidate.deployment_key}|{routing_key}".encode()).digest()
    return int.from_bytes(digest[:8], "big") / float(2**64)


class RolloutVisibility:
    """Read candidate eligibility without importing registration or activation logic."""

    def __init__(
        self,
        registry: CandidateRegistry,
        canary_state_dir: str | Path,
    ) -> None:
        self.registry = registry
        self.canary_state_dir = Path(canary_state_dir)

    def is_active(
        self,
        candidate: EvolutionCandidate | str,
        *,
        routing_key: str | None = None,
    ) -> bool:
        candidate_id = candidate if isinstance(candidate, str) else candidate.candidate_id
        try:
            resolved = self.registry.get(candidate_id)
        except (CandidateRegistryError, OSError, ValueError):
            return False
        if resolved is None:
            return False
        if resolved.status not in {CandidateStatus.CANARY, CandidateStatus.PROMOTED}:
            return False
        try:
            state = CanaryManager(CanaryConfig(state_dir=str(self.canary_state_dir))).refresh(
                _candidate_canary_key(resolved)
            )
        except (CanaryPersistenceError, OSError, TransactionalFileError, ValueError):
            return False
        if state is None:
            return False
        metadata = state.metadata
        if (
            metadata.get("candidate_id") != resolved.candidate_id
            or metadata.get("deployment_key") != resolved.deployment_key
            or metadata.get("runtime_materialized") is not True
            or metadata.get("registry_sync_pending") is not None
        ):
            return False
        if resolved.status == CandidateStatus.PROMOTED:
            return state.phase == CanaryPhase.FULL
        if state.phase not in {
            CanaryPhase.CANARY_5,
            CanaryPhase.CANARY_25,
            CanaryPhase.CANARY_50,
        }:
            return False
        key = routing_key or _ambient_routing_key()
        if not key:
            return False
        traffic = _TRAFFIC_PERCENT.get(state.phase, 0.0)
        return traffic >= 1.0 or _bucket(resolved, key) < traffic


def is_rollout_candidate_visible(candidate_id: str) -> bool:
    """Resolve the live registry on each lookup so rollback is immediately visible."""
    from runtime.platform.process.paths import app_paths

    paths = app_paths()
    visibility = RolloutVisibility(
        CandidateRegistry(paths.evolution_candidates_path),
        paths.candidate_canary_state_dir,
    )
    return visibility.is_active(candidate_id)
