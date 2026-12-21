"""Do not let a missing script, large menu or resource queue change the answer."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from runtime.execution.suckers import browser_research as nav
from runtime.execution.suckers.research_contract import ResearchStop, RunLog
from tests import test_computer_research
from tests.test_computer_research import (
    _ENTRY_TABLE,
    _URL,
    Answers,
    _table_page,
    service,
)

pages = test_computer_research.pages


@pytest.mark.parametrize("changed", [False, True])
def test_deferred_static_requests_stay_with_the_original_document(changed):
    assets = nav._TableAssets()
    page = SimpleNamespace(_echo_table_assets=assets)
    sent = []
    aborted = []
    log = RunLog(lambda: False)

    def request(i):
        return SimpleNamespace(
            request=SimpleNamespace(resource_type="script", url=str(i)),
            abort=lambda _: aborted.append(i),
        )

    def send(route):
        i = int(route.request.url)
        sent.append(i)
        if i < 3:
            dispatch(request(i + 1))
        elif i == 3:
            assert sent == [1, 2, 3]
            dispatch(request(4))
            dispatch(request(5))
            assert assets.queued == 2 and sent == [1, 2, 3]
            if changed:
                page._echo_table_assets = nav._TableAssets()

    dispatch = nav._limit_static_reads(page, log, send)
    dispatch(request(1))
    assert sent == ([1, 2, 3] if changed else [1, 2, 3, 4, 5])
    assert aborted == ([4, 5] if changed else [])
    assert not assets.queued and not page._echo_table_assets.queued


@pytest.mark.parametrize(
    "variant", ["index", "target", "denied", "pending", "ambiguous", "heading", "different"]
)
def test_only_a_visible_named_link_survives_a_connection_failure_on_an_index(
    pages, monkeypatch, variant
):
    html, visits = pages
    html[_URL] = '<h1>Directory</h1><a href="a">garden.herbs</a>' + _table_page(
        [("wrong", "1", ""), ("wrong", "2", "")]
    )
    if variant == "ambiguous":
        html[_URL] += '<a href="b">garden.herbs</a>'
    if variant == "heading":
        html[_URL] += "<h1>Herbs (garden.herbs)</h1>"
    if variant == "different":
        html[_URL] = html[_URL].replace("garden.herbs", "unrelated")
    html[_URL + "a"] = "<h1>Herbs (garden.herbs)</h1>" + _table_page(
        [("Sage", "15", ""), ("Mint", "17", "")]
    )
    plan = {**_ENTRY_TABLE, "topics": ["Herbs (garden.herbs)"]}
    goal = 'Find "Herbs (garden.herbs)" in this directory. Extract the first 2 rows of its first data table. Keep all columns.'
    visit = nav._visit

    def failing_browser(page, url, *args, **kwargs):
        value = visit(page, url, *args, **kwargs)
        if url == _URL or variant == "target":
            page._echo_table_assets = nav._TableAssets(
                failed=True, transport_only=variant != "denied", queued=int(variant == "pending")
            )
        return value

    monkeypatch.setattr(nav, "_visit", failing_browser)
    result = service(Answers(plan, {"follow": "garden.herbs"}, {"collect": 1})).run(_URL, goal)
    if variant == "index":
        assert result["ok"] and result["records"][0]["fields"][0] == ("Item", "Sage")
        assert all(r["source"] == _URL + "a" for r in result["records"])
        assert any(e["action"] == "directory_link_only" for e in result["events"])
    else:
        assert not result["ok"] and result["reason"] == "incomplete_page_assets"
        assert not result.get("records")
    assert visits == ([_URL, _URL + "a"] if variant in ("index", "target") else [_URL])


def test_queued_assets_are_not_read_as_complete():
    with pytest.raises(ResearchStop, match="incomplete_page_assets"):
        nav._TableAssets(queued=1).wait(
            SimpleNamespace(wait_for_timeout=lambda _: None), RunLog(lambda: False)
        )


@pytest.mark.parametrize("mode", ["progress", "churn", "stall", "failure", "cancel", "limit"])
def test_bounded_asset_wait_depends_on_actual_document_progress(mode):
    assets = nav._TableAssets(pending=3)
    elapsed = 0

    def tick(ms):
        nonlocal elapsed
        elapsed += ms
        if mode == "churn":
            assets.queued += 1
        elif mode != "stall" and elapsed % 12000 == 0:
            assets.completed += 1
            if mode == "failure" and elapsed >= 24000:
                assets.failed = True
            if mode != "limit":
                assets.pending -= 1

    log = RunLog(lambda: mode == "cancel" and elapsed >= 30100)
    page = SimpleNamespace(wait_for_timeout=tick)
    if mode == "progress":
        assets.wait(page, log)
        assert elapsed == 36000 and not assets.pending and not log.events
        return
    reason = "permission_revoked" if mode == "cancel" else "incomplete_page_assets"
    with pytest.raises(ResearchStop, match=reason):
        assets.wait(page, log)
    assert elapsed == {"cancel": 30100, "limit": 55000, "failure": 24000}.get(mode, 25500)


def test_only_recognized_static_version_arguments_can_retry(monkeypatch):
    from playwright.sync_api import Error

    monkeypatch.setattr(nav, "check_url", lambda url: SimpleNamespace(allow=True))

    def approved(query):
        req = SimpleNamespace(url=_URL + "theme.js?" + query, resource_type="script", method="GET")
        return nav._retry_public_read(
            req, Error("read ECONNRESET"), "catalog.test", RunLog(lambda: False)
        )

    for query in ("config=main-fonts", "digest=af012345bc"):
        assert approved(query)
    for query in (
        "config=../edit",
        "config=main&token=x",
        "config=url.example",
        "digest=bad",
        "digest=main-font",
    ):
        assert not approved(query)


def test_only_a_same_origin_static_js_chunk_can_retry_a_deployment_stamp(monkeypatch):
    from playwright.sync_api import Error

    monkeypatch.setattr(nav, "check_url", lambda url: SimpleNamespace(allow=True))
    file = "https://catalog.test/_next/static/chunks/04a348bf6k8-5.js"
    tag = "dpl=dpl_a1b2c3d4e5f6g7h8i9j0klmnopqr"

    def allowed(
        path=file, query=tag, method="GET", kind="script", error="read ECONNRESET", log=None
    ):
        request = SimpleNamespace(url=path + "?" + query, method=method, resource_type=kind)
        return nav._retry_public_read(
            request, Error(error), "catalog.test", log or RunLog(lambda: False)
        )

    log = RunLog(lambda: False)
    for _ in range(3):
        assert allowed(log=log)
    assert not allowed(log=log)
    for name in (
        file.replace("catalog", "elsewhere"),
        file.replace("chunks", "data"),
        file.replace("04a348bf6k8-5", "a..0123456789123"),
        file.replace("04a348bf6k8-5", "x"),
        file.replace("04a348bf6k8-5", "01234567890123"),
        file.replace("chunks/", "chunks/sub/"),
        file.replace(".js", ".css"),
    ):
        assert not allowed(path=name)
    for query in (
        "dpl=dpl_ABC",
        tag + "&token=x",
        tag + "#section",
        tag.replace("dpl_", ""),
        tag + "&" + tag,
    ):
        assert not allowed(query=query)
    assert not allowed(method="POST")
    assert not allowed(kind="document")
    assert not allowed(error="HTTP 403")
    monkeypatch.setattr(nav, "check_url", lambda url: SimpleNamespace(allow=False))
    assert not allowed()


def test_only_a_static_stylesheet_can_retry_a_hex_cache_id(monkeypatch):
    from playwright.sync_api import Error

    monkeypatch.setattr(nav, "check_url", lambda url: SimpleNamespace(allow=True))

    def allowed(query, *, kind="stylesheet", method="GET", path="layout.css"):
        req = SimpleNamespace(url=_URL + path + "?" + query, resource_type=kind, method=method)
        return nav._retry_public_read(
            req, Error("read ECONNRESET"), "catalog.test", RunLog(lambda: False)
        )

    good = "id=ae7208acd218ecfe924c"
    assert allowed(good)
    for query in (
        "id=2",
        "id=12345678901234567890",
        "id=aaaaaaaaaaaaaaaaaaaa",
        "id=abcxyz01234567890000",
        good + "&id=1",
        good + "&token=z",
        good + "#section",
    ):
        assert not allowed(query)
    assert not allowed(good, method="POST")
    assert not allowed(good, kind="script", path="app.js")
    assert not allowed(good, path="page")
    monkeypatch.setattr(nav, "check_url", lambda url: SimpleNamespace(allow=False))
    assert not allowed(good)


def test_skipped_styles_stay_blocked_and_do_not_excuse_missing_theme(monkeypatch):
    from playwright.sync_api import Route

    from tests.conftest import requires_chromium

    requires_chromium()
    seen = []
    raw = '<link rel="stylesheet" href="/checkout-theme.css?v=1">'
    raw += '<link rel="stylesheet" href="/catalog.css">'
    raw += "<table><thead><tr><th>Model</th></tr></thead>"
    raw += '<tbody><tr class="hide"><td>Hidden</td></tr><tr><td>Shown</td></tr></tbody></table>'
    original = Route.fulfill

    def fetch(route, **kwargs):
        seen.append(route.request.url)
        return SimpleNamespace(
            status=200, headers={"content-type": "text/html"}, dispose=lambda: None
        )

    def fulfill(route, **kwargs):
        assert "response" in kwargs
        if route.request.resource_type == "document":
            return original(route, status=200, content_type="text/html", body=raw)
        return original(route, status=200, content_type="text/css", body=".hide{display:none}")

    monkeypatch.setattr(Route, "fetch", fetch)
    monkeypatch.setattr(Route, "fulfill", fulfill)
    monkeypatch.setattr(nav, "check_url", lambda *args, **kwargs: SimpleNamespace(allow=True))
    log = RunLog(lambda: False)
    with nav.public_page(_URL, log) as page:
        nav._visit(page, _URL, "catalog.test", log, entry=True, table_entry=True)
        assert page.locator("td:visible").all_inner_texts() == ["Shown"]
        assert page._echo_table_assets.excluded_styles == {
            "https://catalog.test/checkout-theme.css?v=1"
        }
        assert seen == [_URL, "https://catalog.test/catalog.css"]
        assert any(item["action"] == "exclude_static_style" for item in log.events)
        assert "checkout" not in str(log.events)

        # A new document cannot inherit that exception. Missing unrelated
        # styles which resolve to a client error still fail closed.
        raw = raw[raw.index('<link rel="stylesheet" href="/catalog.css">') :]
        monkeypatch.setattr(
            nav, "_navigation_window", lambda log, n: min(n, 500) if n == 18000 else n
        )
        page.route("**/catalog.css", lambda route: route.abort())
        with pytest.raises(ResearchStop, match="table_styles_pending") as stopped:
            nav._visit(page, _URL + "fresh", "catalog.test", log, table_entry=True)
        from runtime.execution.misc.computer_evidence import stop_message

        assert log.events[-1]["action"] == "stylesheet_wait_expired"
        assert "样式表" in stop_message("unverified", stopped.value.code, chinese=True)
        assert "stylesheet" in stop_message("unverified", stopped.value.code, chinese=False)
        assert not page._echo_table_assets.excluded_styles


def test_repeated_script_miss_is_local_to_one_document(monkeypatch):
    from playwright.sync_api import Route

    from tests.conftest import requires_chromium

    requires_chromium()
    html = (
        "<table><tr><th>Column</th></tr><tr><td>07</td></tr></table>"
        '<script src="/some.js"></script>'
        + '<script>const tag=document.createElement("script");tag.src="/some.js";'
        'tag.onerror=()=>document.body.dataset.done="yes";document.body.appendChild(tag);</script>'
    )
    original = Route.fulfill
    seen = []

    def fetch(route, **kw):
        assert not kw["max_redirects"]
        kind = route.request.resource_type
        seen.append(kind)
        return SimpleNamespace(
            status=200 if kind == "document" else 404,
            headers={"content-type": "text/html"},
            dispose=lambda: None,
        )

    def fulfill(route, **kw):
        if "response" not in kw:
            return original(route, **kw)
        doc = route.request.resource_type == "document"
        return original(
            route,
            status=kw["response"].status,
            content_type="text/html" if doc else "application/javascript",
            body=html if doc else "",
        )

    monkeypatch.setattr(Route, "fetch", fetch)
    monkeypatch.setattr(Route, "fulfill", fulfill)
    monkeypatch.setattr(nav, "check_url", lambda *args, **kwargs: SimpleNamespace(allow=True))
    log = RunLog(lambda: False)
    with nav.public_page(_URL, log) as page:
        for url in (_URL, _URL + "more"):
            nav._visit(page, url, "catalog.test", log, entry=url == _URL, table_entry=True)
            page.wait_for_function('document.body.dataset.done==="yes"', timeout=3000)
            assets = page._echo_table_assets
            assert assets.repeated == 1 and not assets.pending and not assets.failed
    assert seen == ["document", "script", "document", "script"]


@pytest.mark.parametrize(
    "message,category",
    [
        ("connect ETIMEDOUT", "timeout"),
        ("getaddrinfo EAI_AGAIN", "temporary_lookup"),
        ("read ECONNABORTED", "disconnected"),
        ("read ECONNRESET", "disconnected"),
        ("getaddrinfo ENOTFOUND", "browser"),
        ("getaddrinfo EAI_AGAINST", "browser"),
        ("connect ECONNREFUSED", "browser"),
        ("certificate has expired", "browser"),
        ("net::ERR_ABORTED", "browser"),
        ("forbidden\nread ECONNRESET", "browser"),
    ],
)
def test_reconnect_rechecks_policy_for_identical_read_only_document(monkeypatch, message, category):
    from playwright.sync_api import Error

    error = Error("Route.fetch: " + message + " private-host")
    log = RunLog(lambda: False)
    req = SimpleNamespace(resource_type="document", url=_URL, method="GET")
    assert nav._read_failure(error) == category
    assert not nav._transport_error(RuntimeError(message))
    monkeypatch.setattr(nav, "check_url", lambda *args, **kwargs: SimpleNamespace(allow=False))
    assert not nav._retry_public_read(req, error, "catalog.test", log)
    monkeypatch.setattr(nav, "check_url", lambda *args, **kwargs: SimpleNamespace(allow=True))
    assert not nav._retry_public_read(req, error, "other.test", log)
    req.method = "POST"
    assert not nav._retry_public_read(req, error, "catalog.test", log)
    req.method = "GET"
    assert nav._retry_public_read(req, error, "catalog.test", log) is (category != "browser")
    assert "private-host" not in str(log.events)


def test_document_error_reports_class_only_and_never_retries_reconnect_again(monkeypatch):
    from playwright.sync_api import Error, Route

    from tests.conftest import requires_chromium

    requires_chromium()
    attempts = []

    def fetch(route, **kw):
        assert not kw["max_redirects"] and route.request.resource_type == "document"
        attempts.append(route.request.url)
        raise Error("Route.fetch: connect ETIMEDOUT private-host 192.0.2.42:443")

    monkeypatch.setattr(Route, "fetch", fetch)
    monkeypatch.setattr(nav, "check_url", lambda *args, **kwargs: SimpleNamespace(allow=True))
    log = RunLog(lambda: False)
    for reconnect in (False, True):
        with (
            nav.public_page(_URL, log, reconnect=reconnect) as page,
            pytest.raises(ResearchStop, match="source_connection_interrupted"),
        ):
            nav._visit(page, _URL, "catalog.test", log, entry=True, table_entry=True)
    assert attempts == [_URL] * 3
    errors = [e for e in log.events if e["action"] == "document_read_error"]
    assert [e["category"] for e in errors] == ["timeout", "timeout"]
    assert all(set(e) == {"action", "at_ms", "category"} for e in errors)
    assert "private-host" not in str(log.events) and "192.0.2.42" not in str(log.events)


def test_bad_encoding_has_one_identity_retry_only_on_public_entry(monkeypatch):
    from playwright.sync_api import Error, Route

    from tests.conftest import requires_chromium

    requires_chromium()
    seen = []

    def fetch(route, **kw):
        assert kw["max_redirects"] == 0 and route.request.method == "GET"
        seen.append((route.request.url, kw.get("headers")))
        if len(seen) == 1:
            raise Error(
                "Route.fetch: failed to decompress 'gzip' encoding: Error: incorrect header check\nCall log: private-host"
            )
        return SimpleNamespace(
            status=403, headers={"content-type": "text/html"}, dispose=lambda: None
        )

    monkeypatch.setattr(Route, "fetch", fetch)
    monkeypatch.setattr(nav, "check_url", lambda *a, **kw: SimpleNamespace(allow=True))
    log = RunLog(lambda: False)
    error = Error("Route.fetch: incorrect header check")
    req = SimpleNamespace(resource_type="document", url=_URL, method="GET")
    assert not nav._retry_public_read(req, error, "catalog.test", log)
    assert not nav._transport_error(error)
    assert not nav._retry_public_read(
        req, Error("denied: incorrect header check"), "catalog.test", log, entry=True
    )
    req.resource_type = "stylesheet"
    assert not nav._retry_public_read(req, error, "catalog.test", log, entry=True)
    with (
        nav.public_page(_URL, log) as page,
        pytest.raises(ResearchStop, match="source_access_denied"),
    ):
        nav._visit(page, _URL, "catalog.test", log, entry=True, table_entry=True)
    assert seen == [(_URL, None), (_URL, {"accept-encoding": "identity"})]
    assert "private-host" not in str(log.events)


@pytest.mark.parametrize(
    "kind,status,reason",
    [
        ("script", 429, "source_rate_limited"),
        ("script", 401, "source_requires_login"),
        ("stylesheet", 403, "source_access_denied"),
        ("stylesheet", 429, "source_rate_limited"),
        ("fetch", 429, "source_rate_limited"),
    ],
)
def test_denied_dependency_stops_this_request_and_queued_reads(monkeypatch, kind, status, reason):
    from playwright.sync_api import Route

    from runtime.execution.misc.computer_evidence import stop_message
    from tests.conftest import requires_chromium

    requires_chromium()
    seen = []
    delivered = []
    first = {
        "script": '<script src="/first.js" onerror="after()"></script>',
        "stylesheet": '<link rel="stylesheet" href="/first.css" onerror="after()">',
        "fetch": '<script>fetch("/first.json").catch(()=>after())</script>',
    }[kind]
    src = (
        """<script>
        function after(){
          const next=document.createElement('script');
          next.src='/second.js';document.head.appendChild(next);
        }
        </script>"""
        + first
        + "<p>Partial</p>"
    )
    original = Route.fulfill

    def fetch(route, **kw):
        name = route.request.resource_type
        seen.append((name, route.request.url))
        return SimpleNamespace(
            status=200 if name == "document" else status,
            headers={"content-type": "text/html"},
            dispose=lambda: None,
        )

    def deliver(route, **kw):
        delivered.append(route.request.resource_type)
        return original(route, status=200, content_type="text/html", body=src)

    monkeypatch.setattr(Route, "fetch", fetch)
    monkeypatch.setattr(Route, "fulfill", deliver)
    monkeypatch.setattr(nav, "check_url", lambda *a, **kw: SimpleNamespace(allow=True))
    revoked = False
    log = RunLog(lambda: revoked)
    with nav.public_page(_URL, log) as page:
        with pytest.raises(ResearchStop, match=reason) as err:
            nav._visit(page, _URL, "catalog.test", log, entry=True, table_entry=True)
            page.wait_for_timeout(300)
            log.gate()
        assert err.value.status == "needs_user_takeover"
        page.wait_for_timeout(120)
        with pytest.raises(ResearchStop, match=reason):
            nav._visit(page, _URL, "catalog.test", log, entry=True)
        revoked = True
        with pytest.raises(ResearchStop, match="permission_revoked"):
            log.gate()
    assert [name for name, _ in seen] == ["document", kind]
    assert delivered == ["document"]
    assert [e.get("status") for e in log.events if e["action"] == "asset_unavailable"] == [status]
    assert "first." not in str(log.events)
    if status == 429:
        assert all(
            "429" in stop_message(err.value.status, reason, chinese=zh) for zh in (True, False)
        )


def test_http_errors_stop_before_rendering_the_body_or_retrying(monkeypatch):
    from playwright.sync_api import Route

    from runtime.execution.misc.computer_evidence import stop_message
    from tests.conftest import requires_chromium

    requires_chromium()
    attempted: list[int] = []
    codes = {
        301: "source_redirect_out_of_scope",
        401: "source_requires_login",
        403: "source_access_denied",
        404: "source_not_found",
        410: "source_not_found",
        429: "source_rate_limited",
        503: "source_unavailable",
    }

    def fetch(route, **kw):
        assert not kw["max_redirects"] and route.request.resource_type == "document"
        attempted.append(code)
        return SimpleNamespace(
            status=code,
            headers={"content-type": "text/html", "location": "https://www.catalog.test/shop/"},
            dispose=lambda: None,
        )

    monkeypatch.setattr(Route, "fetch", fetch)
    monkeypatch.setattr(Route, "fulfill", lambda *a, **kw: pytest.fail("error page rendered"))
    monkeypatch.setattr(nav, "check_url", lambda *args, **kwargs: SimpleNamespace(allow=True))
    log = RunLog(lambda: False)
    with nav.public_page(_URL, log) as page:
        for code, reason in codes.items():
            with pytest.raises(ResearchStop, match=reason) as err:
                nav._visit(page, _URL, "catalog.test", log, entry=True, table_entry=True)
            assert err.value.status == "needs_user_takeover"
            for chinese in (True, False):
                message = stop_message(err.value.status, reason, chinese=chinese)
                assert message and message != stop_message(
                    err.value.status, "unknown", chinese=chinese
                )
                if code in (403, 429):
                    assert str(code) in message
    assert attempted == list(codes)
    errors = [e for e in log.events if e["action"] == "document_http_error"]
    assert [e["status"] for e in errors] == [401, 403, 404, 410, 429, 503]
    assert all(set(e) == {"action", "at_ms", "status"} for e in errors)


@pytest.mark.parametrize("result", ["complete", "expired", "returned", "cancel", "limit", "queued"])
def test_only_inflight_static_retry_can_finish_above_idle_threshold(result):
    elapsed = 0

    class TimedLog(RunLog):
        @property
        def elapsed(self) -> int:
            return elapsed

    log = TimedLog(lambda: result == "cancel" and elapsed >= 27000)
    assets = nav._TableAssets(pending=1)

    def tick(ms):
        nonlocal elapsed
        elapsed += ms
        if log.elapsed == 13000:
            assets.retry_deadlines.append(68000 if result == "limit" else 33000)
        if log.elapsed == 27000:
            if result == "complete":
                assets.pending = 0
            if result == "returned":
                assets.retry_deadlines.clear()

    if result == "queued":
        assets.pending = 0
        assets.queued = 1
    page = SimpleNamespace(wait_for_timeout=tick)
    if result == "complete":
        assets.wait(page, log)
        assert log.elapsed == 27000
        return
    reason = "permission_revoked" if result == "cancel" else "incomplete_page_assets"
    with pytest.raises(ResearchStop, match=reason):
        assets.wait(page, log)
    assert (
        log.elapsed
        == dict(expired=33000, returned=27000, cancel=27000, limit=55000, queued=25500)[result]
    )


@pytest.mark.parametrize("failure", ["reset", "timeout", "message"])
@pytest.mark.parametrize("slow", [False, True])
@pytest.mark.parametrize(
    "script",
    ["/main.js", "/_next/static/chunks/04a348bf6k8-5.js?dpl=dpl_a1b2c3d4e5f6g7h8i9j0klmnopqr"],
)
def test_script_timeout_adapts_only_after_a_confirmed_slow_document(
    monkeypatch, slow, script, failure
):
    from playwright.sync_api import Error, Route

    from tests.conftest import requires_chromium

    requires_chromium()
    original = Route.fulfill
    seen = []
    now = iter([0.0, 7.0 if slow else 0.2])

    def fetch(route, **kw):
        assert not kw["max_redirects"]
        kind = route.request.resource_type
        seen.append(kw["timeout"])
        if len(seen) == 2:
            assert kind == "script"
            if failure == "timeout":
                from playwright.sync_api import TimeoutError as BrowserTimeout

                raise BrowserTimeout("Route.fetch: timed out")
            if failure == "message":
                raise Error("Route.fetch: Timeout 13000ms exceeded")
            raise Error("Route.fetch: read ECONNRESET")
        return SimpleNamespace(
            status=200 if kind == "document" else 404,
            headers={"content-type": "text/html"},
            dispose=lambda: None,
        )

    def fulfill(route, *, response):
        doc = route.request.resource_type == "document"
        return original(
            route,
            status=response.status,
            content_type="text/html" if doc else "application/javascript",
            body=f'<html><body><script src="{script}"></script></body></html>' if doc else "",
        )

    monkeypatch.setattr(nav, "time", SimpleNamespace(monotonic=lambda: next(now, 8.0)))
    monkeypatch.setattr(Route, "fetch", fetch)
    monkeypatch.setattr(Route, "fulfill", fulfill)
    monkeypatch.setattr(nav, "check_url", lambda *args, **kwargs: SimpleNamespace(allow=True))
    log = RunLog(lambda: False)
    with nav.public_page(_URL, log) as page:
        nav._visit(page, _URL, "catalog.test", log, entry=True, table_entry=True)
        assert not page._echo_table_assets.retry_deadlines
    retry = (30000 if slow else 20000) if failure != "reset" else (20000 if slow else 11500)
    assert seen == [13000, 25000 if slow else 13000, retry]
    assert sum(e["action"] == "retry_static_asset" for e in log.events) == 1


@pytest.mark.parametrize(
    "condition", ["same", "different", "not_verifying", "full_browser", "already_retried"]
)
def test_verified_recheck_retains_only_its_slow_stylesheet_hint(monkeypatch, condition):
    from playwright.sync_api import Route

    from runtime.execution.suckers.research_contract import fingerprint
    from tests.conftest import requires_chromium

    requires_chromium()
    fulfill = Route.fulfill
    log = RunLog(lambda: False)
    log.entry_reload_pending = condition != "not_verifying"
    address = "https://catalog.test/theme.css?ver=23"
    for _ in range(3 if condition == "already_retried" else 1):
        href = address if condition != "different" else address + "0"
        log.add("retry_static_asset", page_id=fingerprint(href)[:12])
    sent = []

    def read(route, **kwargs):
        assert kwargs["max_redirects"] == 0
        sent.append((route.request.url, kwargs["timeout"]))
        return SimpleNamespace(
            status=200 if len(sent) == 1 else 404,
            headers={"content-type": "text/html" if len(sent) == 1 else "text/css"},
            dispose=lambda: None,
        )

    def render(route, *, response):
        fulfill(
            route,
            status=response.status,
            content_type=response.headers["content-type"],
            body=f'<link rel="stylesheet" href="{address}"><p>Catalogue</p>'
            if len(sent) == 1
            else "",
        )

    monkeypatch.setattr(Route, "fetch", read)
    monkeypatch.setattr(Route, "fulfill", render)
    monkeypatch.setattr(nav, "check_url", lambda *a, **k: SimpleNamespace(allow=True))
    with nav.public_page(_URL, log, static_html=condition != "full_browser", spent=6) as page:
        nav._visit(page, _URL, "catalog.test", log, entry=True, table_entry=True)
    assert page._echo_requests_used == 8
    assert sent == [
        (_URL, 13000),
        (address, 25000 if condition in {"same", "already_retried"} else 13000),
    ]
    assert sum(e["action"] == "retry_static_asset" for e in log.events) == (
        3 if condition == "already_retried" else 1
    )
