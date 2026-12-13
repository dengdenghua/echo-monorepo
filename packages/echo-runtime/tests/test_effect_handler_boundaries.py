"""Registration and effect classification must agree on exact callable identity."""

import sys
from functools import partial, wraps

import pytest

from runtime.execution.suckers import (
    SkillRegistry,
    _builtin_read_handlers,
    _todo_handlers,
    agent_meta_skills,
    builtins,
)
from runtime.execution.tool_engine.effect_receipts import _canonical_effect_class


@pytest.fixture
def catalog(monkeypatch):
    registry = SkillRegistry()
    # Register real definitions without running unrelated skills' golden examples.
    monkeypatch.setattr(registry, "register", partial(registry.register, verify_tests=False))
    builtins.register_builtins(registry)
    agent_meta_skills.register_agent_meta_skills(registry)
    return registry


@pytest.mark.parametrize(
    "name,legacy,implementation,expected",
    [
        ("list_cwd", builtins, _builtin_read_handlers, "read_only"),
        ("read_file", builtins, _builtin_read_handlers, "read_only"),
        ("file_stats", builtins, _builtin_read_handlers, "read_only"),
        ("count_words", builtins, _builtin_read_handlers, "read_only"),
        ("hash_text", builtins, _builtin_read_handlers, "read_only"),
        ("todo_read", agent_meta_skills, _todo_handlers, "read_only"),
        ("todo_write", agent_meta_skills, _todo_handlers, "local_state"),
    ],
)
def test_receipts_trust_only_the_original_registered_callable(
    catalog, monkeypatch, name, legacy, implementation, expected
):
    skill = catalog.get(name)
    original = getattr(implementation, "_" + name)
    assert getattr(legacy, "_" + name) is original
    assert skill.handler is original
    assert _canonical_effect_class(skill, handler_executed=True) == expected
    assert _canonical_effect_class(skill, handler_executed=False) == "none"

    @wraps(original)
    def substitute(*args, **kwargs):
        raise AssertionError("classifying a skill must never execute its handler")

    monkeypatch.setattr(legacy, "_" + name, substitute)
    replacement = skill.model_copy(update={"handler": substitute})
    assert _canonical_effect_class(replacement, handler_executed=True) == "external_or_unknown"
    assert _canonical_effect_class(skill, handler_executed=True) == expected


def test_receipts_do_not_import_registration_modules(catalog, monkeypatch):
    monkeypatch.setitem(sys.modules, builtins.__name__, None)
    monkeypatch.setitem(sys.modules, agent_meta_skills.__name__, None)
    assert _canonical_effect_class(catalog.get("read_file"), handler_executed=True) == "read_only"
    assert (
        _canonical_effect_class(catalog.get("todo_write"), handler_executed=True) == "local_state"
    )


def test_legacy_checklist_exports_share_the_same_scope_store_and_lock():
    assert agent_meta_skills._TODO_BY_SCOPE is _todo_handlers._TODO_BY_SCOPE
    assert agent_meta_skills._TODO_LOCK is _todo_handlers._TODO_LOCK
