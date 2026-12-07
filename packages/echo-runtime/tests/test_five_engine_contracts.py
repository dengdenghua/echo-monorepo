"""Contract regression suite for the 5 external execution engines and Echo Media tools."""

from __future__ import annotations

import ast
from pathlib import Path

import pytest

from runtime.execution.engines import (
    EngineId,
    ExecutionPhase,
    engine_capabilities,
    select_execution_route,
)
from runtime.execution.tool_engine.host_tool_broker import (
    _MAX_DYNAMIC_TOOLS,
    _advertised_name,
)

REPO_ROOT = Path(__file__).parents[1]

FIVE_EXTERNAL_ENGINES: tuple[tuple[EngineId, str], ...] = (
    (EngineId.CODEBUDDY, "codebuddy_cli"),
    (EngineId.ANTIGRAVITY, "antigravity_cli"),
    (EngineId.DSH, "dsh_acp"),
    (EngineId.ACP, "custom_acp"),
    (EngineId.CODEX, "codex_app_server"),
    (EngineId.OPENCODE, "opencode_server"),
)


def test_five_external_engines_declared_and_within_broker_tool_budget() -> None:
    expected_values = {"echo", "codebuddy", "antigravity", "dsh", "acp", "codex", "opencode"}
    assert expected_values <= {engine.value for engine in EngineId}

    for engine, _driver in FIVE_EXTERNAL_ENGINES:
        caps = engine_capabilities(engine)
        assert caps.tools is True
        assert caps.max_tools == _MAX_DYNAMIC_TOOLS


@pytest.mark.parametrize(("engine", "expected_driver"), FIVE_EXTERNAL_ENGINES)
@pytest.mark.parametrize("coordinated", [False, True])
def test_select_execution_route_supports_all_five_engines(
    engine: EngineId,
    expected_driver: str,
    coordinated: bool,
) -> None:
    route = select_execution_route(requested_engine=engine, coordinated=coordinated)
    assert route.engine is engine
    assert route.driver == expected_driver
    assert route.driver_for(ExecutionPhase.PRIMARY) == expected_driver


def test_echo_media_skills_advertise_clean_non_hashed_tool_names() -> None:
    used: set[str] = set()
    for tool_name in ("generate_image", "generate_video", "poll_video", "echo_media_status"):
        advertised = _advertised_name(tool_name, used)
        assert advertised == tool_name
    assert len(used) == 4


def _find_requests_imports(paths: list[Path]) -> list[str]:
    offenders: list[str] = []
    for path in paths:
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import) and any(
                alias.name == "requests" or alias.name.startswith("requests.")
                for alias in node.names
            ):
                offenders.append(path.relative_to(REPO_ROOT).as_posix())
                break
            if isinstance(node, ast.ImportFrom) and (
                node.module == "requests" or str(node.module or "").startswith("requests.")
            ):
                offenders.append(path.relative_to(REPO_ROOT).as_posix())
                break
    return offenders


def test_bundled_media_generation_scripts_use_httpx_never_requests() -> None:
    scripts = sorted(
        (REPO_ROOT / "runtime" / "execution" / "all_skills").glob("*generate*/scripts/*.py")
    )
    assert len(scripts) >= 4
    assert _find_requests_imports(scripts) == []


def test_runtime_has_no_requests_imports() -> None:
    runtime_files = sorted((REPO_ROOT / "runtime").rglob("*.py"))
    assert runtime_files
    assert _find_requests_imports(runtime_files) == []
