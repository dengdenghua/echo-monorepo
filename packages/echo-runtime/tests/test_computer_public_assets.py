"""A routed browser may reuse only complete, explicitly public static resources."""

from __future__ import annotations

from email.utils import formatdate
from types import SimpleNamespace

import pytest

from runtime.execution.suckers import browser_public_assets as assets
from runtime.execution.suckers import browser_research as nav
from runtime.execution.suckers.research_contract import ResearchStop, RunLog

_URL = "https://assets.test/"


def _sample(*, body=b"x", url=_URL + "layout.js", kind="script"):
    closed = []
    request = SimpleNamespace(method="GET", url=url, resource_type=kind, all_headers=lambda: {})
    response = SimpleNamespace(
        status=200,
        url=url,
        body=lambda: body,
        dispose=lambda: closed.append(1),
        headers={
            "content-type": "text/css"
            if kind == "stylesheet"
            else "application/javascript; charset=UTF-8",
            "cache-control": "public, max-age=60",
            "content-length": str(len(body)),
            "date": formatdate(usegmt=True),
        },
    )
    return request, response, closed


@pytest.mark.parametrize(
    "control",
    [
        "",
        "private, max-age=300",
        "public, max-age=1, no-store",
        "public, no-cache,max-age=500",
        "max-age=300",
        "public, max-age=-1",
        "public, max-age=0",
        "public,max-age=500, max-age=30",
        "public,immutable",
        "public,max-age=500, s-maxage=5",
        "public,max-age=5junk",
    ],
)
def test_reuse_needs_explicit_unambiguous_freshness(control):
    req, res, closed = _sample()
    res.headers["cache-control"] = control
    cache = assets.PublicAssets()
    assert not cache.keep(req, res, started=assets.time.monotonic())
    assert cache.find(req) is None
    cache.close()
    assert not closed


@pytest.mark.parametrize(
    "name,value",
    [
        ("age", "60"),
        ("age", "-2"),
        ("date", ""),
        ("date", formatdate(0, usegmt=True)),
        ("transfer-encoding", "chunked"),
        ("pragma", "no-cache"),
        ("content-encoding", "gzip"),
        ("content-type", "text/html"),
        ("content-disposition", "attachment"),
        ("set-cookie", "example"),
        ("vary", "*"),
        ("content-range", "bytes 2-2/3"),
        ("content-length", "2"),
        ("content-length", "1000000"),
        ("clear-site-data", "*"),
        ("refresh", "1"),
        ("location", _URL + "moved.js"),
    ],
)
def test_non_reusable_response_never_transfers_ownership(name, value):
    req, res, _ = _sample()
    res.headers[name] = value
    cache = assets.PublicAssets()
    assert not cache.keep(req, res, started=assets.time.monotonic())
    assert cache.find(req) is None


@pytest.mark.parametrize(
    "kind,location",
    [
        ("document", "a.js"),
        ("fetch", "b.js"),
        ("xhr", "c.js"),
        ("script", "data"),
        ("script", "layout.js?v=1"),
        ("stylesheet", "style.js"),
        ("script", "style.css"),
        ("script", "x.js#f"),
    ],
)
def test_documents_live_data_and_other_addresses_always_need_a_fetch(kind, location):
    req, res, _ = _sample(kind=kind, url=_URL + location)
    cache = assets.PublicAssets()
    assert not cache.keep(req, res, started=assets.time.monotonic())
    assert cache.find(req) is None


@pytest.mark.parametrize(
    "name",
    [
        "cookie",
        "authorization",
        "proxy-authorization",
        "cache-control",
        "if-none-match",
        "range",
        "pragma",
    ],
)
def test_private_or_conditional_request_invalidates_prior_copy(name):
    req, res, closed = _sample()
    cache = assets.PublicAssets()
    req.all_headers = lambda: {name: "example"}
    assert not cache.keep(req, res, started=assets.time.monotonic())
    req.all_headers = lambda: {}
    assert cache.keep(req, res, started=assets.time.monotonic())
    assert cache.find(req) is res
    req.all_headers = lambda: {name: "example"}
    assert cache.find(req) is None
    req.all_headers = lambda: {}
    assert cache.find(req) is None
    cache.close()
    assert closed == [1]


