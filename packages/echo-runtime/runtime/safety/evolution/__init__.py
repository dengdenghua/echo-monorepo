from typing import Any

from .auto_trigger import (
    AutoTriggerConfig,
    EvolutionAutoTrigger,
    get_auto_trigger,
)
from .canary import (
    CanaryConfig,
    CanaryManager,
    CanaryState,
)
from .drift_monitor import (
    DriftConfig,
    DriftMonitor,
    DriftReport,
)
from .federation import (
    FederationConfig,
    FederationHub,
    SharedProposal,
)
from .fitness import (
    FitnessConfig,
    FitnessReport,
    L1Fitness,
    L2Fitness,
    compute_fitness,
    compute_l1,
    compute_l2,
)
from .proposal_ledger import (
    ProposalLedger,
    ProposalRecord,
    ProposalStatus,
)
from .rollback_coordinator import (
    RollbackCoordinator,
    RollbackRecord,
    RollbackResult,
    RollbackVerification,
)
from .skill_curator import (
    CuratorAction,
    CuratorConfig,
    CuratorProposal,
    CuratorReport,
    SkillCurator,
    SkillInfo,
    SkillState,
)
from .skill_usage import (
    SkillUsageRecord,
    SkillUsageStats,
    SkillUsageTracker,
)
from .strategy import (
    StrategyConfig,
    StrategyDecision,
    StrategyEngine,
    run_strategy_cycle,
)

_HARNESS_SQUARED_EXPORTS = frozenset(
    {
        "HARNESS_COMPONENTS",
        "BehavioralContrast",
        "HarnessPatch",
        "HarnessSquaredEngine",
        "ImprovementHarness",
        "ProbeTrace",
        "build_llm_proposer",
        "build_planner_shadow_runner",
        "build_shadow_probe_runner",
        "render_harness_patch_context",
        "run_harness_squared",
        "shadow_review_to_probe_trace",
    }
)


def __getattr__(name: str) -> Any:
    if name in _HARNESS_SQUARED_EXPORTS:
        from . import harness_squared as _h2

        return getattr(_h2, name)
    raise AttributeError(f"module {__name__!r} has no attribute {name!r}")


__all__ = [
    "FitnessConfig",
    "FitnessReport",
    "L1Fitness",
    "L2Fitness",
    "compute_fitness",
    "compute_l1",
    "compute_l2",
    "HARNESS_COMPONENTS",
    "BehavioralContrast",
    "HarnessPatch",
    "HarnessSquaredEngine",
    "ImprovementHarness",
    "ProbeTrace",
    "build_llm_proposer",
    "build_planner_shadow_runner",
    "build_shadow_probe_runner",
    "render_harness_patch_context",
    "run_harness_squared",
    "shadow_review_to_probe_trace",
    "DriftConfig",
    "DriftMonitor",
    "DriftReport",
    "ProposalLedger",
    "ProposalRecord",
    "ProposalStatus",
    "RollbackCoordinator",
    "RollbackRecord",
    "RollbackResult",
    "RollbackVerification",
    "CanaryConfig",
    "CanaryManager",
    "CanaryState",
    "FederationConfig",
    "FederationHub",
    "SharedProposal",
    "AutoTriggerConfig",
    "EvolutionAutoTrigger",
    "get_auto_trigger",
    "StrategyConfig",
    "StrategyDecision",
    "StrategyEngine",
    "run_strategy_cycle",
    "CuratorAction",
    "CuratorConfig",
    "CuratorProposal",
    "CuratorReport",
    "SkillCurator",
    "SkillInfo",
    "SkillState",
    "SkillUsageRecord",
    "SkillUsageStats",
    "SkillUsageTracker",
]
