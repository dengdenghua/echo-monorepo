"""Exercise the real browser request events with injected, offline connection loss."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from runtime.execution.suckers import browser_research as nav
from runtime.execution.suckers import research_skills as runner
from runtime.execution.suckers.research_contract import ResearchStop, RunLog
from tests.conftest import requires_chromium
from tests.test_computer_research import (
    _ENTRY_TABLE,
    _ENTRY_TEXT,
    _URL,
    Answers,
    _table_page,
    service,
)


@pytest.fixture
def wire(monkeypatch):
    requires_chromium()
    from playwright.sync_api import Error, Route
    from playwright.sync_api import TimeoutError as BrowserTimeout

    def approved(url):
        assert url == _URL
        return SimpleNamespace(allow=True)

    sends = []
    inbox = []
    fulfill = Route.fulfill

    def read(route, **kwargs):
        request = route.request
        assert request.method == "GET" and request.url == _URL
        assert kwargs["max_redirects"] == 0
        sends.append(kwargs["timeout"])
        item = inbox.pop(0)
        if item == "timeout":
            raise BrowserTimeout("Route.fetch: Timeout 13000ms exceeded")
        if item == "disconnect":
            raise Error("Route.fetch: read ECONNRESET")
        if item == "unknown":
            raise Error("invalid request")
        return SimpleNamespace(
            headers={"content-type": "text/html; charset=utf-8"},
            url=request.url,
            status=item if isinstance(item, int) else 200,
            payload=item,
            dispose=lambda: None,
        )

    def render(route, *, response=None, **kwargs):
        if response is None:
            assert kwargs == {"status": 204, "body": ""}
            assert route.request.url == _URL
            fulfill(route, **kwargs)
            return
        assert response.status == 200
        fulfill(route, status=200, content_type="text/html; charset=utf-8", body=response.payload)

    monkeypatch.setattr(nav, "check_url", approved)
    monkeypatch.setattr(Route, "fetch", read)
    monkeypatch.setattr(Route, "fulfill", render)
    return sends, inbox


@pytest.mark.parametrize(
    "mode",
    [
        "stable",
        "change_other_row",
        "new_heading",
        "denied",
        "budget",
        "login",
        "repeat",
        "interrupted",
    ],
)
def test_script_reload_stays_local_and_every_row_is_checked_in_a_clean_read(
    wire, monkeypatch, mode
):
    sent, reply = wire
    html = """<!doctype html>
    <table><thead><tr><th>Route</th><th>Duration</th></tr></thead>
    <tbody><tr><td>Birch</td><td>1</td></tr><tr><td>Pine</td><td>2</td></tr>
    <tr><td>Cherry</td><td>3</td></tr></tbody></table>"""
    renewed = {
        "change_other_row": html.replace(">3<", ">99<"),
        "new_heading": html.replace("Duration", "Distance"),
        "denied": 403,
        "login": html + "<input type=password>",
    }.get(mode, html)
    reply.extend([html, renewed])
    original = nav._visit

    def refresh(page, *args, **kwargs):
        result = original(page, *args, **kwargs)
        if not page._echo_static_html:
            # Trigger a real main-frame navigation *after* our own GET.
            # Chromium must not fetch the unsolicited request.
            for _ in range(2 if mode == "repeat" else 1):
                page.evaluate("setTimeout(()=>location.reload(), 0)")
                page.wait_for_timeout(150)
        return result

    monkeypatch.setattr(nav, "_visit", refresh)
    if mode == "budget":
        monkeypatch.setattr(nav, "_REQUEST_LIMIT", 1)
    app = service(
        Answers(
            {"measure": "Duration", "order": "lowest"},
            {"entity": ["route"], "measure": ["duration"]},
            {"column": "Duration", "sort": "min"},
            {"collect": 1},
        )
    )
    planner = app.planner
    log = RunLog(lambda: False)
    state = nav.ResearchState()

    def run():
        return runner._read_public(
            _URL,
            "I prefer shorter trips. Shortlist 2 routes. You choose the metric.",
            planner,
            state,
            log,
            resuming=False,
        )

    if mode == "interrupted":

        def interrupt(home, state, log, count, spent):
            assert len(state.sections) == 1 and count == 1 and log.entry_reload_pending
            raise ResearchStop("time_budget_exhausted")

        monkeypatch.setattr(nav, "confirm_entry_reload", interrupt)
        monkeypatch.setattr(runner, "_scope_key", lambda *args, **kwargs: "browser-reload")
        answer = app.research(
            _URL, "I prefer shorter trips. Shortlist 2 routes. You choose the metric."
        )
        assert not answer["ok"] and answer["reason"] == "time_budget_exhausted"
        assert (
            len(sent) == 1
            and not {"resume", "verified_sections", "records", "table_choices"} & answer.keys()
        )
        return
    if mode == "stable":
        assert [row.name for row in run()] == ["Birch", "Pine"]
        assert not log.entry_reload_pending
        assert len(sent) == 2 and not reply
        assert [e["action"] for e in log.events if "reload" in e["action"]] == [
            "defer_entry_reload",
            "verify_entry_reload",
        ]
    else:
        from playwright.sync_api import Error as BrowserError

        if mode == "repeat":
            with pytest.raises((ResearchStop, BrowserError)):
                run()
        else:
            reason = {
                "login": "manual_input_required",
                "budget": "request_budget_exhausted",
                "denied": "source_access_denied",
            }.get(mode, "checkpoint_source_changed")
            with pytest.raises(ResearchStop, match=reason):
                run()
        assert log.entry_reload_pending
        assert any(e["action"] == "defer_entry_reload" for e in log.events)
        assert len(sent) == (1 if mode in ("budget", "repeat") else 2)
        assert not any(e["action"] == "verify_entry_reload" for e in log.events)


def _legacy_grid():
    labels = ("Mouse", "Interface", "Length (mm)", "Width (mm)", "Height (mm)", "Product page")
    head = (
        "<thead><tr>"
        + "".join(f'<th aria-controls="grid">{k}</th>' for k in labels)
        + "</tr></thead>"
    )
    body = """<tbody>
    <tr><td>Pine</td><td>Wired</td><td>108</td><td>64</td><td>37</td><td>See</td></tr>
    <tr><td>Cherry</td><td>Wired</td><td>111</td><td>66</td><td>38</td><td>See</td></tr>
    <tr><td>Cedar</td><td>Wired</td><td>-</td><td>-</td><td>-</td><td>See</td></tr>
    <tr><td>Elm</td><td>Wired</td><td>103</td><td>56</td><td>41</td><td>Note</td></tr>
    <tr><td>Maple</td><td>Wired</td><td>101</td><td>73</td><td>36</td><td>See</td></tr>
    <tr><td>Oak</td><td>Wireless</td><td>91</td><td>51</td><td>33</td><td>See</td></tr>
    </tbody>""".replace("Note", '<a href="https://no-visit.invalid/product">Note</a>')
    grid = f"""<div class="dataTables_wrapper" id="grid_wrapper">
        <div class="dataTables_filter" id="grid_filter">
        <label>Search: <input type="search" aria-controls="grid"></label></div>
        <div class="dataTables_scroll"><div class="dataTables_scrollHead">
            <div><table role="grid" class="dataTable">{head}</table></div></div>
        <div class="dataTables_scrollBody">
        <table id="grid" class="dataTable" role="grid" aria-describedby="grid_info">{head}{body}</table>
        </div></div>
        <div id="grid_info" class="dataTables_info" role="status">Showing 1 to 6 of 6 entries</div>
        </div>"""
    raw = '<table id="grid">' + head.replace(' aria-controls="grid"', "") + body + "</table>"
    return grid, raw


def test_counted_clone_rejects_incomplete_or_live_controls(wire):
    from playwright.sync_api import sync_playwright

    from runtime.evals._research_grade import (
        PUBLIC_PRODUCT_GOALS,
        _paired_table_reference,
        _ranked_reference,
    )
    from runtime.execution.suckers.browser_research_dom import _OBSERVE
    from runtime.execution.suckers.browser_verified_task import _launch

    fixed, _ = _legacy_grid()
    fixed = fixed.replace(">Mouse<", ">Product Name<")
    invalid = [
        fixed.replace("6 of 6", "6 of 7"),
        fixed.replace("6 of 6", "5 of 5"),
        fixed.replace(" of 6", " of 6 (filtered)"),
        fixed.replace('type="search"', 'type="search" value="Wired"'),
        fixed.replace('aria-controls="grid"', 'aria-controls="other"', 1),
        fixed.replace("Width (mm)", "Depth (mm)", 1),
        fixed.replace("</thead>", "</thead><tbody></tbody>", 1),
        fixed.replace("dataTables_scrollHead", "unrelated"),
        fixed.replace('id="grid_info"', 'id="grid_other"'),
        fixed.replace('id="grid_filter"', 'id="grid_info"'),
        fixed.replace('role="status"', 'role="button"'),
        fixed.replace("</label>", "</label><select></select>"),
        fixed.replace("https://no-visit.invalid/product", "mailto:someone@example.org"),
        fixed.replace("<a href=", "<a download href="),
        fixed + '<button aria-controls="grid">Next</button>',
        fixed + '<div id="grid"></div>',
    ]
    with sync_playwright() as pw, _launch(pw.chromium) as browser:
        page = browser.new_page()
        page._echo_shortlist = True
        page.set_content(fixed)
        assert (
            len(
                _ranked_reference(
                    page, next(c for c in PUBLIC_PRODUCT_GOALS if c.key == "grip_fit")
                )
            )
            == 3
        )
        question = next(c for c in PUBLIC_PRODUCT_GOALS if c.key == "grip_fit")
        reference = _ranked_reference(page, question)
        page.add_style_tag(
            content=".dataTables_scrollBody th {padding:0;border:0;height:0;font-size:0;line-height:0;}"
        )
        assert not page.locator(".dataTables_scrollBody th:visible").count()
        assert _ranked_reference(page, question) == reference
        for i, source in enumerate(invalid):
            page.set_content(source)
            if i in (0, 1, 2, 3, 5, 6):
                with pytest.raises(ValueError, match="reference_"):
                    _paired_table_reference(page.locator("table").all())
            # Exercise the browser probe before the separate reload gate.
            snap = page.evaluate(
                _OBSERVE,
                [
                    "column",
                    1024,
                    True,
                    ["column", "Product Name", ["Width (mm)"], ""],
                    None,
                    None,
                    None,
                    None,
                    None,
                    None,
                    True,
                ],
            )
            assert "fixedHeader" not in snap and not snap.get("cells"), i


@pytest.mark.parametrize("change", ["", "omit", "excluded", "partial", "missing_body"])
def test_counted_header_requires_cold_read_of_all_rows(wire, change):
    sent, reply = wire
    fixed, raw = _legacy_grid()
    if change == "partial":
        fixed = fixed.replace("<td>-</td>", "<td>103</td>", 1)
    raw = {
        "omit": raw.replace(">Maple<", ">Rose<"),
        "excluded": raw.replace(">Oak<", ">Rose<"),
        "missing_body": raw.replace(">Cedar<", ">Rose<"),
    }.get(change, raw)
    reply.extend([fixed, raw])
    app = service(
        Answers(
            {"entity": "mice", "evidence": "I prefer a narrower body"},
            {"measure": "Width", "order": "lowest"},
            {"entity": ["mouse"], "measure": ["width"]},
            {"column": "Width (mm)", "sort": "min"},
            {"collect": 1},
        )
    )
    log = RunLog(lambda: False)
    state = nav.ResearchState()

    def read():
        return runner._read_public(
            _URL,
            'For rows where interface is "Wired", I prefer a narrower body. Pick three mice.',
            app.planner,
            state,
            log,
            resuming=False,
        )

    if change:
        with pytest.raises(
            ResearchStop,
            match="non_numeric_column" if change == "partial" else "checkpoint_source_changed",
        ):
            read()
        assert log.entry_reload_pending
        assert len(sent) == (1 if change == "partial" else 2)
        return
    result = read()
    assert [r.name for r in result] == ["Elm", "Pine", "Cherry"]
    assert state.plan and state.plan.rank_omitted == 1
    assert [e["rows"] for e in log.events if e["action"] == "omit_table_missing"] == [1, 1]
    assert not reply and len(sent) == 2 and not log.entry_reload_pending


def _sticky_table():
    header = (
        '<thead><tr><th>Route<span class="dt-column-order" role="button"></span></th>'
        "<th>Duration</th></tr></thead>"
    )
    body = (
        "<tbody><tr><td>Birch</td><td>1</td></tr><tr><td>Pine</td><td>2</td></tr>"
        "<tr><td>Cherry</td><td>3</td></tr></tbody>"
    )
    raw = (
        '<table id="schedule"><thead><tr><th>Route</th><th>Duration</th></tr></thead>'
        + body
        + "</table>"
    )
    sticky = f"""<div class="dt-container" id="schedule_wrapper"><div class="dt-scroll">
     <div class="dt-scroll-head"><div><table>{header}</table></div></div>
     <div class="dt-scroll-body"><table class="dataTable" id="schedule">{header}{body}</table></div>
     <div class="dt-scroll-foot"><div><table></table></div></div></div></div>"""
    return sticky, raw


@pytest.mark.parametrize(
    "fault",
    [
        "",
        "extra_row",
        "loser",
        "id",
        "mismatch",
        "pager",
        "filter",
        "buttons",
        "clone_body",
        "access",
        "another_wrapper",
        "quota",
        "login",
    ],
)
def test_duplicated_scroll_header_requires_a_second_whole_plain_table(wire, monkeypatch, fault):
    sent, reply = wire
    sticky, plain = _sticky_table()
    sticky = {
        "mismatch": sticky.replace("Duration", "Distance", 1),
        "pager": sticky.replace(
            '<div class="dt-scroll">', '<nav>1 2 Next</nav><div class="dt-scroll">'
        ),
        "filter": sticky.replace(
            '<div class="dt-scroll">', '<input type=search><div class="dt-scroll">'
        ),
        "buttons": sticky.replace("dt-column-order", "more", 1),
        "clone_body": sticky.replace("</thead>", "</thead><tbody></tbody>", 1),
    }.get(fault, sticky)
    plain = {
        "extra_row": plain.replace("</tbody>", "<tr><td>Oak</td><td>5</td></tr></tbody>"),
        "loser": plain.replace(">3<", ">4<"),
        "id": plain.replace("schedule", "other"),
        "access": 403,
        "another_wrapper": sticky,
        "login": plain + "<input type=password>",
    }.get(fault, plain)
    reply.extend([sticky, plain])
    if fault == "quota":
        monkeypatch.setattr(nav, "_REQUEST_LIMIT", 1)
    app = service(
        Answers(
            {"measure": "Duration", "order": "lowest"},
            {"entity": ["route"], "measure": ["duration"]},
            {"column": "Duration", "sort": "min"},
            {"collect": 1},
        )
    )
    log = RunLog(lambda: False)
    state = nav.ResearchState()

    def read():
        return runner._read_public(
            _URL,
            "I prefer shorter trips. Shortlist 2 routes. You choose the metric.",
            app.planner,
            state,
            log,
            resuming=False,
        )

    if not fault:
        assert [r.name for r in read()] == ["Birch", "Pine"]
        assert not log.entry_reload_pending and len(sent) == 2 and not reply
        assert [
            e["action"]
            for e in log.events
            if e["action"] in ("verify_original_table", "original_table_checked")
        ] == ["verify_original_table", "original_table_checked"]
        return
    blocked = fault in ("mismatch", "pager", "filter", "buttons", "clone_body")
    expected = {
        "quota": "request_budget_exhausted",
        "access": "source_access_denied",
        "login": "manual_input_required",
    }.get(fault, "table_rows_incomplete" if blocked else "checkpoint_source_changed")
    with pytest.raises(ResearchStop, match=expected):
        read()
    assert len(sent) == (1 if blocked or fault == "quota" else 2)
    assert not any(e["action"] == "original_table_checked" for e in log.events)
    if not blocked:
        assert log.entry_reload_pending


def _html(name="Maple"):
    return _table_page([(name, "12", ""), ("Pine", "45", ""), ("Cedar", "32", "")])


@pytest.mark.parametrize("change", [False, True])
def test_disconnected_resume_uses_a_new_context_and_still_checks_the_source(wire, change):
    sent, reply = wire
    reply.append(_html())
    state = nav.ResearchState()
    planner = service(Answers(_ENTRY_TABLE, {"collect": 1})).planner

    def run(resume, log):
        return runner._read_public(_URL, _ENTRY_TEXT, planner, state, log, resuming=resume)

    initial = run(False, RunLog(lambda: False))
    assert len(initial) == 2
    reply.extend(["disconnect", "disconnect", _html("River") if change else _html()])
    log = RunLog(lambda: False)
    if change:
        with pytest.raises(ResearchStop, match="checkpoint_source_changed"):
            run(True, log)
    else:
        assert run(True, log) == initial
        assert any(e["action"] == "checkpoint_rechecked" for e in log.events)
    assert sent == [13000, 13000, 11500, 13000]
    assert sum(e["action"] == "reconnect_entry" for e in log.events) == 1
    assert not reply


@pytest.mark.parametrize(
    "events,expected",
    [
        (["disconnect", "disconnect", "disconnect"], "source_connection_interrupted"),
        (["disconnect", 403], "source_access_denied"),
        (["disconnect", 429], "source_rate_limited"),
        ([401], "source_requires_login"),
        (["unknown"], "navigation_failed"),
    ],
)
def test_no_fourth_get_no_reconnection_on_denial_or_unknown_error(wire, events, expected):
    sent, reply = wire
    reply.extend(events)
    state = SimpleNamespace(plan=True, sections=[1], sides=[])

    def visit(page, home, goal, planner, state, log):
        return nav._visit(page, home, "catalog.test", log, entry=True, table_entry=True)

    from unittest.mock import patch

    with patch.object(runner, "navigate", visit), pytest.raises(ResearchStop, match=expected):
        runner._read_public(_URL, _ENTRY_TEXT, None, state, RunLog(lambda: False), resuming=True)
    assert len(sent) == len(events)
    assert not reply


@pytest.mark.parametrize("last", ["ok", "timeout", 403])
def test_a_timeout_only_extends_the_existing_retry(wire, last):
    sent, reply = wire
    reply.extend(["timeout", _html() if last == "ok" else last])
    log = RunLog(lambda: False)
    from urllib.parse import urlsplit

    with nav.public_page(_URL, log) as page:

        def visit():
            nav._visit(page, _URL, urlsplit(_URL).netloc, log, entry=True, table_entry=True)

        if last == "ok":
            visit()
        else:
            reason = "source_access_denied" if last == 403 else "source_connection_interrupted"
            with pytest.raises(ResearchStop, match=reason):
                visit()
    assert not reply and sent == [13000, 20000]
    assert sum(e["action"] == "retry_document" for e in log.events) == 1


def test_new_goal_has_only_one_transport_retry(wire):
    sent, reply = wire
    reply.extend(["disconnect", "disconnect"])
    with pytest.raises(ResearchStop, match="source_connection_interrupted"):
        runner._read_public(
            _URL,
            _ENTRY_TEXT,
            service(Answers(_ENTRY_TABLE)).planner,
            nav.ResearchState(),
            RunLog(lambda: False),
            resuming=False,
        )
    assert len(sent) == 2


@pytest.mark.parametrize("slow", [True, False])
@pytest.mark.parametrize(
    ("outcome", "reason"),
    [
        ("disconnect", "source_connection_interrupted"),
        (403, "source_access_denied"),
        (429, "source_rate_limited"),
        ("unknown", "navigation_failed"),
    ],
)
def test_disconnected_secondary_document_keeps_attempt_limit_and_reason(
    wire, monkeypatch, slow, outcome, reason
):
    from urllib.parse import urlsplit

    sent, reply = wire
    reply.extend([_html(), outcome])
    if outcome == "disconnect":
        reply.append(outcome)
    now = iter([0.0, 6.0 if slow else 0.1, 10.0, 10.1, 11.0, 11.1])
    monkeypatch.setattr(nav, "time", SimpleNamespace(monotonic=lambda: next(now)))
    log = RunLog(lambda: False)
    origin = urlsplit(_URL).netloc
    with nav.public_page(_URL, log) as page:
        nav._visit(page, _URL, origin, log, entry=True, table_entry=True)
        with pytest.raises(ResearchStop, match=reason):
            nav._visit(page, _URL, origin, log, table_entry=True)
    expected = [13000, 25000 if slow else 13000]
    if outcome == "disconnect":
        expected.append(20000 if slow else 11500)
        assert sum(e["action"] == "document_transport_lost" for e in log.events) == 1
    assert sent == expected
    assert not reply


@pytest.mark.parametrize(
    "first,last,blocked",
    [
        (502, "data", ""),
        (504, "data", ""),
        (502, 504, "source_unavailable"),
        (502, 403, "source_access_denied"),
        (504, 429, "source_rate_limited"),
        (502, "disconnect", "source_unavailable"),
        ("disconnect", 502, "source_unavailable"),
    ],
)
def test_transient_gateway_loss_never_replays_a_denial_or_chains_attempts(
    wire, first, last, blocked
):
    sent, reply = wire
    reply.extend([first, _html() if last == "data" else last])
    log = RunLog(lambda: False)
    with nav.public_page(_URL, log) as page:

        def visit():
            nav._visit(page, _URL, "catalog.test", log, entry=True, table_entry=True)

        if blocked:
            with pytest.raises(ResearchStop, match=blocked):
                visit()
        else:
            visit()
            assert "Maple" in page.locator("body").inner_text()
    assert not reply and sent == [13000, 11500]
    retries = [i for i in log.events if i["action"] == "retry_gateway"]
    assert [i["status"] for i in retries] == ([] if first == "disconnect" else [first])
    assert all(set(i) == {"action", "status", "at_ms"} for i in retries)


def test_gateway_requires_authority_time_and_a_plain_entry_without_server_instructions(monkeypatch):
    req = SimpleNamespace(method="GET", url=_URL, resource_type="document")
    response = SimpleNamespace(url=_URL, status=504, headers={})

    def offer(log=None):
        return nav._retry_gateway(req, response, "catalog.test", log or RunLog(lambda: False))

    monkeypatch.setattr(nav, "check_url", lambda _: SimpleNamespace(allow=False))
    monkeypatch.setattr(nav, "time", SimpleNamespace(sleep=lambda _: None))
    assert not offer()
    monkeypatch.setattr(nav, "check_url", lambda _: SimpleNamespace(allow=True))
    for k in (
        "Set-Cookie",
        "Retry-After",
        "Location",
        "WWW-Authenticate",
        "cf-mitigated",
        "Content-Disposition",
    ):
        response.headers = {k: "x"}
        assert not offer()
    response.headers = {}
    for s in (301, 401, 403, 429, 500, 503):
        response.status = s
        assert not offer()
    response.status = 502
    req.url = response.url = _URL + "?q=topic"
    assert not offer()
    req.url = response.url = _URL
    assert not offer(RunLog(lambda: False, budget=12))
    req.method = "POST"
    assert not offer()
    req.method = "GET"
    revoked = iter([False, True])
    with pytest.raises(ResearchStop, match="permission_revoked"):
        offer(RunLog(lambda: next(revoked)))
    log = RunLog(lambda: False)
    assert offer(log) and not offer(log)