def test_memory_lifetime_and_limits_are_session_local(monkeypatch):
    cache = assets.PublicAssets()
    now = assets.time.monotonic()
    req, res, closed = _sample()
    res.headers["age"] = "50"
    assert cache.keep(req, res, started=now - 5)
    assert cache.find(req) is res
    assert assets.PublicAssets().find(req) is None
    monkeypatch.setattr(assets, "_LIMIT", 1)
    later, second, ignored = _sample(url=_URL + "second.js")
    assert not cache.keep(later, second, started=now)
    monkeypatch.setattr(assets, "time", SimpleNamespace(monotonic=lambda: now + 6))
    assert cache.find(req) is None
    cache.close()
    cache.close()
    assert closed == [1] and not ignored
    assert cache.find(req) is None


@pytest.mark.parametrize("loss", [False, True])
def test_browser_refetches_documents_and_rechecks_permissions_even_on_a_hit(monkeypatch, loss):
    from playwright.sync_api import Route

    from tests.conftest import requires_chromium

    requires_chromium()
    js = b'document.body.dataset.mark="ran"'
    html = b'<table><tr><th>key</th></tr><tr><td>item</td></tr></table><script src="/layout.js"></script>'
    original = Route.fulfill
    seen = []
    disposed = []
    checks = []

    def allow(url, **kw):
        if url.endswith("layout.js"):
            checks.append(1)
            if loss and len(checks) == 2:
                return SimpleNamespace(allow=False)
        return SimpleNamespace(allow=True)

    def fetch(route, **kw):
        req = route.request
        seen.append(req.resource_type)
        doc = req.resource_type == "document"
        _, res, _ = _sample(url=req.url, body=html if doc else js)
        if doc:
            res.headers["content-type"] = "text/html"
        res.dispose = lambda: disposed.append(req.resource_type)
        return res

    def fulfill(route, **kw):
        if "response" in kw:
            res = kw["response"]
            return original(route, status=200, headers=res.headers, body=res.body())
        return original(route, **kw)

    monkeypatch.setattr(Route, "fetch", fetch)
    monkeypatch.setattr(Route, "fulfill", fulfill)
    monkeypatch.setattr(nav, "check_url", allow)
    log = RunLog(lambda: False)
    with nav.public_page(_URL, log) as page:
        nav._visit(page, _URL, "assets.test", log, entry=True, table_entry=True)
        assert page.locator("body").get_attribute("data-mark") == "ran"
        if loss:
            with pytest.raises(ResearchStop, match="incomplete_page_assets"):
                nav._visit(page, _URL + "other", "assets.test", log, table_entry=True)
        else:
            nav._visit(page, _URL + "other", "assets.test", log, table_entry=True)
            assert page.locator("body").get_attribute("data-mark") == "ran"
            assert sum(e["action"] == "reuse_public_assets" for e in log.events) == 1
        assert disposed.count("script") == 0
    assert checks == [1, 1]
    assert seen == ["document", "script", "document"]
    assert sorted(disposed) == ["document", "document", "script"]


def test_browser_deadline_cannot_outlive_the_turn_or_become_unlimited():
    from runtime.execution.misc.computer_evidence import stop_message

    class NearDeadline:
        budget = 210.0
        elapsed = 0

        def gate(self):
            pass

    run = NearDeadline()
    assert nav._navigation_window(run, 60000) == 60000
    run.elapsed = 209789
    assert nav._navigation_window(run, 60000) == 211
    run.elapsed += 212
    assert nav._navigation_window(run, 60000) == 1
    for chinese, expected in ((True, "超时"), (False, "timed out")):
        assert expected in stop_message("unverified", "page_load_timeout", chinese=chinese)


def test_loading_timeout_cannot_trigger_a_second_navigation():
    from playwright.sync_api import TimeoutError as BrowserTimeout

    calls = []

    def goto(url, **kw):
        calls.append(kw["timeout"])
        raise BrowserTimeout("loading timed out")

    run = RunLog(lambda: False, budget=2.0)
    with pytest.raises(ResearchStop, match="page_load_timeout"):
        nav._visit(
            SimpleNamespace(goto=goto), _URL, "assets.test", run, entry=True, table_entry=True
        )
    assert len(calls) == 1 and 0 < calls[0] <= 2000
