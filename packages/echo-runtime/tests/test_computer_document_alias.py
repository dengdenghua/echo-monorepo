"""Canonical public table entry points must never turn into arbitrary redirects."""

from __future__ import annotations

import pytest

from runtime.execution.suckers.browser_document_alias import release_alias, version_path
from runtime.execution.suckers.browser_research import _canonical_entry

_SITE = "https://manual.test"
_DOC = _SITE + "/handbook/latest/catalog.html"
_RELEASE = _SITE + "/handbook/3.28/catalog.html"
_REL = "../3.28/catalog.html"


@pytest.mark.parametrize(
    ("status", "location", "success"),
    [
        (301, "/book/lesson-alpha", True),
        (308, "https://manual.test/book/lesson-alpha", True),
        (302, "/book/lesson-alpha", False),
        (307, "/book/lesson-alpha", False),
        (303, "/book/lesson-alpha", False),
        (200, "/book/lesson-alpha", False),
        (308, "/book/lesson-alpha/", False),
        (308, "/book/lesson-alpha?tracking=1", False),
        (308, "/book/lesson-alpha#section", False),
        (308, "//manual.test/book/lesson-alpha", False),
        (308, "https://else.test/book/lesson-alpha", False),
        (308, "/other/lesson-alpha", False),
        (308, "/book/lesson-beta", False),
        (308, "/book/lesson-alpha.php", False),
        (308, "/book/%6cesson-alpha", False),
        (308, "/book/sub/../lesson-alpha", False),
        (308, "/book/lesson-alpha/../other", False),
        (308, "/book/lesson-alpha.html", False),
        (308, "/book/the-lesson-alpha.html", False),
    ],
)
def test_chapter_move_needs_a_permanent_exact_same_folder_address(status, location, success):
    source = _SITE + "/book/lesson-alpha.html"
    target = _canonical_entry(source, location, document_chapter=True, status=status)
    assert target == (_SITE + "/book/lesson-alpha" if success else "")
    assert not _canonical_entry(source, location, status=status)
    assert not _canonical_entry(source, location, document_index=True, status=status)


@pytest.mark.parametrize(
    "outcome", ["success", "temporary", "different", "second", "denied", "ordinary", "second_dns"]
)
def test_single_chapter_move_requires_a_new_verified_static_request(monkeypatch, outcome):
    from types import SimpleNamespace

    from playwright.sync_api import Route

    from runtime.execution.suckers import browser_research as nav
    from runtime.execution.suckers.research_contract import ResearchStop, RunLog
    from tests.conftest import requires_chromium

    requires_chromium()
    source = _SITE + "/book/lesson-alpha.html"
    target = source.removesuffix(".html")
    seen = []

    def fetch(route, **kwargs):
        assert kwargs["max_redirects"] == 0
        url = route.request.url
        seen.append(url)
        status = 308
        headers = {"location": "/book/lesson-alpha"}
        if url == source:
            if outcome == "temporary":
                status = 302
            if outcome == "different":
                headers["location"] = "/book/lesson-beta"
        elif url == target:
            if outcome == "second":
                headers["location"] = "/book/lesson-gamma"
            elif outcome == "denied":
                status = 403
            else:
                status, headers = 200, {"content-type": "text/html"}
        else:
            pytest.fail("unexpected chapter")
        return SimpleNamespace(status=status, headers=headers, dispose=lambda: None)

    original = Route.fulfill

    def fulfill(route, **kwargs):
        if "response" in kwargs:
            assert route.request.url == target and kwargs["response"].status == 200
            return original(
                route, status=200, content_type="text/html", body="<main><h1>2 Lesson</h1></main>"
            )
        return original(route, **kwargs)

    monkeypatch.setattr(Route, "fetch", fetch)
    monkeypatch.setattr(Route, "fulfill", fulfill)
    monkeypatch.setattr(
        nav,
        "check_url",
        lambda url, **kwargs: SimpleNamespace(allow=outcome != "second_dns" or url != target),
    )
    log = RunLog(lambda: False)
    with nav.public_page(source, log, static_html=True) as page:
        if outcome != "ordinary":
            page._echo_document_chapter = source
        if outcome == "success":
            assert nav._visit(page, source, "manual.test", log, table_entry=True) == target
            assert page.url == target and page._echo_verified_chapter == (source, target, 308)
        else:
            with pytest.raises(ResearchStop):
                nav._visit(page, source, "manual.test", log, table_entry=True)
            assert not getattr(page, "_echo_verified_chapter", None)
    assert seen == ([source, target] if outcome in ("success", "second", "denied") else [source])


def _stub(canonical=_REL, refresh=_REL, *, extra="", delay="0"):
    return (
        f'<html><head><link rel="canonical" href="{canonical}">'
        f'<meta http-equiv="Refresh" content="{delay}; URL={refresh}">{extra}'
        "</head><body>Moving</body></html>"
    ).encode()


