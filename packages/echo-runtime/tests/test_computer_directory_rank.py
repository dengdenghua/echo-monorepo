"""Loopback category ranker never gains authority to navigate."""

from __future__ import annotations

import json

import httpx
import pytest

from runtime.execution.suckers.browser_research_rank import _vectors, rank_categories
from runtime.execution.suckers.research_contract import ResearchStop, RunLog

_LABELS = [f"Topic {i}" for i in range(72)]
_BASE = "http://127.0.0.1:9021/v1"


@pytest.fixture
def settings(monkeypatch):
    monkeypatch.setenv("ECHO_COMPUTER_DIRECTORY_EMBEDDINGS", "1")
    monkeypatch.setenv("ECHO_EMBED_URL", _BASE)
    monkeypatch.setenv("ECHO_EMBED_MODEL", "mock")
    monkeypatch.setenv("ECHO_EMBED_API_KEY", "local-only")
    return RunLog(lambda: False)


def _mock(monkeypatch, handle):
    real = httpx.Client

    def create(**kw):
        assert kw.get("trust_env") is False and kw.get("follow_redirects") is False
        return real(transport=httpx.MockTransport(handle), **kw)

    monkeypatch.setattr(httpx, "Client", create)


@pytest.mark.parametrize(
    "other",
    [
        "https://example.com/v1",
        "http://127.0.0.1:0/v1",
        "http://127.0.0.1:70000/v1",
        "http://127.0.0.1:9133@other/v1",
        "http://user@127.0.0.1:8133/v1",
        "http://localhost:9090/v1",
        "http://[::1]:9090/v1?url=abc",
        "http://127.1:80/v1",
        "http://127.0.0.1:9300/v1/path",
        "",
    ],
)
def test_no_data_to_unapproved_endpoint(monkeypatch, settings, other):
    monkeypatch.setenv("ECHO_EMBED_URL", other)
    monkeypatch.setattr(httpx, "Client", lambda **kwargs: pytest.fail("network"))
    assert rank_categories("Column", _LABELS, settings) == []
    assert settings.model_calls == 0


def test_no_service_by_default_or_outside_cap(monkeypatch, settings):
    monkeypatch.setattr(httpx, "Client", lambda **kwargs: pytest.fail("network"))
    assert not rank_categories("Field", _LABELS[:48], settings)
    assert not rank_categories("Field", [str(i) for i in range(301)], settings)
    assert not rank_categories("Field", _LABELS * 2, settings)
    settings.model_calls = 29
    assert not rank_categories("Field", _LABELS, settings)
    settings.model_calls = 0
    monkeypatch.delenv("ECHO_COMPUTER_DIRECTORY_EMBEDDINGS")
    assert not rank_categories("Field", _LABELS, settings)
    assert not settings.events


def _response(request, *, tie=False):
    assert request.url == _BASE + "/embeddings"
    assert request.headers["Authorization"] == "Bearer local-only"
    sent = json.loads(request.content)
    assert sent["model"] == "mock"
    records = []
    assert len(sent["input"]) <= 24
    for i, text in enumerate(sent["input"]):
        if text.startswith("Instruct:"):
            assert text.endswith("\nQuery: Capacity")
            d = 0
        else:
            assert text.startswith("Category: Topic ")
            d = 1 if tie else 72 - int(text.split()[-1])
        records.append({"index": i, "embedding": [1, d, 0, 0, 0, 0, 0, 0]})
    return httpx.Response(200, json={"data": records[::-1], "usage": {"prompt_tokens": 18}})


def test_normalize_cosine_restore_batch_order_and_report_no_labels(settings, monkeypatch):
    _mock(monkeypatch, _response)
    assert rank_categories("Capacity", _LABELS, settings) == _LABELS[:-5:-1]
    assert settings.model_calls == 4 and settings.input_tokens == 72
    assert settings.events[0]["requests"] == 4
    assert "Topic" not in str(settings.events) and "Capacity" not in str(settings.events)


@pytest.mark.parametrize(
    "problem", ["tie", "redirect", "timeout", "malformed", "oversize", "incomplete"]
)
def test_ignore_unusable_optional_ranking_without_keeping_partial_scores(
    settings, monkeypatch, problem
):
    seen = []

    def response(request):
        seen.append(request)
        if problem == "tie":
            return _response(request, tie=True)
        if len(seen) == 1:
            return _response(request)
        if problem == "redirect":
            return httpx.Response(307, headers={"Location": "https://example.com/"})
        if problem == "timeout":
            raise httpx.ReadTimeout("secret")
        if problem == "oversize":
            return httpx.Response(200, content=b"x" * (3 * 1024 * 1024 + 1))
        if problem == "incomplete":
            return httpx.Response(200, json={"data": []})
        return httpx.Response(200, content=b"!bad")

    _mock(monkeypatch, response)
    assert rank_categories("Capacity", _LABELS, settings) == []
    assert len(seen) == settings.model_calls == (4 if problem == "tie" else 2)
    assert "secret" not in str(settings.events)