@pytest.mark.parametrize("alias", ["stable", "current", "latest"])
@pytest.mark.parametrize("version", ["3.28", "v2.7.1", "2025.01"])
def test_same_origin_version_replacement_is_verified_twice(alias, version):
    src = _DOC.replace("/latest/", f"/{alias}/")
    target = _RELEASE.replace("3.28", version)
    observed = release_alias(src, _stub(target, _REL.replace("3.28", version)))
    assert observed == target
    assert _canonical_entry(src, observed, entry_table=True, status=200) == target
    assert not _canonical_entry(src, observed, entry_table=False, status=200)
    assert not _canonical_entry(src, observed, entry_table=True, status=302)


@pytest.mark.parametrize(
    "body",
    [
        b"",
        b"\xff",
        b" " * 33000 + _stub(),
        _stub(""),
        _stub(refresh=""),
        _stub(delay="3"),
        _stub(extra='<meta http-equiv="refresh" content="0;url=login">'),
        _stub(extra='<link rel="canonical" href="../3.28/catalog.html">'),
        _stub(extra='<base href="https://different.test">'),
        _stub(extra="<form></form>"),
        _stub(extra="<table></table>"),
        _stub().replace(b"</head>", b""),
        _stub().replace(b"<head>", b""),
        _stub().replace(b"<link ", b'<link href="attack" '),
        _stub().replace(b"<meta ", b'<meta content="0;url=other" '),
        _stub(refresh="../3.29/catalog.html"),
        _stub(refresh="https://private.test/handbook/3.28/catalog.html"),
    ],
)
def test_partial_ambiguous_or_malformed_release_stubs_never_bind(body):
    assert not release_alias(_DOC, body)


@pytest.mark.parametrize(
    "value",
    [
        "../3.28/other.html",
        "../3.28/catalog.html?request=1",
        "../3.28/catalog.html#fragment",
        "/other/3.28/catalog.html",
        "../../handbook/3.28/catalog.html",
        "../3.28/login/../catalog.html",
        "../release/catalog.html",
        "../3/catalog.html",
        "../3.28/%63atalog.html",
        "https://elsewhere.test/handbook/3.28/catalog.html",
        "https://other@manual.test/handbook/3.28/catalog.html",
        "//manual.test/handbook/3.28/catalog.html",
        "http://manual.test/handbook/3.28/catalog.html",
        "javascript:alert(0)",
        "../3.28/catalog.html\\",
    ],
)
def test_changed_origin_content_or_scope_never_binds(value):
    assert not release_alias(_DOC, _stub(value, value))


def test_implicit_head_is_limited_to_the_initial_metadata_block():
    block = _stub().split(b"<head>")[1].split(b"</head>")[0]
    stub = b'<meta charset="utf-8"><title>Moving</title><script>0</script>' + block
    assert release_alias(_DOC, stub + b"<a>Manual</a>") == _RELEASE
    for lead in (b"<body>", b"<div>", b"<title>", b"<textarea>", b"<noscript>"):
        assert not release_alias(_DOC, lead + block)
    assert not release_alias(_DOC, stub + b"<a>Move</a>" + block)


def test_release_stub_only_applies_to_named_document_and_unversioned_alias():
    assert not release_alias(_DOC + "?admin=1", _stub())
    assert not release_alias(_DOC.replace("latest", "2.5"), _stub())
    assert not version_path("/doc/latest/index.html", "/doc/2.6/index.html")
    assert not version_path("/stable/latest.html", "/2.6/different.html")
    assert not _canonical_entry(
        _DOC, _RELEASE.replace("manual.test", "external.test"), entry_table=True, status=200
    )


@pytest.mark.parametrize(
    ("status", "location", "allowed"),
    [
        (301, "/docs/the-market-data.php", True),
        (308, "/docs/a-market-data.php", True),
        (302, "/docs/the-market-data.php", False),
        (307, "/docs/the-market-data.php", False),
        (301, "/docs/the-market-data.html", False),
        (301, "/docs/the-market-data.php?logout=1", False),
        (301, "/docs/the-market-data-trends.php", False),
        (301, "/docs/the-data-market.php", False),
        (301, "/docs/new-market-data.php", False),
        (301, "/admin/the-market-data.php", False),
        (301, "https://other.test/docs/the-market-data.php", False),
        (301, "/docs/../docs/the-market-data.php", False),
    ],
)
def test_permanent_alias_requires_identical_slug_folder_and_format(status, location, allowed):
    source = _SITE + "/docs/market-data.php"
    assert bool(_canonical_entry(source, location, entry_table=True, status=status)) == allowed
    assert not _canonical_entry(source, location, status=status)
    assert not _canonical_entry(
        _SITE + "/docs/market.php", "/docs/the-market.php", entry_table=True, status=status
    )
    assert not _canonical_entry(
        _SITE + "/docs/reset-access.php",
        "/docs/the-reset-access.php",
        entry_table=True,
        status=status,
    )