@pytest.mark.parametrize(
    "bad",
    [
        [0] * 8,
        [1] * 9,
        [1] * 7,
        [True] * 8,
        [float("nan")] * 8,
        [float("inf")] * 8,
        ["x"] * 8,
        None,
    ],
)
def test_bad_vector_does_not_get_a_score(bad):
    with pytest.raises(ValueError):
        _vectors({"data": [{"index": 0, "embedding": bad}]}, 1, 8)


@pytest.mark.parametrize("index", [0, -1, 2, True, None])
def test_index_must_match_unique_name(index):
    rows = [{"index": i, "embedding": [1] * 8} for i in [0, index]]
    with pytest.raises(ValueError):
        _vectors({"data": rows}, 2, 0)


def test_revocation_during_request_is_never_caught_as_optional(settings, monkeypatch):
    def revoke(request):
        settings.revoked = lambda: True
        return _response(request)

    _mock(monkeypatch, revoke)
    with pytest.raises(ResearchStop, match="permission_revoked"):
        rank_categories("Capacity", _LABELS, settings)
    assert settings.model_calls == 1


def _walk(planner, log, visits, *, drift=False, none=False):
    from runtime.execution.suckers.browser_research_directory import directory_path

    names = {label: f"link-{i}" for i, label in enumerate(_LABELS)}

    def observe(url):
        if url != "start":
            return {}
        if drift and visits:
            return {**names, "Topic 70": "new-place"}
        return names

    return directory_path(
        "start",
        "Capacity",
        planner,
        log,
        observe=observe,
        visit=lambda url, _: visits.append(url),
        menu=lambda _: [],
        expand=lambda *_: pytest.fail("no panels"),
        leave=lambda _: None,
        title=lambda: "Public data",
        table_here=lambda url: not none and url == "link-70",
    )


@pytest.mark.parametrize("drift", [False, True])
def test_ranked_link_needs_live_identity_and_a_matching_table(settings, monkeypatch, drift):
    from runtime.execution.suckers.browser_research_model import ResearchPlanner
    from tests.test_computer_research import Answers

    _mock(monkeypatch, _response)
    visits: list[str] = []
    planner = ResearchPlanner(Answers(), "unit")
    if drift:
        with pytest.raises(ResearchStop, match="page_changed"):
            _walk(planner, settings, visits, drift=True)
        assert visits == ["link-71", "start"]
    else:
        path = _walk(planner, settings, visits)
        assert visits == ["link-71", "start", "link-70"]
        assert len(path) == 1 and path[0].label == "Topic 70"
    assert settings.model_calls == 4


@pytest.mark.parametrize("mode", ["normal", "explicit_stop", "bad", "revoked"])
def test_bad_votes_are_isolated_without_rescuing_foreign_choices(settings, monkeypatch, mode):
    from runtime.execution.suckers.browser_research_model import ResearchPlanner
    from tests.test_computer_research import Answers

    monkeypatch.delenv("ECHO_COMPUTER_DIRECTORY_EMBEDDINGS")
    invalid: dict[str, object] = {"links": ["Topic 70"]}  # A real name, but from a different group.
    start: list[dict[str, object]] = [{"categories": []}]
    votes = [invalid] * 3 + [{"links": []}, {"links": ["Topic 70"]}]
    if mode == "explicit_stop":
        votes = [{"stop": True}]
    if mode == "bad":
        votes = [invalid] * 3 + [{"links": []}] * 2
    if mode == "revoked":
        settings.revoked = lambda: settings.model_calls >= 3
    router = Answers(*start, *votes)
    planner = ResearchPlanner(router, "unit")
    visits: list[str] = []
    if mode == "normal":
        path = _walk(planner, settings, visits)
        assert [hop.label for hop in path] == ["Topic 70"]
        assert visits == ["link-70"]
        assert len(router.messages) == 6
        assert sum(e["action"] == "directory_group_unresolved" for e in settings.events) == 1
    else:
        reason = {
            "explicit_stop": "no_grounded_action",
            "bad": "invalid_model_plan",
            "revoked": "permission_revoked",
        }
        with pytest.raises(ResearchStop, match=reason[mode]):
            _walk(planner, settings, visits)
        assert visits == []


def test_ranker_cannot_add_a_real_or_guessed_address(settings, monkeypatch):
    from runtime.execution.suckers import browser_research_directory as directory

    monkeypatch.setattr(directory, "rank_categories", lambda *_: ["https://other.example/"])
    visits: list[str] = []
    with pytest.raises(ResearchStop, match="ambiguous_target"):
        _walk(None, settings, visits)
    assert visits == []
