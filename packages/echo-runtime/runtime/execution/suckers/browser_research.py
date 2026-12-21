"""Goal-directed, isolated public browsing. No profile, form submission, or arbitrary model URLs."""

from __future__ import annotations

import contextlib
import re
import time
from collections import deque
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field, replace
from decimal import Decimal
from typing import TYPE_CHECKING, Any, cast
from urllib.parse import parse_qsl, quote, unquote, urldefrag, urljoin, urlsplit, urlunsplit

from runtime.execution.misc.metric_intent import MetricRequest, metric_request
from runtime.execution.misc.shortlist_intent import delegates_measure, shortlist_request
from runtime.execution.misc.spoken_recommendation import direct_question, from_seal
from runtime.safety.auth.url_guard import check_url

from .browser_document_alias import article_alias, possible_manual, release_alias, version_path
from .browser_public_assets import PublicAssets
from .browser_research_details import check_disclosure_count, disclosures, open_details
from .browser_research_directory import DirectoryHop, DirectoryMenu, _column_titles, directory_path
from .browser_research_dom import (
    PageData,
    collections_for,
    detached_section,
    hint_headings,
    observe,
    table_options,
    visible_headings,
)
from .browser_research_metrics import MetricSearch
from .browser_research_model import ResearchPlanner
from .browser_research_reference import blocked_direction
from .browser_research_sections import drawer_links, expand_section, leave_directory, sections
from .browser_research_tabs import (
    TableTab,
    activate_tab,
    check_consent,
    check_missing_content,
    check_tab_page,
    reveal_lazy_directory,
    reveal_lazy_listings,
    reveal_lazy_table,
    table_tabs,
)
from .browser_verified_task import _launch
from .office_checkpoint import OfficeCheckpoint
from .research_contract import (
    MAX_RANK_ROWS,
    RESEARCH_HEIGHT,
    RESEARCH_WIDTH,
    Finding,
    Inquiry,
    ReadingDecision,
    ResearchStop,
    RunLog,
    TableDecision,
    filter_with_omissions,
    fingerprint,
    linked_table_request,
    numeric_rows,
    page_count,
    requirements,
    site_columns,
    site_table_request,
    split_table_filter,
    table_target,
    validate_findings,
)
from .research_delivery import Delivery, PreviewRevision, ReportPreview
from .research_detail import DetailProgress
from .research_lookup_choice import confirm_lookup, lookup_heading, offer_lookup
from .research_rows import bound_rows

if TYPE_CHECKING:
    from playwright.sync_api import Page

    class _ResearchPage(Page):
        """Per-page state shared by the request handlers and the navigation loop."""

        _echo_static_html: bool
        _echo_public_context: bool
        _echo_tab_network: bool
        _echo_reload_count: int
        _echo_table_assets: _TableAssets | None
        _echo_requested_document: str | None
        _echo_entry_lost: bool
        _echo_document_error: int
        _echo_redirect_status: int
        _echo_canonical: str
        _echo_requests_used: int


_REQUEST_LIMIT = 180
_MUTATION = re.compile(
    r"(?:^|[^\w]|_)(?:(?:sign|log)[\s_+-]*(?:in|out)|sign[\s_+-]*up|delete|remove|"
    r"unsubscribe|unfollow|purchase|checkout|payment|cancel|destroy|reset|redeem|confirm|"
    r"password|register|cart|account|auth|oauth|token|download|upload|submit|buy|send)(?:[^\w]|_|$)|"
    r"注销|删除|下单|付款|结算|支付|登录|退出|取消订阅|上传|上傳|提交|发送|购买",
    re.I,
)
_SECRET = re.compile(
    r"(?:password|access_key|api.?key|secret|auth|token|session|signature|email|passcode|redirect|return_?url)",
    re.I,
)
_ASSET = re.compile(
    r"\.(?:pdf|docx?|xlsx?|zip|exe|dmg|csv|pptx?|tar|gz|jpe?g|png|mp4|apk|m?js|css)(?:$|[?#])", re.I
)


def _safe_url(url: str, origin: str, *, resource: bool = False) -> bool:
    try:
        if (
            not isinstance(url, str)
            or len(url) > 800
            or not url.isascii()
            or re.search(r"[\s\\\x00-\x1f]", url)
        ):
            return False
        u = urlsplit(url)
        if (
            u.scheme != "https"
            or not u.hostname
            or u.port not in (None, 443)
            or u.username is not None
            or u.password is not None
            or u.netloc.lower() != origin
        ):
            return False
        decoded = unquote(unquote(u.path + "?" + u.query))
        if _MUTATION.search(decoded) or re.search(r"[\\\x00-\x1f]", decoded) or "://" in decoded:
            return False
        if not resource and _ASSET.search(decoded):
            return False
        return not any(
            _SECRET.search(k) or len(v) > 128 or "@" in v
            for k, v in parse_qsl(u.query, keep_blank_values=True)
        )
    except (ValueError, UnicodeError):
        return False


def normalized_entry(url: str) -> str:
    """Normalize a public entry without resolving a host or opening the network."""
    try:
        if not isinstance(url, str) or not url:
            raise ValueError
        if re.search(r"[\x00-\x20\\]", url):
            raise ValueError
        parsed = urlsplit(url)
        if (
            not parsed.hostname
            or parsed.username is not None
            or parsed.password is not None
            or parsed.port not in (None, 443)
        ):
            raise ValueError
        value = urlunsplit(
            (
                parsed.scheme,
                parsed.hostname.encode("idna").decode("ascii"),
                quote(parsed.path or "/", safe="/%:@-_.~!$&'()*+,;="),
                quote(parsed.query, safe="/%:@-_.~!$&()*+,;=?"),
                "",
            )
        )
        origin = urlsplit(value).netloc.lower()
        if not _safe_url(value, origin):
            raise ValueError
        return value
    except (ValueError, UnicodeError) as exc:
        raise ResearchStop("public_https_url_required", "error") from exc


def start_url(url: str) -> str:
    value = normalized_entry(url)
    if not check_url(value).allow:
        raise ResearchStop("public_https_url_required", "error")
    return value


def _canonical_entry(
    entry: str,
    location: str,
    *,
    entry_table: bool = False,
    status: int = 0,
    document_index: bool = False,
    document_chapter: bool = False,
) -> str:
    """Check a canonical spelling, a permanent alias or a corroborated release path."""
    if (
        not location
        or re.search(r"[%?#\\\s\x00-\x1f]", location)
        or any(item in (".", "..") for item in location.split("/"))
    ):
        return ""
    try:
        src = urlsplit(entry)
        if src.query or src.fragment or "%" in src.path or not _safe_url(entry, src.netloc):
            return ""
        resolved = urljoin(entry, location)
        if not _safe_url(resolved, src.netloc):
            return ""
        if document_chapter:
            from .browser_document_alias import chapter_landing

            if (
                status in (301, 308)
                and resolved == chapter_landing(entry)
                and location in (resolved, urlsplit(resolved).path)
            ):
                return resolved
            return ""
        path = src.path
        allowed = {path.rstrip("/") or "/", path.rstrip("/") + "/"}
        parent, _, leaf = path.rpartition("/")
        if re.fullmatch(r"(?:[a-z0-9_-]+)\.x?html?", leaf, re.I) and (
            leaf.partition(".")[0] in ("index", parent.rpartition("/")[2])
        ):
            allowed.update({parent or "/", parent + "/"})
        if resolved != entry and urlsplit(resolved).path in allowed:
            return resolved
        if entry_table:
            if document_index and status in (301, 302, 307, 308):
                from .browser_document_alias import release_directory

                if release_directory(entry, resolved):
                    return resolved
            target = urlsplit(resolved).path
            if status in (301, 308) and article_alias(path, target):
                return resolved
            if status == 200 and version_path(path, target):
                return resolved
        # Only for reading the table at the requested entry. Some versioned
        # manuals regroup files under a different section. Preserve the whole
        # prefix, depth and non-generic filename, and accept no temporary move.
        if (
            entry_table
            and status in (301, 308)
            and re.fullmatch(r"[a-z0-9_-]+\.x?html?", leaf, re.I)
            and leaf.partition(".")[0].casefold()
            not in {"index", "home", "main", "default", "overview"}
        ):
            before = path.removeprefix("/").split("/")
            after = urlsplit(resolved).path.removeprefix("/").split("/")
            if (
                len(before) >= 3
                and len(after) == len(before)
                and before[:-2] == after[:-2]
                and before[-1] == after[-1]
                and before[-2] != after[-2]
                and all(
                    re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}", segment)
                    for segment in (*before[:-1], after[-2])
                )
            ):
                return resolved
    except (ValueError, UnicodeError):  # noqa: BLE001 — invalid URL/encoding returns empty string
        pass
    return ""


@dataclass
class _TableAssets:
    pending: int = 0
    failed: bool = False
    transport_only: bool = True
    queued: int = 0
    absent: dict[tuple[str, str], int] = field(default_factory=dict)
    repeated: int = 0
    reused: int = 0
    completed: int = 0
    retry_deadlines: list[int] = field(default_factory=list)
    excluded_styles: set[str] = field(default_factory=set)

    def wait(self, page: Any, log: RunLog) -> None:
        # A static table may look stable while a script is still sorting it.
        # Count only requests from this document, never the preceding one.
        # Keep pumping the browser while the guarded resource fetch and
        # (at most one) connection retry are pending. No blind delay.
        # A long queue can be making real progress after 25.5s. Renew
        # only on a settled route for this exact document, never on new
        # requests. Keep the inactivity, total wait and turn limits.
        previous = self.completed
        idle = 0
        started = last = log.elapsed
        for tick in range(551):
            log.gate()
            if self.failed:
                raise ResearchStop("incomplete_page_assets")
            if not self.pending and not self.queued:
                return
            now = log.elapsed
            if previous != self.completed:
                previous, last, idle = self.completed, now, 0
            # A granted retry may outlast the idle interval. Give only
            # that in-flight fetch its remaining time, never a queued URL.
            # Neither condition resets the absolute 55-second cutoff.
            retry_active = self.pending > 0 and any(now < d for d in self.retry_deadlines)
            if (
                (not retry_active and (idle >= 255 or now - last >= 25500))
                or tick >= 550
                or now - started >= 55000
            ):
                break
            page.wait_for_timeout(100)
            idle += 1
        log.add("asset_wait_expired", pending=self.pending + self.queued)
        raise ResearchStop("incomplete_page_assets")


def _limit_static_reads(
    page: Any, log: RunLog, send: Callable[[Any], None]
) -> Callable[[Any], None]:
    """Playwright can deliver more routes while a synchronous fetch is waiting.

    Defer excess static assets without blocking the browser's event loop.
    Drain them under their original document or discard stale requests.
    """
    waiting: deque[tuple[Any, _TableAssets]] = deque()
    active = 0

    def schedule(route: Any) -> None:
        nonlocal active
        assets = getattr(page, "_echo_table_assets", None)
        if (
            assets is None
            or route.request.resource_type not in ("script", "stylesheet")
            or (route.request.resource_type, route.request.url) in assets.absent
        ):
            send(route)
            return
        if active >= 3:
            if len(waiting) >= _REQUEST_LIMIT:
                log.request_budget_exhausted = True
                route.abort("blockedbyclient")
                return
            assets.queued += 1
            waiting.append((route, assets))
            return
        active += 1
        try:
            send(route)
            while waiting:
                deferred, owner = waiting.popleft()
                owner.queued -= 1
                if getattr(page, "_echo_table_assets", None) is not owner:
                    with contextlib.suppress(Exception):
                        deferred.abort("blockedbyclient")
                    continue
                send(deferred)
        finally:
            active -= 1

    return schedule


@contextlib.contextmanager
def public_page(
    url: str,
    log: RunLog,
    *,
    channel: str = "auto",
    static_html: bool = False,
    reconnect: bool = False,
    spent: int = 0,
) -> Iterator[Any]:
    from playwright.sync_api import sync_playwright

    log.gate()
    # Charge the two prior attempts on reconnection. A fresh independent
    # read cannot reset the first document's budget, even before launch.
    if type(spent) is not int or spent < 0 or spent + (2 if reconnect else 0) >= _REQUEST_LIMIT:
        log.request_budget_exhausted = True
        raise ResearchStop("request_budget_exhausted")
    calls = spent + (2 if reconnect else 0)
    home = start_url(url)
    origin = urlsplit(home).netloc.lower()
    with (
        sync_playwright() as pw,
        (
            _launch(pw.chromium)
            if channel == "auto"
            else pw.chromium.launch(headless=True, channel=channel)
        ) as browser,
        browser.new_context(
            java_script_enabled=not static_html,
            accept_downloads=False,
            service_workers="block",
            permissions=[],
            viewport={"width": RESEARCH_WIDTH, "height": RESEARCH_HEIGHT},
        ) as ctx,
        contextlib.closing(PublicAssets()) as cached,
    ):
        slow_document = False
        page = cast("_ResearchPage", ctx.new_page())
        page._echo_static_html = static_html
        page._echo_public_context = True

        def route_request(route: Any) -> None:
            nonlocal calls, slow_document
            request = route.request
            assets: _TableAssets | None = None
            loaded = False
            transport_failure = False
            http_status = 0
            try:
                log.gate()
                if static_html and request.resource_type not in ("document", "stylesheet"):
                    route.abort("blockedbyclient")
                    return
                if getattr(page, "_echo_tab_local", False):
                    hover = getattr(page, "_echo_offline_hover", None)
                    if (
                        hover
                        and _safe_url(request.url, origin)
                        and hover.speculative(request, page)
                    ):
                        route.abort("blockedbyclient")
                        return
                    if request.method != "GET" or request.resource_type in (
                        "document",
                        "xhr",
                        "fetch",
                        "script",
                        "stylesheet",
                    ):
                        page._echo_tab_network = True
                    route.abort("blockedbyclient")
                    return
                if (
                    request.resource_type == "document"
                    and request.method == "GET"
                    and request.frame == page.main_frame
                    and getattr(page, "_echo_check_reload", False)
                    and getattr(page, "_echo_single_listing", False)
                    and getattr(page, "_echo_loaded_entry", False)
                    and getattr(page, "_echo_requested_document", None) is None
                    and getattr(page, "_echo_shortlist", False)
                    and not getattr(page, "_echo_cards", False)
                    and not static_html
                    and not reconnect
                    and request.url == home == page.url
                    and not urlsplit(home).query
                    and not urlsplit(home).fragment
                    and _safe_url(home, origin)
                    and check_url(home).allow
                ):
                    # Blocking a top-level reload with abort() discards the
                    # current document in Chromium. A local 204 leaves it
                    # intact. Do not fetch the unsolicited request or use
                    # this capture until a separate script-free read agrees.
                    page._echo_reload_count = getattr(page, "_echo_reload_count", 0) + 1
                    if page._echo_reload_count == 1:
                        log.entry_reload_pending = True
                        log.add("defer_entry_reload")
                        route.fulfill(status=204, body="")
                    else:
                        route.abort("blockedbyclient")
                    return
                if (
                    request.method != "GET"
                    or (
                        request.resource_type == "document"
                        and (
                            request.frame != page.main_frame
                            or request.url != getattr(page, "_echo_requested_document", None)
                        )
                    )
                    or request.resource_type
                    not in ("document", "stylesheet", "script", "xhr", "fetch")
                    or not _safe_url(
                        request.url, origin, resource=request.resource_type != "document"
                    )
                    or request.frame.parent_frame is not None
                ):
                    # The read-only URL policy also blocks styles with an
                    # action word in the path. Record only those exact CSS
                    # requests that we abort locally. Never fetch or retry
                    # them. Transport failures of allowed styles still stop.
                    owner = getattr(page, "_echo_table_assets", None)
                    if (
                        owner is not None
                        and request.resource_type == "stylesheet"
                        and request.method == "GET"
                        and request.frame == page.main_frame
                        and len(request.url) <= 800
                        and len(owner.excluded_styles) < 32
                        and (sheet := urlsplit(request.url)).netloc.lower() == origin
                        and sheet.scheme == "https"
                        and sheet.path.lower().endswith(".css")
                        and _MUTATION.search(unquote(unquote(sheet.path)))
                    ):
                        owner.excluded_styles.add(request.url)
                    route.abort("blockedbyclient")
                    return
                if request.resource_type in ("script", "stylesheet"):
                    current_assets = getattr(page, "_echo_table_assets", None)
                    if current_assets is not None:
                        # Some pages immediately re-insert missing scripts. Do
                        # not make another network request for the exact same
                        # missing resource in this document, or run a JS body.
                        missing = current_assets.absent.get((request.resource_type, request.url))
                        if missing is not None:
                            if current_assets.repeated >= _REQUEST_LIMIT:
                                log.request_budget_exhausted = True
                                route.abort("blockedbyclient")
                                return
                            current_assets.repeated += 1
                            # A page can retry in its own onerror handler.
                            # Pace repeated local errors while network slots
                            # remain free for actual styles and sorting code.
                            page.wait_for_timeout(min(500, 100 * current_assets.repeated))
                            log.gate()
                            if page._echo_table_assets is not current_assets:
                                route.abort("blockedbyclient")
                                return
                            route.fulfill(status=missing, body="")
                            return
                        assets = current_assets
                        assets.pending += 1
                if calls >= _REQUEST_LIMIT:
                    # Resource limits can affect the visible ordering of data.
                    # Stop the run instead of accepting a partially loaded page.
                    log.request_budget_exhausted = True
                    route.abort("blockedbyclient")
                    return
                if not check_url(request.url).allow:
                    route.abort("blockedbyclient")
                    return
                calls += 1
                # URL policy, live permission and request limits are checked
                # on every hit. Never reuse pages, API responses or failures.
                if assets is not None and (prior := cached.find(request)) is not None:
                    log.gate()
                    route.fulfill(response=prior)
                    assets.reused += 1
                    loaded = True
                    return
                started = time.monotonic()
                if request.resource_type == "document":
                    page._echo_requested_document = None
                # Never follow an unchecked HTTP redirect, even to the same host.
                first_entry = (
                    request.resource_type == "document"
                    and request.url == home
                    and calls == (3 if reconnect else 1)
                )
                # A slow successful document predicts slow same-origin
                # subresources too. The turn, navigation, and retry budgets
                # still apply. Never use this for untracked background reads.
                slow = slow_document and (request.resource_type == "document" or assets is not None)
                # The script-free proof starts in a fresh browser. Reuse
                # only timing evidence about this exact stylesheet, never
                # its bytes, status, authorization or request budget.
                if (
                    not slow
                    and static_html
                    and spent
                    and log.entry_reload_pending
                    and (assets is not None and request.resource_type == "stylesheet")
                ):
                    key = fingerprint(request.url)[:12]
                    slow = any(
                        e["action"] == "retry_static_asset" and e.get("page_id") == key
                        for e in log.events
                    )
                try:
                    response = route.fetch(
                        max_redirects=0, timeout=_navigation_window(log, 25000 if slow else 13000)
                    )
                except Exception as error:
                    if first_entry and reconnect:
                        page._echo_entry_lost = _transport_error(error)
                        raise
                    if calls >= _REQUEST_LIMIT or not _retry_public_read(
                        request, error, origin, log, entry=first_entry
                    ):
                        raise
                    calls += 1
                    # A timed-out first read needs more time than the
                    # interval it just exhausted. A broken socket alone
                    # gives no such signal. All existing retry gates apply.
                    timed_out = _read_failure(error) == "timeout"
                    retry_timeout = 20000 if slow or timed_out else 11500
                    if assets is not None and slow and timed_out:
                        retry_timeout = 30000
                    retry_timeout = _navigation_window(log, retry_timeout)
                    if assets is not None:
                        deadline = log.elapsed + retry_timeout
                        assets.retry_deadlines.append(deadline)
                    try:
                        # An invalid compressed stream is different from a lost
                        # socket. Ask for identity once on the same public GET.
                        # Keep all normal status, size and redirect checks.
                        if _read_failure(error) == "content_encoding":
                            response = route.fetch(
                                max_redirects=0,
                                timeout=retry_timeout,
                                headers={"accept-encoding": "identity"},
                            )
                        else:
                            response = route.fetch(max_redirects=0, timeout=retry_timeout)
                    except Exception as retry_error:
                        # A browser abort alone can mean a denial, blocked redirect
                        # or policy stop. Require both actual GETs to have failed.
                        if request.resource_type == "document" and _transport_error(retry_error):
                            page._echo_entry_lost = True
                            log.add("document_transport_lost", attempts=2)
                        raise
                    finally:
                        if assets is not None:
                            assets.retry_deadlines.remove(deadline)
                keep = False
                try:
                    if (
                        first_entry
                        and calls == 1
                        and calls < _REQUEST_LIMIT
                        and _retry_gateway(request, response, origin, log)
                    ):
                        previous = response
                        calls += 1
                        try:
                            response = route.fetch(
                                max_redirects=0, timeout=_navigation_window(log, 11500)
                            )
                        except Exception:
                            page._echo_document_error = previous.status
                            raise
                        previous.dispose()
                    headers = response.headers
                    http_status = response.status
                    # Reject denied dependencies before Chromium can execute
                    # an error body or ask for another file. A rate limit on
                    # a background request applies to the whole operation.
                    if request.resource_type != "document" and (
                        http_status == 429 or (assets is not None and http_status in (401, 403))
                    ):
                        if not log.blocked_asset_status:
                            log.blocked_asset_status = http_status
                            log.add(
                                "asset_unavailable",
                                resource=request.resource_type,
                                status=http_status,
                                transport=False,
                            )
                        route.abort("blockedbyclient")
                        return
                    log.gate()
                    if (
                        request.resource_type == "document"
                        and http_status == 200
                        and time.monotonic() - started >= 5.0
                    ):
                        slow_document = True
                    if request.resource_type == "document" and response.status >= 400:
                        # An HTTP denial or a missing document is not a
                        # navigation mismatch. Do not render error content
                        # or run scripts from it, and never retry a denial.
                        page._echo_document_error = response.status
                        route.abort("blockedbyclient")
                        return
                    if (
                        request.resource_type == "document"
                        and request.url == home
                        and response.status in (301, 302, 307, 308)
                    ):
                        page._echo_redirect_status = response.status
                        page._echo_canonical = _canonical_entry(
                            home,
                            headers.get("location", ""),
                            entry_table=getattr(page, "_echo_entry_table", False),
                            status=response.status,
                            document_index=getattr(page, "_echo_document_index", False),
                            document_chapter=static_html
                            and getattr(page, "_echo_document_chapter", None) == home,
                        )
                        if page._echo_canonical:
                            # Abort-by-block can launch Chrome's error page in parallel
                            # with our next navigation. A no-content acknowledgement
                            # discards the redirect without committing any document.
                            route.fulfill(status=204, body="")
                            return
                    if (
                        300 <= response.status < 400
                        or "attachment" in headers.get("content-disposition", "").lower()
                        or int(headers.get("content-length", "0")) > 6_000_000
                    ):
                        route.abort("blockedbyclient")
                        return
                    if (
                        request.resource_type == "document"
                        and "html" not in headers.get("content-type", "").lower()
                    ):
                        route.abort("blockedbyclient")
                        return
                    if (
                        request.resource_type == "document"
                        and response.status == 200
                        and getattr(page, "_echo_entry_table", False)
                        and request.url == home
                        and possible_manual(home)
                        and not headers.get("refresh")
                        and int(headers.get("content-length", "0")) <= 32_768
                    ):
                        # Discard a verified release stub without committing the
                        # document or letting its scripts perform any navigation.
                        candidate = release_alias(home, response.body())
                        if (
                            candidate
                            and _canonical_entry(home, candidate, entry_table=True, status=200)
                            == candidate
                        ):
                            page._echo_canonical = candidate
                            page._echo_redirect_status = 200
                            route.fulfill(status=204, body="")
                            return
                    if assets is not None and response.status in (404, 410):
                        assets.absent[request.resource_type, request.url] = response.status
                    route.fulfill(response=response)
                    loaded = 200 <= response.status < 300
                    if assets is not None and response.status == 200:
                        # A cache miss is harmless, never retry an attempted response.
                        with contextlib.suppress(Exception):
                            keep = cached.keep(request, response, started=started)
                    if assets is not None and response.status in (404, 410):
                        # A terminal missing resource applies no code or
                        # stylesheet in Chromium. The rendered page is still
                        # sampled twice. Denials, redirects, server errors and
                        # lost connections remain inconclusive.
                        log.add(
                            "asset_absent", resource=request.resource_type, status=response.status
                        )
                        loaded = True
                finally:
                    if not keep:
                        response.dispose()
            except Exception as exc:
                transport_failure = assets is not None and _transport_error(exc)
                if request.resource_type == "document" and not isinstance(exc, ResearchStop):
                    log.add("document_read_error", category=_read_failure(exc))
                with contextlib.suppress(Exception):
                    route.abort("blockedbyclient")
            finally:
                if assets is not None:
                    assets.pending -= 1
                    if loaded:
                        assets.completed += 1
                    else:
                        assets.transport_only = assets.transport_only and transport_failure
                        if not assets.failed and not log.blocked_asset_status:
                            log.add(
                                "asset_unavailable",
                                resource=request.resource_type,
                                status=http_status,
                                transport=transport_failure,
                            )
                        assets.failed = True

        ctx.route("**/*", _limit_static_reads(page, log, route_request))
        ctx.route_web_socket("**/*", lambda socket: socket.close())
        page.set_default_timeout(6000)
        page.on("dialog", lambda dialog: dialog.dismiss())
        log.add("start_browser", version=browser.version, engine=channel)
        yield page
        page._echo_requests_used = calls


def _in_scope(url: str, home: str) -> bool:
    """Stay in the approved site section, including nested product pages."""
    root = urlsplit(home).path
    target = urlsplit(url).path
    # Reject encoded separators before comparing path components. A second
    # decoder upstream must not be able to turn path text into a new route.
    if any(re.search(r"%(?:25|2f|5c|3f|23|00)|%(?![\da-f]{2})", p, re.I) for p in (root, target)):
        return False
    base = unquote(root).strip("/")
    if not root.endswith("/") and re.search(r"\.[A-Za-z][A-Za-z0-9]{0,9}$", base):
        base = base.rpartition("/")[0]
    path = unquote(target).strip("/")
    if any(p in (".", "..") for p in (*path.split("/"), *unquote(root).split("/"))):
        return False
    return not base or path == base or path.startswith(base + "/")


def _read_failure(error: Exception) -> str:
    """A fixed label for diagnostics. Do not log network messages or addresses."""
    from playwright.sync_api import Error
    from playwright.sync_api import TimeoutError as BrowserTimeout

    if not isinstance(error, Error):
        return "internal"
    if isinstance(error, BrowserTimeout):
        return "timeout"
    line = str(error).partition("\n")[0]
    if re.fullmatch(
        r"(?:Route\.fetch: )?(?:failed to decompress '(?:gzip|deflate)' encoding: (?:Error: )?)?incorrect header check",
        line,
    ):
        return "content_encoding"
    if re.search(r"(?:^|: )(?:(?:connect |read )?ETIMEDOUT|Timeout \d+ms exceeded)\b", line):
        return "timeout"
    if re.search(r"(?:^|: )getaddrinfo EAI_AGAIN\b", line):
        return "temporary_lookup"
    if re.search(
        r"(?:^|: )(?:(?:read )?(?:ECONNRESET|EPIPE)|read ECONNABORTED|socket hang up|"
        r"Client network socket disconnected before secure TLS connection was established)\b",
        line,
    ):
        return "disconnected"
    return "browser"


def _transport_error(error: Exception) -> bool:
    return _read_failure(error) in {"timeout", "temporary_lookup", "disconnected"}


def _retry_gateway(request: Any, response: Any, origin: str, log: RunLog) -> bool:
    """One idempotent retry on a transient gateway error at the bare public entry."""
    if (
        request.method != "GET"
        or request.resource_type != "document"
        or response.status not in (502, 504)
        or response.url != request.url
        or urlsplit(request.url).query
        or {
            "set-cookie",
            "location",
            "retry-after",
            "www-authenticate",
            "proxy-authenticate",
            "content-disposition",
            "cf-mitigated",
        }.intersection(k.lower() for k in response.headers)
        or any(e["action"] == "retry_gateway" for e in log.events)
        or log.elapsed + 13000 >= log.budget * 1000
        or not _safe_url(request.url, origin)
    ):
        return False
    log.gate()
    # No error body is rendered or used as an instruction. Check the
    # cancellation token and public URL policy again after the backoff.
    time.sleep(0.4)
    log.gate()
    if not check_url(request.url).allow:
        return False
    log.gate()
    log.add("retry_gateway", status=response.status)
    return True


def _retry_public_read(
    request: Any, error: Exception, origin: str, log: RunLog, *, entry: bool = False
) -> bool:
    static = request.resource_type != "document"
    encoding = entry and not static and _read_failure(error) == "content_encoding"
    if request.method != "GET" or not (encoding or _transport_error(error)):
        return False
    if static:
        extensions = {"script": (".js", ".mjs"), "stylesheet": (".css",)}
        allowed = extensions.get(request.resource_type)
        if not allowed or not _safe_url(request.url, origin, resource=True):
            return False
        parsed = urlsplit(request.url)
        # Some static CSS bundles carry a content digest in the id
        # parameter. Accept only one mixed hexadecimal cache key on
        # the unchanged GET. No document, script or arbitrary ID.
        fingerprinted_style = (
            request.resource_type == "stylesheet"
            and not parsed.fragment
            and re.fullmatch(
                r"id=(?=[0-9a-fA-F]*[0-9])(?=[0-9a-fA-F]*[a-fA-F])[0-9a-fA-F]{16,64}", parsed.query
            )
        )
        # A Next.js deployment stamp is accepted only on the original
        # same-origin static chunk. Do not extend this to routes or data.
        versioned_chunk = (
            request.resource_type == "script"
            and not parsed.fragment
            and ".." not in parsed.path
            and re.fullmatch(
                r"/_next/static/chunks/(?=[^/]*[0-9])[a-zA-Z0-9_~-][a-zA-Z0-9_~.-]{11,95}[.]js",
                parsed.path,
            )
            and re.search("[a-z]", parsed.path.rpartition("/")[2][:-3])
            and re.fullmatch(r"dpl=dpl_[0-9a-zA-Z]{24,40}", parsed.query)
        )
        if (
            not parsed.path.lower().endswith(allowed)
            or (
                not fingerprinted_style
                and not versioned_chunk
                and not re.fullmatch(
                    r"(?:(?:v|ver|version)=)?[0-9a-zA-Z._-]{0,64}|digest=[0-9a-fA-F]{8,64}|config=[a-zA-Z][a-zA-Z0-9_-]{0,50}",
                    parsed.query,
                )
            )
            or sum(e["action"] == "retry_static_asset" for e in log.events) >= 3
        ):
            return False
    log.gate()
    if (
        log.elapsed + 13000 >= log.budget * 1000
        or not _safe_url(request.url, origin, resource=static)
        or not check_url(request.url).allow
    ):
        return False
    log.gate()
    log.add(
        "retry_static_asset" if static else "retry_document", page_id=fingerprint(request.url)[:12]
    )
    return True


def _choices(view: PageData, origin: str, excluded: set[str], home: str) -> dict[str, str]:
    unique: dict[str, str] = {}
    conflicts = set()
    for label, href in view.links:
        try:
            url = urldefrag(href).url
        except ValueError:
            continue
        if (
            not label
            or _MUTATION.search(label)
            or blocked_direction(label)
            or not _safe_url(url, origin)
            or not _in_scope(url, home)
        ):
            continue
        if label in unique and unique[label] != url:
            # A tag cloud often points to /tag/x/, while inline links go
            # to the explicit first page of that very same collection.
            short, long = sorted((unique[label], url), key=len)
            if long.rstrip("/") == short.rstrip("/") + "/page/1":
                unique[label] = short
                continue
            conflicts.add(label)
        unique[label] = url
    return {k: v for k, v in unique.items() if k not in conflicts and v not in excluded}


def _directory_choices(
    view: PageData,
    origin: str,
    home: str,
    wanted: str,
    *,
    subject_lookup: bool,
    current: str = "",
) -> dict[str, str]:
    """A topic is not a requested link. Never hand foreign addresses to the planner."""
    # A jump to a section of this same document cannot be a new landing.
    # Ignore only these jumps when comparing *other* verified directory
    # titles. Explicit targets and two distinct pages must remain ambiguous.
    if current and view.directory_indexes:
        indexed = {
            name for name, _, _ in view.directory_indexes if name.casefold() != wanted.casefold()
        }
        if indexed:
            view = replace(
                view,
                links=tuple(
                    (name, href)
                    for name, href in view.links
                    if not (
                        name in indexed
                        and href.startswith(current + "#")
                        and len(href) > len(current) + 1
                    )
                ),
            )
    links = _choices(view, origin, set(), home)
    matches = set()
    for label, href in view.links:
        if label.casefold() != wanted.casefold():
            continue
        try:
            url = urldefrag(href).url
            location = urlsplit(url)
        except ValueError as exc:
            raise ResearchStop("directory_target_missing", "needs_user_takeover") from exc
        # A directory can include a partner site named after the requested
        # subject. It cannot participate in a same-origin metric lookup. For
        # a named destination, preserve the stricter literal-link check.
        if (
            subject_lookup
            and location.scheme == "https"
            and location.hostname
            and location.netloc.lower() != origin
            and not _MUTATION.search(label)
        ):
            continue
        matches.add((label, url))
    if len(matches) > 1:
        raise ResearchStop("ambiguous_target", "needs_user_takeover")
    if matches and not matches.issubset(links.items()):
        raise ResearchStop("directory_target_missing", "needs_user_takeover")
    return links


def _navigation_window(log: RunLog, limit: int) -> int:
    # Chromium treats zero as an unlimited wait. Retain cancellation checks
    # and leave the overall per-turn budget in charge, even near expiry.
    log.gate()
    return max(1, min(limit, int(log.budget * 1000) - log.elapsed))


def _visit(
    page: Any, url: str, origin: str, log: RunLog, *, entry: bool = False, table_entry: bool = False
) -> str:
    log.gate()
    if scope := getattr(page, "_echo_search_scope", None):
        scope.check_url(url)
    if not _safe_url(url, origin):
        raise ResearchStop("url_not_allowed", "needs_user_takeover")
    checking_styles = False
    try:
        page._echo_loaded_entry = False
        page._echo_table_scrolled = False
        page._echo_directory_scrolled = False
        page._echo_scroll_complete = False
        page._echo_requested_document = url
        page._echo_document_error = 0
        page._echo_entry_lost = False
        page._echo_table_assets = _TableAssets()
        page._echo_canonical = ""
        page._echo_entry_table = entry and table_entry
        page._echo_redirect_status = 0
        # CSS can change which text is visible and where each row starts.
        # Two identical reads before the stylesheet loads are not proof.
        if table_entry:
            # The table can be ready long before unrelated background scripts.
            # A stylesheet that definitively returned 404/410 will never have
            # a CSSStyleSheet. Still wait for pending styles, even on slow sites.
            # Several guarded batches of dependent scripts can postpone
            # DOMContentLoaded well beyond the timeout for one asset.
            response = page.goto(
                url, wait_until="domcontentloaded", timeout=_navigation_window(log, 60000)
            )
            page._echo_table_assets.wait(page, log)
            if page._echo_table_assets.reused:
                log.add("reuse_public_assets", items=page._echo_table_assets.reused)
            checking_styles = True
            excluded = page._echo_table_assets.excluded_styles
            if excluded:
                log.add("exclude_static_style", items=len(excluded))
            page.wait_for_function(
                """blocked => {
                  const applied = l => {
                    // Chromium can expose a placeholder sheet with
                    // inaccessible rules even when a request failed.
                    try { return !!l.sheet && l.sheet.cssRules != null; }
                    catch { return false; }
                  };
                  return [...document.querySelectorAll('link[rel~=stylesheet][href]')]
                    .every(l => l.disabled || applied(l) || (l.media && !matchMedia(l.media).matches) ||
                        new URL(l.href).origin !== location.origin || blocked.includes(l.href) ||
                        performance.getEntriesByName(l.href, 'resource').some(r =>
                            r.initiatorType === 'link' && r.responseEnd > 0 &&
                            (r.responseStatus === 404 || r.responseStatus === 410)));
                }""",
                arg=sorted(excluded),
                polling=150,
                timeout=_navigation_window(log, 18000),
            )
        else:
            response = page.goto(url, wait_until="load", timeout=_navigation_window(log, 36000))
    except ResearchStop:
        raise
    except Exception as exc:
        log.gate()
        if status := getattr(page, "_echo_document_error", 0):
            log.add("document_http_error", status=status)
            reason = {
                401: "source_requires_login",
                403: "source_access_denied",
                404: "source_not_found",
                410: "source_not_found",
                429: "source_rate_limited",
            }.get(status, "source_unavailable")
            raise ResearchStop(reason, "needs_user_takeover") from exc
        chapter = (
            not entry
            and table_entry
            and getattr(page, "_echo_static_html", False)
            and getattr(page, "_echo_document_chapter", None) == url
        )
        if (
            (entry or chapter)
            and (canonical := getattr(page, "_echo_canonical", ""))
            and canonical
            == _canonical_entry(
                url,
                canonical,
                entry_table=table_entry,
                status=page._echo_redirect_status,
                document_index=getattr(page, "_echo_document_index", False),
                document_chapter=chapter,
            )
        ):
            # The original 3xx was aborted. Dispatch a new, independently
            # checked GET through the same route, with no further redirects.
            if len(page.context.pages) != 1 or not check_url(canonical).allow:
                raise ResearchStop("unexpected_navigation", "needs_user_takeover") from exc
            status = page._echo_redirect_status
            log.add("canonical_entry", page_id=fingerprint(canonical)[:12])
            landing = _visit(page, canonical, origin, log, table_entry=table_entry)
            if chapter and landing == canonical:
                page._echo_verified_chapter = (url, landing, status)
            return landing
        if getattr(page, "_echo_redirect_status", 0) and not page._echo_canonical:
            raise ResearchStop("source_redirect_out_of_scope", "needs_user_takeover") from exc
        if getattr(page, "_echo_entry_lost", False):
            raise ResearchStop("source_connection_interrupted") from exc
        from playwright.sync_api import TimeoutError as BrowserTimeout

        if isinstance(exc, BrowserTimeout):
            if checking_styles:
                log.add("stylesheet_wait_expired")
                raise ResearchStop("table_styles_pending") from exc
            raise ResearchStop("page_load_timeout") from exc
        raise ResearchStop("navigation_failed") from exc
    log.gate()
    if not response or not response.ok or len(page.context.pages) != 1:
        raise ResearchStop("unexpected_navigation", "needs_user_takeover")
    actual = urldefrag(page.url).url
    if actual != url:
        # Some routers normalize the trailing slash with replaceState
        # after receiving a 200 response. No second document, HTTP redirect,
        # query, fragment, path change or change of origin is accepted here.
        if not (
            entry
            and table_entry
            and actual == page.url
            and response.url == url
            and response.status == 200
            and (actual + "/" == url or url + "/" == actual)
            and _canonical_entry(url, actual) == actual
            and check_url(actual).allow
        ):
            raise ResearchStop("unexpected_navigation", "needs_user_takeover")
        url = actual
        log.add("canonical_entry", page_id=fingerprint(url)[:12])
    if page.locator(
        'input[type="password"]:visible, input[autocomplete="one-time-code"]:visible'
    ).count():
        raise ResearchStop("manual_input_required", "needs_user_takeover")
    check_consent(page)
    log.add("visit", page_id=fingerprint(url)[:12])
    page._echo_loaded_entry = entry and table_entry and page.url == url
    if table_entry:
        reveal_lazy_table(page, url, log)
    return url


def _page_state(page: Any, url: str, log: RunLog, plan: Inquiry | None = None) -> PageData:
    log.gate()
    if page.is_closed() or len(page.context.pages) != 1 or urldefrag(page.url).url != url:
        raise ResearchStop("unexpected_navigation", "needs_user_takeover")
    if getattr(page, "_echo_scroll_complete", False):
        check_tab_page(page, url)
    if plan and plan.table_mode and hasattr(page, "_echo_table_assets"):
        page._echo_table_assets.wait(page, log)
    check_consent(page)
    if plan and plan.shortlist and "guest_berths" in plan.shortlist_notes:
        reveal_lazy_listings(page, url, log)
        if hasattr(page, "_echo_table_assets"):
            page._echo_table_assets.wait(page, log)
    view = (
        observe(
            page,
            plan.table_mode,
            limit=plan.per_topic,
            rank=plan.full_scan,
            target=plan.target,
            paged=plan.pages > 1,
            joint=bool(plan.required_columns),
            lookup_section=lookup_heading(page, url, plan),
            required=tuple(plan.required_columns)
            or tuple(plan.annual_columns)
            or tuple(plan.ratio_columns)
            or (*plan.filter_columns, plan.rank_column),
            section=plan.metric_section or (plan.audit_sections[0] if plan.audit_sections else ""),
            expand=(url, log) if plan.metric_goal and not plan.audit_sections else None,
            shortlist=bool(plan.shortlist),
        )
        if plan and plan.table_mode
        else observe(page)
    )
    if plan and plan.lookup_section:
        lookup_heading(page, url, plan)
    if plan and plan.shortlist and plan.pages == 1:
        check_disclosure_count(page, len(view.cells))
    if (
        plan
        and plan.shortlist
        and (
            view.month_columns != ("calendar" in plan.shortlist_notes)
            or view.model_columns != ("model_columns" in plan.shortlist_notes)
            or bool(view.measurement_proof) != ("measurement_columns" in plan.shortlist_notes)
        )
    ):
        raise ResearchStop("table_target_changed", "verification_failed")
    if plan and plan.shortlist and "guest_berths" in plan.shortlist_notes:
        from .shortlist_accommodation import confirm

        proof = confirm(page, view, plan)
        view = replace(view, identity_proof=proof)
    if getattr(page, "_echo_scroll_complete", False) or (
        plan and (plan.table_mode == "tab" or getattr(page, "_echo_tab_local", False))
    ):
        check_tab_page(page, url)
    if urldefrag(page.url).url != url:
        raise ResearchStop("page_changed")
    return view


def _replayed_menu(
    page: Any, parent: str, log: RunLog, view: PageData, hop: DirectoryHop
) -> PageData:
    """Allow a missing saved title to finish painting on this document only."""

    def matching(snapshot: PageData) -> tuple[tuple[str, str], ...]:
        return tuple(pair for pair in snapshot.links if pair[0].casefold() == hop.label.casefold())

    # A visible name with a changed address, case, description or duplicate
    # must go straight to the original checks. Never poll a conflict away.
    if len(view.links) >= 300 or matching(view):
        return view
    log.add("wait_directory_link")
    for delay in (120, 240, 360, 480):
        log.gate()
        page.wait_for_timeout(delay)
        view = _page_state(page, parent, log)
        if len(view.links) >= 300:
            break
        found = matching(view)
        if found:
            log.gate()
            page.wait_for_timeout(120)
            stable = _page_state(page, parent, log)
            if matching(stable) != found or (
                hop.card_sha256
                and not any(
                    name == hop.label and url == hop.target and digest == hop.card_sha256
                    for name, url, digest in (*view.directory_cues, *view.directory_indexes)
                )
            ):
                raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
            return stable
    return view


def _directory_link_view(
    page: Any, home: str, topic: str, plan: Inquiry, log: RunLog
) -> PageData | None:
    """On an index with broken assets, use only a named link, never any rows.

    A quoted target can include a short label in parentheses. The selected
    link is checked a second time immediately before navigation. The report
    then requires a fresh observation and all assets at the destination.
    """
    assets = getattr(page, "_echo_table_assets", None)
    if (
        plan.table_mode not in ("first", "unique")
        or not isinstance(assets, _TableAssets)
        or not assets.failed
        or not assets.transport_only
        or assets.pending
        or assets.queued
    ):
        return None
    view = _page_state(page, home, log)
    names = {topic.casefold()}
    if match := re.search(r"[（(]([^()（）]{2,80})[）)]$", topic):
        names.add(match[1].strip().casefold())
    if any(n in h.casefold() for n in names for h in (view.title, *view.headings)):
        return None
    choices = _choices(view, urlsplit(home).netloc.lower(), {home}, home)
    labels = [label for label in choices if label.casefold() in names]
    if len(labels) != 1:
        return None
    name = labels[0]
    log.add("directory_link_only")
    return PageData(view.title, view.headings, ((name, choices[name]),), (), ())


@dataclass(frozen=True)
class PageProof:
    source: str
    digest: str
    arrival: str


@dataclass
class ResearchState:
    plan: Inquiry | None = None
    sections: list[list[Finding]] = field(default_factory=list)
    proofs: list[list[PageProof]] = field(default_factory=list)
    arrivals: dict[str, str] = field(default_factory=dict)
    steps: int = 0
    delivery: Delivery | None = None
    report_preview: ReportPreview | None = field(default=None, repr=False)
    preview_shown: bool = False
    preview_code: str = field(default="", repr=False)
    preview_approved: bool = False
    preview_revision: PreviewRevision | None = field(default=None, repr=False)
    directory: tuple[DirectoryHop, ...] = ()
    office: OfficeCheckpoint = field(default_factory=OfficeCheckpoint, repr=False, compare=False)
    table_tab: TableTab | None = None
    metric_proof: str = ""
    group_proof: str = ""
    detail: DetailProgress | None = field(default=None, repr=False)
    catalog_path: tuple[str, ...] = field(default=(), repr=False)
    profile_links: tuple[tuple[str, str, str], ...] = field(default=(), repr=False)
    profile_names: list[str] = field(default_factory=list, repr=False)
    # One leaf per origin or per requested query, never a shared session.
    search_form: str = ""
    reading_choice: ReadingDecision | None = field(default=None, repr=False)
    table_choice: TableDecision | None = field(default=None, repr=False)
    reading_folds: tuple[str, ...] = field(default=(), repr=False)
    reading_route: tuple[tuple[str, str], ...] = field(default=(), repr=False)
    reading_indexes: tuple[tuple[str, str, str], ...] = field(default=(), repr=False)
    study_review: str = field(default="", repr=False)
    number_terms: tuple[str, ...] = field(default=(), repr=False)
    parameter_focus: tuple[str, ...] = field(default=(), repr=False)
    sides: tuple[ResearchState, ...] = field(default=(), repr=False)

    def rows(self) -> list[Finding]:
        return [r for section in self.sections for r in section]


def _group_table(page: Any, url: str, plan: Inquiry, section: str, log: RunLog) -> list[Finding]:
    active = replace(plan, metric_section=section, audit_sections=())
    view = _page_state(page, url, log, active)
    tables = collections_for(view, url, active.topics[0], active)
    if len(tables) != 1 or not tables[0]:
        raise ResearchStop("table_target_changed", "verification_failed")
    return tables[0]


def _select_metric_source(
    page: Any,
    url: str,
    search: MetricSearch,
    catalogue: tuple[list[dict[str, Any]], str],
    planner: ResearchPlanner,
    log: RunLog,
    state: ResearchState,
    original: ResearchStop,
) -> Inquiry:
    """Only two identical header bindings in distinct, unambiguous named sections qualify."""
    from . import research_coverage, research_grouping

    if not (
        (search.request.reduction or search.request.year)
        and not search.request.bounds
        and not search.request.start_year
        and not search.request.section
        and original.code == "ambiguous_table_target"
        and original.matching_tables == 2
        and len(log.table_sections) == 2
    ):
        raise original
    parts = log.table_sections[0], log.table_sections[1]
    options, title = catalogue
    matches = [t for t in options if t.get("section") in parts]
    if len(matches) != 2 or [t.get("section") for t in matches] != list(parts):
        raise original
    # The object and measure must be independently present in both
    # tables. A merely similar label never authorizes using the other one.
    choice = search.match(matches[:1], title, planner, log)
    if not choice or any(
        t["columns"].count(header) != 1
        for t in matches
        for header in (*choice.topics, choice.rank_column)
    ):
        raise original
    data = (
        _group_table(page, url, choice, parts[0], log),
        _group_table(page, url, choice, parts[1], log),
    )
    crosscheck = research_grouping.crosscheck if choice.reduction else research_coverage.crosscheck
    which, state.group_proof = crosscheck(data, choice, parts, log, planner)
    log.table_sections = []
    return replace(choice, audit_sections=(parts[which], parts[1 - which]))


def _verify_metric_source(
    page: Any,
    url: str,
    plan: Inquiry,
    selected: list[Finding],
    state: ResearchState,
    log: RunLog,
    *,
    resume: bool,
) -> None:
    if not plan.audit_sections and not state.group_proof:
        return
    from . import research_coverage, research_grouping

    crosscheck = research_grouping.crosscheck if plan.reduction else research_coverage.crosscheck

    reason = "checkpoint_source_changed" if resume else "page_changed"
    try:
        if len(plan.audit_sections) == 2 and state.group_proof:
            details, summary = plan.audit_sections
            totals = _group_table(page, url, plan, summary, log)
            _, digest = crosscheck((selected, totals), plan, (details, summary), log)
            if (
                digest == state.group_proof
                and fingerprint(visible_headings(page)) == state.metric_proof
            ):
                return
    except ResearchStop as exc:
        if exc.status != "cancelled" and exc.code in (
            "ambiguous_table_target",
            "group_summary_disagrees",
            "group_result_mismatch",
            "table_target_changed",
            "group_value_unsupported",
            "group_label_unclear",
            "group_count_insufficient",
        ):
            raise ResearchStop(reason, "needs_user_takeover") from exc
        raise
    raise ResearchStop(reason, "needs_user_takeover")


def _verify_section(
    page: Any,
    url: str,
    topic: str,
    plan: Inquiry,
    rows: list[Finding],
    log: RunLog,
    arrival: str,
    initial: PageData | None = None,
) -> bool:
    page.wait_for_timeout(120)
    view = _page_state(page, url, log, plan)
    if scope := getattr(page, "_echo_search_scope", None):
        scope.verify(page, url, rows)
    if plan.shortlist and (
        initial is None
        or initial.identity_proof != view.identity_proof
        or initial.measurement_proof != view.measurement_proof
        or initial.shared_notes != view.shared_notes
        or initial.rank_page != view.rank_page
        or initial.rank_landing != view.rank_landing
        or (initial.rank_page and initial.links != view.links)
    ):
        return False
    if rows not in collections_for(view, url, topic, plan, arrived_via=arrival):
        return False
    if catalog := getattr(page, "_echo_catalog", None):
        catalog.confirm(initial, view, url, rows, plan)
    return True


def _ready_collection(
    page: Any,
    url: str,
    topic: str,
    plan: Inquiry,
    arrival: str,
    log: RunLog,
    *,
    stop_on_menu: bool = False,
) -> tuple[PageData, list[list[Finding]]]:
    """Allow asynchronously rendered lists on landings, subsequent pages and resume."""
    for delay in (0, 140, 270, 430, 620, 770):
        if delay:
            log.gate()
            log.add("wait_for_content")
            page.wait_for_timeout(delay)
        view = _page_state(page, url, log, plan)
        rows = collections_for(view, url, topic, plan, arrived_via=arrival)
        if rows or (stop_on_menu and view.links):
            return view, rows
    return view, []


def _samples(candidates: list[list[Finding]], plan: Inquiry) -> list[dict[str, Any]]:
    # An observed table can start with a serial number, region or source
    # ranking. Use the verified subject without reordering the evidence.
    subject = (
        plan.topics[0].casefold() if plan.table_mode == "column" and len(plan.topics) == 1 else ""
    )

    if (
        subject
        and plan.metric_goal
        and plan.rank_column
        and plan.table_only
        and not plan.shortlist
        and not plan.reduction
        and not plan.annual_columns
        and len(candidates) == 1
        and candidates[0]
    ):
        # A name like River says nothing about the kind of entity. For a
        # single verified table expose the actual bound headings, no cells.
        group = candidates[0]
        pair = (plan.topics[0], plan.rank_column)
        headers = tuple(name for name, _ in group[0].fields)
        labels = [name for name in headers if name in pair]
        if (
            len(labels) != 2
            or len(set(labels)) != 2
            or any(tuple(name for name, _ in row.fields) != headers for row in group)
        ):
            # Do not fall back to item text or send any part of a shifted
            # table when real columns no longer support this binding.
            raise ResearchStop("table_target_changed", "verification_failed")
        return [{"id": 1, "columns": labels, "count": len(group)}]

    def sample(item: Finding) -> str:
        value = item.name
        if subject:
            labels = [cell for key, cell in item.fields if key.casefold() == subject]
            if len(labels) == 1:
                value = labels[0]
        # Redact first so an address straddling the limit cannot leak a prefix.
        return re.sub(r"\S+@\S+|https?://\S+", "…", value, flags=re.I)[:85]

    return [
        {"id": i, "sample": sample(group[0]), "count": len(group)}
        for i, group in enumerate(candidates, 1)
    ]


def _next_page(view: PageData, first: str, seen: set[str]) -> str:
    links = _choices(view, urlsplit(first).netloc.lower(), seen, first)
    next_urls = {
        url
        for label, url in links.items()
        if re.fullmatch(r"(?:next(?:\s+page)?|下一页|下页)\s*[>›»→]*", label, re.I)
    }
    if len(next_urls) != 1:
        raise ResearchStop("next_page_not_unique", "needs_user_takeover")
    url = next_urls.pop()
    numbers = re.findall(r"(?:[?&](?:p|page|paged)=|/page[-/])(\d+)(?=$|[.?&#/])", url, re.I)
    if numbers and any(int(n) != len(seen) + 1 for n in numbers):
        raise ResearchStop("unexpected_page_number", "needs_user_takeover")
    return url


_PAGE_PARAM = re.compile(r"p|page|paged|page_?(?:num|no|number)", re.I)


def _page_parameters(url: str) -> tuple[list[tuple[str, str]], list[tuple[str, str]]]:
    regular: list[tuple[str, str]] = []
    pages: list[tuple[str, str]] = []
    for key, value in parse_qsl(urlsplit(url).query, keep_blank_values=True):
        (pages if _PAGE_PARAM.fullmatch(key) else regular).append((key, value))
    return regular, pages


def _next_table_page(view: PageData, first: str, seen: set[str]) -> str:
    """Follow a visible pager control only if its address proves the next ordinal.

    Never construct a URL. A stale 'next' arrow can point back to page one.
    All original filters and their order must survive a page change.
    """
    if view.rank_landing:
        raise ResearchStop("table_rows_incomplete", "needs_user_takeover")
    ordinal = str(len(seen) + 1)
    destinations = {
        href
        for label, href in view.links
        if label == ordinal
        or re.fullmatch(r"(?:next(?:\s+page)?|下一页|下页)\s*[>›»→]*", label, re.I)
    }
    if view.rank_page and (view.rank_page != len(seen) or len(destinations) != 1):
        # A correct number link cannot mask a contradictory Next.
        raise ResearchStop("next_page_not_unique", "needs_user_takeover")
    return _next_address(first, seen, destinations)


def _next_address(first: str, seen: set[str], destinations: set[str]) -> str:
    """Shared by live link selection and independent, offline receipt validation."""
    start = urlsplit(first)
    query, page = _page_parameters(first)
    if (page and (len(page) != 1 or page[0][1] != "1")) or re.search(
        r"/page(?:-|/)\d+(?:\.html?)?/?$", start.path, re.I
    ):
        raise ResearchStop("unexpected_page_number", "needs_user_takeover")
    ordinal = str(len(seen) + 1)
    matched: set[str] = set()
    for href in destinations:
        if not _safe_url(href, start.netloc.lower()) or not _in_scope(href, first):
            continue
        link = urlsplit(href)
        if link.fragment or href in seen:
            continue
        fixed, counter = _page_parameters(href)
        if fixed != query:
            continue
        if counter:
            if (
                link.path != start.path
                or len(counter) != 1
                or counter[0][1] != ordinal
                or (page and page[0][0] != counter[0][0])
                or any(
                    not (previous := _page_parameters(other)[1]) or previous[0][0] != counter[0][0]
                    for other in seen - {first}
                )
            ):
                continue
        else:
            if (
                page
                or any(_page_parameters(other)[1] for other in seen - {first})
                or not (start.path.endswith("/") or start.path.endswith("/index.html"))
            ):
                continue
            folder = start.path.removesuffix("index.html")
            if not re.fullmatch(
                re.escape(folder) + rf"page(?:-|/){ordinal}(?:\.html?|/)?", link.path
            ):
                continue
        matched.add(href)
    if len(matched) != 1:
        raise ResearchStop("next_page_not_unique", "needs_user_takeover")
    return matched.pop()


def verify_rank_sources(plan: Inquiry, rows: list[Finding]) -> None:
    """Check every page, including those contributing no winners."""
    trail = plan.shortlist_sources
    if not (
        isinstance(trail, (tuple, list))
        and type(plan.pages) is int
        and len(trail) == plan.pages
        and 2 <= plan.pages <= 3
        and all(
            isinstance(url, str) and url and len(url) <= 800 and normalized_entry(url) == url
            for url in trail
        )
        and len(set(trail)) == plan.pages
        and all(row.source in trail for row in rows)
    ):
        raise ResearchStop("evidence_mismatch")
    seen = {trail[0]}
    for url in trail[1:]:
        try:
            target = _next_address(trail[0], seen, {url})
        except ResearchStop as exc:
            raise ResearchStop("evidence_mismatch") from exc
        seen.add(target)


def _digest(
    rows: list[Finding],
    identities: str = "",
    shared: tuple[int, ...] = (),
    *,
    measurement: str = "",
    landing: str = "",
) -> str:
    data = [r.as_dict() for r in rows]
    if landing:
        return fingerprint(["numbered_entry", landing, data])
    if measurement:
        # Bind the original axes and any excluded total as well as all
        # transposed cells, without treating an axis as a record link.
        return fingerprint(["measurement_columns", measurement, shared, identities, data])
    if shared:
        # Shared status cells have different semantics from two independent
        # observations, even if the rendered values would be identical.
        return fingerprint(["shared_status", shared, identities, data])
    return fingerprint([identities, data] if identities else data)


def _check_page_slice(plan: Inquiry, view: PageData, number: int) -> None:
    if not plan.shortlist or plan.pages == 1:
        return
    # Remote ordinal pages must be literal row tables. Shared cells,
    # transposed grids and per-page identity aliases cannot be stitched.
    if (
        view.rank_page != number
        or not view.has_header
        or view.month_columns
        or view.model_columns
        or view.measurement_proof
        or view.identity_proof
        or view.shared_notes
    ):
        raise ResearchStop("table_rows_incomplete", "needs_user_takeover")


def _confirm_numbered_start(
    page: Any, home: str, view: PageData, plan: Inquiry, log: RunLog, metric_proof: str
) -> PageData:
    """Confirm a landing whose Next leads to page one. Never count it twice."""
    first = view.rank_landing
    origin = urlsplit(home).netloc.lower()
    # The exact visible 1 and Next links agree. The original page must
    # be a plain directory path. Even a different ordering is a change.
    if (
        not first
        or not plan.shortlist
        or plan.pages <= 1
        or not metric_proof
        or view.rank_page != 1
        or not _safe_url(first, origin)
        or not _in_scope(first, home)
        or not home.endswith("/")
        or "?" in home
        or "#" in home
        or not first.startswith(home + "?")
        or not re.fullmatch(
            r"(?:p|page|paged|page_?(?:num|no|number))=1", first[len(home) + 1 :], re.I
        )
        or _page_state(page, home, log, plan) != view
        or fingerprint(visible_headings(page)) != metric_proof
    ):
        raise ResearchStop("table_rows_incomplete", "needs_user_takeover")
    _visit(page, first, origin, log, table_entry=True)
    explicit = _page_state(page, first, log, plan)
    _check_page_slice(plan, explicit, 1)
    if (
        explicit.rank_landing
        or explicit.columns != view.columns
        or explicit.cells != view.cells
        or fingerprint(visible_headings(page)) != metric_proof
        or explicit != _page_state(page, first, log, plan)
    ):
        raise ResearchStop("page_changed", "needs_user_takeover")
    if [h for label, h in view.links if label == "2"] != [
        _next_table_page(explicit, first, {first})
    ]:
        raise ResearchStop("next_page_not_unique", "needs_user_takeover")
    log.add("verify_numbered_start")
    return explicit


def _collect_pages(
    page: Any,
    topic: str,
    arrival: str,
    plan: Inquiry,
    selected: list[Finding],
    initial: PageData,
    planner: ResearchPlanner,
    log: RunLog,
    *,
    metric_proof: str,
    recount: bool,
) -> tuple[list[Finding], list[PageProof], int, Inquiry]:
    _check_page_slice(plan, initial, 1)
    first = url = selected[0].source
    view = initial
    if initial.rank_landing:
        view = _confirm_numbered_start(page, first, initial, plan, log, metric_proof)
        url = initial.rank_landing
    proofs = [
        PageProof(
            first,
            _digest(
                selected,
                initial.identity_proof,
                initial.shared_notes,
                measurement=initial.measurement_proof,
                landing=initial.rank_landing,
            ),
            arrival,
        )
    ]
    pool = list(selected)
    advance = _next_table_page if plan.table_mode else _next_page
    for number in range(2, plan.pages + 1):
        seen = {p.source for p in proofs}
        target = advance(view, first, seen)
        latest = _page_state(page, url, log, plan)
        if advance(latest, first, seen) != target:
            raise ResearchStop("page_changed", "needs_user_takeover")
        if plan.table_mode and (latest.columns != view.columns or latest.cells != view.cells):
            raise ResearchStop("page_changed", "needs_user_takeover")
        if plan.shortlist and (
            latest != view or fingerprint(visible_headings(page)) != metric_proof
        ):
            raise ResearchStop("page_changed", "needs_user_takeover")
        log.add("follow_next_page", page=number)
        _visit(page, target, urlsplit(first).netloc.lower(), log)
        url = target
        view, candidates = _ready_collection(page, url, topic, plan, arrival, log)
        _check_page_slice(plan, view, number)
        if plan.shortlist and fingerprint(visible_headings(page)) != metric_proof:
            raise ResearchStop("table_target_changed", "needs_user_takeover")
        if not candidates:
            raise ResearchStop("page_without_supported_results", "needs_user_takeover")
        if plan.table_mode:
            if view.columns != initial.columns:
                raise ResearchStop("table_target_changed", "needs_user_takeover")
            if len(pool) + len(view.cells) > MAX_RANK_ROWS:
                raise ResearchStop("table_scan_limit", "needs_user_takeover")
        action, choice = planner.choose(
            plan,
            topic,
            {
                "title": view.title,
                "links": [],
                "can_go_back": False,
                "collections": _samples(candidates, plan),
            },
            log,
        )
        if action != "collect" or type(choice) is not int or not 1 <= choice <= len(candidates):
            raise ResearchStop("invalid_collection")
        items = candidates[choice - 1]
        if not _verify_section(page, url, topic, plan, items, log, arrival, view):
            raise ResearchStop("page_changed", "needs_user_takeover")
        if plan.shortlist and fingerprint(visible_headings(page)) != metric_proof:
            raise ResearchStop("table_target_changed", "needs_user_takeover")
        if {(r.name, r.amount, r.detail, r.fields) for r in items} & {
            (r.name, r.amount, r.detail, r.fields) for r in pool
        }:
            raise ResearchStop("repeated_page_records", "needs_user_takeover")
        if len({r.unit for r in pool + items}) != 1:
            raise ResearchStop("inconsistent_currency_or_amount")
        pool.extend(items)
        proofs.append(PageProof(url, _digest(items), arrival))
    # Filtering, uniqueness, ties, and the cutoff are properties of the
    # whole authorized prefix. A valid first page can have no eligible row.
    if plan.shortlist:
        from .shortlist_evidence import annotate

        if plan.pages > 1:
            plan = replace(plan, shortlist_sources=tuple(p.source for p in proofs))
        plan = annotate(
            plan,
            pool,
            initial.identity_proof,
            shared=bool(initial.shared_notes),
            recount=recount,
        )
        if initial.shared_notes:
            log.add("verify_shared_status", rows=len(initial.shared_notes))
        if plan.card_batch:
            log.add("verify_card_batch", rows=len(pool), records=plan.per_topic)
        if "dual_units" in plan.shortlist_notes:
            log.add("verify_unit_displays", rows=len(pool))
    picked, omitted = _select_rows(pool, plan, log, identities=initial.identity_proof)
    return picked, proofs, omitted, plan


def _select_rows(
    pool: list[Finding], plan: Inquiry, log: RunLog, *, identities: str = ""
) -> tuple[list[Finding], int]:
    """Select from the complete observed input both initially and on re-entry."""
    omitted = 0
    if len(pool) < plan.per_topic:
        raise ResearchStop("incomplete_results")
    if plan.annual_columns:
        from .research_annual_change import change_rows

        return change_rows(pool, plan, log), 0
    if plan.reduction:
        from .research_grouping import group_rows

        return group_rows(pool, plan, log), 0
    if plan.conditions:
        # The page proof above covers excluded rows too. Changes to a
        # previously excluded value invalidate a resumed result.
        scanned = len(pool)
        pool, omitted = filter_with_omissions(pool, plan)
        log.add("filter_table", rows=scanned, records=len(pool))
        if len(pool) < plan.per_topic:
            raise ResearchStop("insufficient_filtered_rows", "needs_user_takeover")
    if plan.metric_goal:
        # A named entity can legitimately recur under a different season or
        # region. Reject ties in identity across the entire eligible population.
        from .research_contract import check_entities

        distinguish = bool(plan.shortlist and identities and "linked" in plan.shortlist_notes)
        check_entities(
            plan, pool, comparison_duplicates=set() if distinguish else log.comparison_duplicates
        )
    if plan.rank_column:
        # Keep the page-order proof over *all* inputs to the ranking so a
        # previously unselected value cannot change silently during a resume.
        if plan.shortlist:
            from .shortlist_evidence import ranking

            selected, alternatives, _ = ranking(plan, pool)
            if alternatives != ("alternatives" in plan.shortlist_notes):
                raise ResearchStop("evidence_mismatch")
            if alternatives:
                log.add("verify_alternative_counts", rows=len(selected))
        else:
            values = numeric_rows(pool, plan.rank_column)
            values.sort(key=lambda pair: pair[0], reverse=plan.order == "highest")
            selected = [row for _, row in values]
        omitted += len(pool) - len(selected)
        if omitted:
            action = "omit_table_missing" if plan.shortlist else "omit_table_dashes"
            log.add("omit_ratio_rows" if plan.ratio_columns else action, rows=omitted)
        if len(selected) < plan.per_topic:
            raise ResearchStop("insufficient_numeric_rows", "needs_user_takeover")
        pool = selected
        if plan.shortlist:
            # A complete link proof may disambiguate non-selected names.
            # Every retained name must still be distinct in the final report.
            check_entities(plan, pool[: plan.per_topic])
        if getattr(log, "peer_table", None) is not None:
            from .comparison_lookup import capture

            if log.peer_table:
                raise ResearchStop("comparison_mismatch", "verification_failed")
            log.peer_table = capture(plan, pool, omitted)
        log.add("rank_table", rows=len(pool), records=plan.per_topic)
    elif omitted:
        log.add("omit_table_dashes", rows=omitted)
    if plan.pages > 1:
        if plan.kind == "price" and plan.order != "first":
            pool.sort(key=lambda r: Decimal(r.amount), reverse=plan.order == "highest")
        log.add("combine_pages", pages=plan.pages, candidates=len(pool))
    return pool[: plan.per_topic], omitted


class _ChangedRows(ResearchStop):
    """The same verified table is present, but its full row proof differs."""


def _reopen_selection(
    state: ResearchState, plan: Inquiry, entry: str, log: RunLog, *, site: bool
) -> ReportPreview | None:
    """Reconsider one verified table in the existing checked browser.

    The exact original path, metric, headers, origin and delivery remain
    bound. Even a change below the cutoff consumes the old approval and
    requires a newly displayed review before any write.
    """
    previous = state.report_preview
    if (
        not log.allow_preview_refresh
        or log.entry_reload_pending
        or not entry
        or not previous
        or not state.preview_shown
        or not state.preview_approved
        or not state.preview_code
        or (state.preview_revision is not None and not state.preview_revision.reissued)
        or not state.office.empty
        or (state.directory and state.directory[-1].target != entry)
        or state.table_tab
        or state.table_choice
        or state.group_proof
        or state.sides
        or not state.metric_proof
        or not plan.shortlist
        or plan.shortlist[3] != ("site" if site else "page")
        or (state.directory and not site)
        or plan.pages != 1
        or not plan.entry_table
        or plan.table_mode != "column"
        or len(plan.topics) != 1
        or previous.plan != plan
        or previous.delivery != state.delivery
        or previous.rows != tuple(state.rows())
        or any(
            e["action"] == "asset_unavailable" and e.get("status") in (401, 403, 429)
            for e in log.events
        )
    ):
        return None
    log.gate()
    previous.check()
    state.preview_approved = False
    state.preview_shown = False
    state.preview_code = ""
    state.report_preview = None
    state.sections.clear()
    state.proofs.clear()
    log.add("refresh_report_selection")
    return previous


def _revalidate(
    page: Any,
    origin: str,
    plan: Inquiry,
    state: ResearchState,
    log: RunLog,
    *,
    fresh_entry: str = "",
) -> None:
    if len(state.proofs) != len(state.sections):
        raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
    total = sum(len(group) for group in state.proofs)
    checked = 0
    for idx, proofs in enumerate(state.proofs):
        topic = plan.topics[idx]
        if len(proofs) != plan.pages or (
            plan.shortlist
            and plan.pages > 1
            and (
                not isinstance(plan.shortlist_sources, (list, tuple))
                or tuple(p.source for p in proofs) != tuple(plan.shortlist_sources)
            )
        ):
            raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
        seen: set[str] = set()
        pool: list[Finding] = []
        shared: tuple[int, ...] = ()
        identities = ""
        for page_idx, proof in enumerate(proofs):
            if fresh_entry and idx == 0 and page_idx == 0:
                # navigate already made a fresh, validated request to this
                # exact landing in the new browser. Still re-read all cells.
                if fresh_entry != proof.source or urldefrag(page.url).url != proof.source:
                    raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
            else:
                _visit(page, proof.source, origin, log, table_entry=plan.entry_table)
            if plan.table_mode == "tab":
                activate_tab(page, proof.source, topic, log, None)
            elif state.table_tab and state.table_tab.disclosure:
                open_details(page, proof.source, log, state.table_tab, resume=True)
            elif state.table_tab:
                tab = state.table_tab
                activate_tab(page, proof.source, tab.label, log, None, discovered=tab)
            try:
                view, observed = _ready_collection(
                    page, proof.source, topic, plan, proof.arrival, log
                )
                _check_page_slice(plan, view, page_idx + 1)
            except ResearchStop as exc:
                if plan.metric_goal and exc.code in (
                    "table_target_changed",
                    "table_rows_incomplete",
                    "partial_source_ranking",
                    "ambiguous_table_target",
                ):
                    log.add("recheck_structure_changed")
                    raise ResearchStop("checkpoint_source_changed", "needs_user_takeover") from exc
                raise
            if plan.metric_goal and fingerprint(visible_headings(page)) != state.metric_proof:
                log.add("recheck_headings_changed")
                raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
            identities = view.identity_proof
            shared = view.shared_notes
            selected = next(
                (
                    r
                    for r in observed
                    if _digest(
                        r,
                        identities,
                        shared,
                        measurement=view.measurement_proof,
                        landing=view.rank_landing,
                    )
                    == proof.digest
                ),
                None,
            )
            if not selected:
                if fresh_entry and log.allow_preview_refresh:
                    raise _ChangedRows("checkpoint_source_changed", "needs_user_takeover")
                log.add("recheck_rows_changed")
                raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
            if not _verify_section(
                page, proof.source, topic, plan, selected, log, proof.arrival, view
            ):
                log.add("recheck_unstable")
                raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
            if plan.metric_goal and fingerprint(visible_headings(page)) != state.metric_proof:
                log.add("recheck_headings_changed")
                raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
            _verify_metric_source(page, proof.source, plan, selected, state, log, resume=True)
            seen.add(proof.source)
            pool.extend(selected)
            if page_idx + 1 < plan.pages:
                advance = _next_table_page if plan.table_mode else _next_page
                try:
                    if view.rank_landing:
                        view = _confirm_numbered_start(
                            page, proof.source, view, plan, log, state.metric_proof
                        )
                    current_next = advance(view, proofs[0].source, seen)
                except ResearchStop as exc:
                    # A lost or ambiguous edge makes this checkpoint stale.
                    # Do not hand the same invalid continuation back to chat.
                    raise ResearchStop("checkpoint_source_changed", "needs_user_takeover") from exc
                if current_next != proofs[page_idx + 1].source:
                    raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
            log.add("revalidate_checkpoint", evidence=proof.digest[:12])
            checked += 1
            if checked < total and checked % 3 == 0:
                log.add("checking_sources", checked=checked, pages=total)
        log.gate()
        if plan.shortlist:
            from .shortlist_evidence import annotate

            if annotate(plan, pool, identities, shared=bool(shared)) != plan:
                raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
        picked, omitted = _select_rows(pool, plan, log, identities=identities)
        if picked != state.sections[idx] or omitted != plan.rank_omitted:
            raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")


def _matching_labels(goal: str, labels: list[str]) -> tuple[str, ...]:
    """Offer literal matches, preferring longer names at the same position."""
    intervals: list[tuple[int, int, str]] = []
    for label in labels:
        match = re.search(r"(?<![0-9a-z])" + re.escape(label) + r"(?![0-9a-z])", goal, re.I)
        if match and len(label) >= 2:
            intervals.append((match.start(), match.end(), label))
    ordered = sorted(
        (a, b, label)
        for a, b, label in intervals
        if not any(x <= a and b <= y and y - x > b - a for x, y, _ in intervals)
    )
    return tuple(label for _, _, label in ordered[:12])


def _shared_menu_link(
    page: Any,
    home: str,
    menu: dict[str, str],
    state: ResearchState,
    topic: str,
    log: RunLog,
) -> tuple[str, str] | None:
    """Skip a directory reload only when both pages offer the same unique next link."""

    def matching(options: dict[str, str]) -> list[tuple[str, str]]:
        return [(k, v) for k, v in options.items() if k.casefold() == topic.casefold()]

    planned = matching(menu)
    if len(planned) != 1 or any(p.source == planned[0][1] for group in state.proofs for p in group):
        return None
    current = state.proofs[-1][-1].source
    origin = urlsplit(home).netloc.lower()
    # Check the last page again immediately before binding. A stale menu,
    # competing link or missing item falls back to the live directory.
    for _ in range(2):
        links = _choices(_page_state(page, current, log), origin, {home, current}, home)
        if matching(links) != planned:
            return None
    return planned[0]


def _reveal_first_table(page: Any, url: str, state: ResearchState, log: RunLog) -> None:
    candidates = disclosures(page, url, log, first=True)
    if not candidates:
        return
    chosen = candidates[0]
    if _MUTATION.search(chosen.label) or blocked_direction(chosen.label):
        raise ResearchStop("unsupported_tab_control", "needs_user_takeover")
    open_details(page, url, log, chosen, resume=False)
    state.table_tab = chosen


def confirm_entry_reload(
    home: str, state: ResearchState, log: RunLog, count: int, spent: int, *, fixed_header: str = ""
) -> None:
    """Require the full original table to match a fresh, isolated read."""
    plan = state.plan
    if (
        count != (0 if fixed_header else 1)
        or (fixed_header and not log.entry_reload_pending)
        or not plan
        or not plan.shortlist
        or plan.pages != 1
        or plan.table_mode != "column"
        or len(plan.topics) != 1
        or state.directory
        or state.table_tab
        or state.table_choice
        or not state.metric_proof
        or len(state.sections) != 1
        or len(state.proofs) != 1
        or len(state.proofs[0]) != 1
        or state.proofs[0][0].source != home
        or plan.card_batch
        or state.sides
        or log.table_source
        or type(spent) is not int
        or spent < 1
    ):
        raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
    log.gate()
    # No planning or retries here. Verify the heading inventory, every
    # candidate including excluded rows, the sort, and every selected cell.
    with public_page(home, log, static_html=True, spent=spent) as fresh:
        fresh._echo_shortlist = True
        if fixed_header:
            fresh._echo_plain_table = fixed_header
        fresh._echo_model_tables = "combined_models" in plan.shortlist_notes
        _revalidate(fresh, urlsplit(home).netloc.lower(), plan, state, log)
    log.gate()
    log.add("original_table_checked" if fixed_header else "verify_entry_reload", pages=1)
    log.entry_reload_pending = False


def _check_heading_hint(page: Any, parent: str, log: RunLog, headings: tuple[str, ...]) -> None:
    # Suggestions cannot choose a link, change a plan, or authorize reading.
    # Only inspect headers at the end of a failed exact two-column search.
    hint = log.heading_hint
    if not hint.applicable(headings):
        return
    log.gate()
    check_tab_page(page, parent)
    initial = hint_headings(page)
    page_id = fingerprint(parent)
    if not any(t.get("columns") for t in initial):
        hint.observe(page_id, headings, [])
        return
    page.wait_for_timeout(120)
    log.gate()
    if hasattr(page, "_echo_table_assets"):
        page._echo_table_assets.wait(page, log)
    check_tab_page(page, parent)
    hint.observe(page_id, headings, initial if initial == hint_headings(page) else [])
    check_tab_page(page, parent)


def navigate(
    page: Any, home: str, goal: str, planner: ResearchPlanner, state: ResearchState, log: RunLog
) -> list[Finding]:
    """Observe, ask the model, validate, act, re-observe. No benchmark data or site adapters."""
    origin = urlsplit(home).netloc.lower()
    at_home = False
    from runtime.execution.misc.metric_bounds import is_bound_question

    metric: MetricRequest | None
    from .research_table_choice import check_decision, narrowed, offer_tables

    brief = shortlist_request(goal)
    route = state.table_choice.site_route if state.table_choice else None
    site_section = state.table_choice.label if state.table_choice and route is not None else ""
    asked = bound_rows(goal) if state.table_choice else None
    column_choice = state.table_choice if asked and asked.pair else None
    if column_choice and (
        not asked
        or asked.site != (route is not None)
        or column_choice.source
        or column_choice.prior
        or column_choice.first_digest
        or column_choice.intent_digest
        or log.table_source
        or state.table_tab
        or brief
        or (state.plan and state.directory != (route or ()))
    ):
        raise ResearchStop("table_selection_required", "needs_user_takeover")
    if (
        route is not None
        and not column_choice
        and (
            not brief
            or not brief.site
            or not state.table_choice
            or not site_section
            or state.table_choice.source != log.table_source
            or log.table_source not in ("A", "B")
            or state.table_tab
            or (state.plan and state.directory != route)
        )
    ):
        raise ResearchStop("table_selection_required", "needs_user_takeover")
    if not brief and (spoken := direct_question(goal)):
        if state.plan:
            brief = from_seal(spoken, state.plan.shortlist)
            if not brief:
                raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
        else:
            from .research_shortlist import identify_preference

            brief = identify_preference(spoken, planner, log)
    if brief:
        if state.table_choice and route is None:
            brief = narrowed(brief, state.table_choice.label)
        from .research_shortlist import check_shortlist, propose

        if state.plan:
            try:
                metric = check_shortlist(
                    state.plan, replace(brief, section=site_section) if site_section else brief
                )
            except ResearchStop as exc:
                raise ResearchStop("checkpoint_source_changed", "needs_user_takeover") from exc
        else:
            metric = propose(brief, planner, log)
    elif state.plan and state.plan.shortlist != ():
        raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
    elif delegates_measure(goal):
        raise ResearchStop("shortlist_criterion_unclear", "needs_user_takeover")
    else:
        metric = metric_request(goal)
        if state.table_choice and not column_choice:
            if not metric:
                raise ResearchStop("table_selection_required", "needs_user_takeover")
            metric = narrowed(metric, state.table_choice.label)

    if not metric and is_bound_question(goal):
        raise ResearchStop("unsupported_table_request", "needs_user_takeover")

    from .research_annual_change import agrees as change_agrees
    from .research_annual_change import plan_change

    if state.plan and (
        state.plan.metric_goal != (metric.token if metric else "")
        or (
            metric
            and not metric.agrees_with_bounds(state.plan.conditions, state.plan.metric_binding)
        )
        or (not metric and state.plan.metric_binding)
        or state.plan.metric_section != (metric.section if metric else "")
        or state.plan.reduction != (metric.reduction if metric else "")
        or not change_agrees(metric, state.plan.as_dict())
    ):
        raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
    if metric and metric.start_year and not state.plan:
        plan_change(goal, metric, planner, log)
    if metric and metric.reduction and not state.plan:
        from .research_grouping import plan_groups

        plan_groups(goal, metric, planner, log)
    linked = linked_table_request(goal) if not metric else None
    discovery = ("metric", metric.entity) if metric else site_table_request(goal)
    lookup = bound_rows(goal) if not (metric or linked) else None
    joint_lookup = lookup if lookup and lookup.other else None
    across_sections = bool(lookup and lookup.across_sections)
    if column_choice and not joint_lookup:
        raise ResearchStop("table_selection_required", "needs_user_takeover")
    if state.plan and state.plan.lookup_section != (column_choice.label if column_choice else ""):
        raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
    if state.plan and state.plan.across_sections is not across_sections:
        raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
    page._echo_directory_column = (
        joint_lookup.pair
        if joint_lookup
        else discovery[1]
        if discovery and discovery[0] == "column" and not linked
        else ""
    )
    selected_metric: Inquiry | None = None
    if linked or discovery:
        if linked:
            target_page_name, goal = linked
        else:
            assert discovery
            target_page_name = discovery[1]
        # A quoted table heading is read-only data, not a navigation action.
        # _choices and local_sections independently gate every label and URL.
        if linked and _MUTATION.search(target_page_name):
            raise ResearchStop("url_not_allowed", "needs_user_takeover")
        if state.plan is not None and not state.directory and not discovery:
            raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
        if brief or getattr(page, "_echo_cards", False):
            page._echo_cards = (
                "page_cards"
                if (brief and state.plan and state.plan.card_batch and not brief.cards)
                else bool(brief and brief.cards)
            )
            if page._echo_cards and (
                state.directory or state.table_tab or state.table_choice or route is not None
            ):
                raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
        if brief or getattr(page, "_echo_shortlist", False):
            page._echo_shortlist = bool(brief)
            page._echo_ranking_pages = bool(brief and brief.pages > 1)
            page._echo_model_tables = bool(brief and brief.model_tables)
            page._echo_single_listing = bool(
                brief
                and not (
                    brief.site
                    or brief.cards
                    or brief.model_tables
                    or brief.pages > 1
                    or log.table_source
                    or state.directory
                    or state.table_tab
                    or state.table_choice
                    or state.sides
                )
            )
        directory_root = _visit(page, home, origin, log, entry=True, table_entry=bool(discovery))

        headings = (
            (metric.entity, metric.measure)
            if metric
            else site_columns(goal, discovery)
            if discovery
            else ()
        )
        search = MetricSearch.begin(metric, planner, log) if metric and not state.plan else None
        unmatched: set[str] = set()
        observed_path: tuple[DirectoryHop, ...] = ()

        def observe_path(path: tuple[DirectoryHop, ...]) -> None:
            nonlocal observed_path
            observed_path = path

        remaining_tabs = 3

        def try_local_panel(
            parent: str,
            lookup: MetricSearch,
            failed: tuple[list[dict[str, Any]], str],
        ) -> bool:
            # A contrary measure cannot ground a plan. Only when the
            # visible table had no independent match may the model inspect
            # a single preloaded native disclosure on the very same page.
            nonlocal remaining_tabs
            request = lookup.request
            if (
                request.site
                or request.section
                or request.bounds
                or request.reduction
                or request.year
                or state.table_tab
                or state.directory
                or state.table_choice
                or remaining_tabs != 3
                or getattr(page, "_echo_static_html", False)
                or lookup._pair(*failed, log) is not None
                or table_tabs(page, parent, log)
            ):
                return False
            panels = disclosures(page, parent, log)
            if (
                len(panels) != 1
                or _MUTATION.search(panels[0].label)
                or blocked_direction(panels[0].label)
            ):
                return False
            tab = panels[0]
            if visible_headings(page) != failed:
                raise ResearchStop("table_target_changed", "verification_failed")
            chosen = planner.explore_tab(headings, [tab.label], log, captions=True)
            if chosen != tab.label:
                return False
            if visible_headings(page) != failed or disclosures(page, parent, log) != panels:
                raise ResearchStop("table_target_changed", "verification_failed")
            remaining_tabs -= 1
            open_details(page, parent, log, tab, resume=False)
            if not visible_table(parent):
                return False
            state.table_tab = tab
            return True

        def visible_table(parent: str, *, initial: bool = False) -> bool:
            nonlocal selected_metric
            assert discovery
            for delay in (0, 150, 350):
                if delay:
                    page.wait_for_timeout(delay)
                log.gate()
                if hasattr(page, "_echo_table_assets"):
                    page._echo_table_assets.wait(page, log)
                check_tab_page(page, parent)
                if search:
                    if (
                        initial
                        and delay == 350
                        and brief
                        and not brief.cards
                        and not getattr(page, "_echo_table_scrolled", False)
                        and not getattr(page, "_echo_static_html", False)
                        and not (state.table_tab or state.table_choice or state.directory)
                        and getattr(page, "_echo_public_context", False)
                    ):
                        # A deferred transition can hide an offscreen table
                        # after DOMContentLoaded. Only remeasure if the first
                        # pass sent no input. Never grant another wheel budget.
                        reveal_lazy_table(page, parent, log)
                        check_tab_page(page, parent)
                        if hasattr(page, "_echo_table_assets"):
                            page._echo_table_assets.wait(page, log)
                    catalogue = visible_headings(page)
                    if (
                        initial
                        and delay == 350
                        and brief
                        and not catalogue[0]
                        and not (
                            brief.site
                            or brief.cards
                            or brief.model_tables
                            or brief.pages > 1
                            or brief.section
                            or log.table_source
                        )
                        and not (state.table_tab or state.table_choice or state.directory)
                        and getattr(page, "_echo_public_context", False)
                    ):
                        # A normal single-page recommendation doesn't require
                        # the user to name the layout. Never fall through from
                        # an unrelated, partially loaded or hidden table.
                        from .browser_public_cards import discover_cards

                        batch = discover_cards(page)
                        if batch is not None:
                            page._echo_cards = "page_cards"
                            catalogue = batch.inventory()
                            log.add("discover_card_list", rows=len(batch.rows))
                    check_tab_page(page, parent)
                    # A slow page may change, identical observations never need
                    # more model calls or a second chance to guess a match.
                    digest = fingerprint(catalogue)
                    if digest in unmatched:
                        continue
                    if state.table_choice:
                        check_decision(
                            state.table_choice,
                            parent,
                            catalogue,
                            log,
                            proposal=search.request.token,
                        )
                    log.table_sections = []
                    log.possible_sections = []
                    try:
                        if brief:
                            from .research_shortlist import choose_shortlist

                            choice = choose_shortlist(
                                brief,
                                search,
                                catalogue[0],
                                catalogue[1],
                                planner,
                                log,
                                directory_label=observed_path[-1].label if observed_path else "",
                                site_section=site_section,
                                page_cards=getattr(page, "_echo_cards", False) == "page_cards",
                            )
                        else:
                            try:
                                choice = search.match(catalogue[0], catalogue[1], planner, log)
                            except ResearchStop as exc:
                                if (
                                    initial
                                    and exc.code == "metric_target_disagrees"
                                    and try_local_panel(parent, search, catalogue)
                                ):
                                    return True
                                choice = _select_metric_source(
                                    page, parent, search, catalogue, planner, log, state, exc
                                )
                    except ResearchStop as stop:
                        if (
                            not state.table_choice
                            and initial
                            and not state.table_tab
                            and not state.directory
                            and (log.table_sections or log.possible_sections)
                            and not (brief and brief.pages > 1)
                            and visible_headings(page) == catalogue
                        ):
                            check_tab_page(page, parent)
                            offer_tables(
                                search.request,
                                parent,
                                catalogue,
                                log,
                                stop,
                                route=observed_path if brief and brief.site else None,
                            )
                        raise
                    if choice:
                        log.gate()
                        check_tab_page(page, parent)
                        if visible_headings(page) != catalogue:
                            raise ResearchStop("table_target_changed", "verification_failed")
                        state.metric_proof = digest
                        selected_metric = choice
                        return True
                    unmatched.add(digest)
                    continue
                try:
                    options = table_options(
                        page, discovery, required=headings, joint=bool(joint_lookup)
                    )
                except ResearchStop as exc:
                    if (
                        joint_lookup
                        and initial
                        and not (
                            state.table_tab or state.plan or state.table_choice or state.directory
                        )
                    ):
                        offer_lookup(page, parent, headings, log, exc, route=observed_path)
                    raise
                if options:
                    check_tab_page(page, parent)
                    return True
            if joint_lookup and state.plan is None:
                _check_heading_hint(page, parent, log, headings)
            return False

        def table_here(parent: str) -> bool:
            nonlocal remaining_tabs
            if visible_table(parent, initial=True):
                return True
            # An explicit visible section is not permission to search
            # unrelated tabs or expand another part of the page.
            if brief and (brief.pages > 1 or brief.section or getattr(page, "_echo_cards", False)):
                return False
            if getattr(page, "_echo_static_html", False):
                return False
            tried: set[str] = set()
            original: dict[str, TableTab] | None = None
            while remaining_tabs > 1 or (remaining_tabs == 1 and len(tried) == 2):
                tabs = table_tabs(page, parent, log) + disclosures(page, parent, log)
                if len(tabs) > 32 or len({t.label.casefold() for t in tabs}) != len(tabs):
                    break
                bindings = {tab.label: tab for tab in tabs}
                if original is None:
                    original = bindings
                choices = {
                    tab.label: tab
                    for tab in tabs
                    if tab.label.casefold() not in tried
                    and not _MUTATION.search(tab.label)
                    and not blocked_direction(tab.label)
                }
                names = list(choices)
                if not names or len({s.casefold() for s in names}) != len(names):
                    break
                if len(tried) == 2:
                    # One final subject classification is only useful within the same
                    # stable set of offline panels. No new URL or field is proposed.
                    if original != bindings or not headings:
                        break
                    selected = planner.table_subject(" / ".join(headings), names, log)
                    if selected:
                        log.add("panel_reconsider", tabs=len(names))
                else:
                    selected = planner.explore_tab(
                        headings or (target_page_name,),
                        names,
                        log,
                        reconsider=bool(tried),
                        captions=bool(
                            search and all(tab.disclosure == "details" for tab in choices.values())
                        ),
                    )
                if not selected:
                    break
                if selected not in choices:
                    raise ResearchStop("tab_target_changed", "needs_user_takeover")
                tab = choices[selected]
                remaining_tabs -= 1
                tried.add(selected.casefold())
                if tab.disclosure:
                    open_details(page, parent, log, tab, resume=False)
                else:
                    activate_tab(page, parent, selected, log, planner, discovered=tab)
                if visible_table(parent):
                    state.table_tab = tab
                    return True
                # Return to a fresh DOM. Never follow a link from the clicked document.
                check_tab_page(page, parent)
                leave_directory(page, parent, log)
                _visit(page, parent, origin, log, table_entry=True)
                log.add("directory_back", tab=True)
                if visible_table(parent):
                    raise ResearchStop("page_changed", "needs_user_takeover")
            return False

        replay = route if route is not None else state.directory

        def visible_links(parent: str) -> dict[str, str] | DirectoryMenu:
            view = _page_state(page, parent, log)
            if joint_lookup and replay:
                hop = next((step for step in replay if step.parent == parent), None)
                if hop is not None:
                    view = _replayed_menu(page, parent, log, view, hop)
            # A truncated menu might omit a second link with the same label.
            if len(view.links) >= 300:
                raise ResearchStop("directory_too_large", "needs_user_takeover")
            # A detached menu overlays the original page. Never combine
            # background links with its visible, stable navigation region.
            panel = drawer_links(page, parent, log)
            if panel is not None:
                visible = set(view.links)
                view = replace(
                    view,
                    links=tuple(pair for pair in panel if pair in visible),
                    directory_cues=(),
                    directory_indexes=(),
                    joint_cues=(),
                )
            if brief and metric and metric.site:
                from .research_shortlist import preview_destinations

                preview = preview_destinations(
                    metric, visible_headings(page)[0], _choices(view, origin, set(), directory_root)
                )
                if preview:
                    return preview
            # Derive scope only from the complete, user-bound request.
            # No prompt, proposal, page content or checkpoint can expand it.
            approved_root = f"https://{origin}/" if across_sections else directory_root
            links = _directory_choices(
                view,
                origin,
                approved_root,
                target_page_name,
                subject_lookup=bool(metric and metric.site and not linked),
                current=parent if joint_lookup else "",
            )
            if (
                joint_lookup
                # A child actually reached through a permitted link may
                # itself be a directory. Reuse the same wheel and scope
                # checks there, once per load, even in a single section.
                and (parent != directory_root or across_sections)
                and panel is None
                and not view.directory_cues
                and not _column_titles(list(links), headings)
                and reveal_lazy_directory(page, parent, log)
            ):
                # All labels and addresses, including earlier visible ones,
                # must pass the same checks again after the scroll.
                view = _page_state(page, parent, log)
                if len(view.links) >= 300:
                    raise ResearchStop("directory_too_large", "needs_user_takeover")
                links = _directory_choices(
                    view,
                    origin,
                    approved_root,
                    target_page_name,
                    subject_lookup=False,
                    current=parent,
                )
            if view.directory_cues or view.directory_indexes:
                return DirectoryMenu.from_cards(
                    links, view.directory_cues, view.directory_indexes, view.joint_cues
                )
            return links

        def go_to(target: str, landing: bool) -> None:
            _visit(page, target, origin, log, table_entry=landing or bool(discovery))

        def local_sections(parent: str) -> list[str]:
            return [
                s
                for s in sections(page, parent, log)
                if not _MUTATION.search(s) and not blocked_direction(s)
            ]

        def show(parent: str, label: str, resume: bool) -> None:
            if _MUTATION.search(label) or blocked_direction(label):
                raise ResearchStop("url_not_allowed", "needs_user_takeover")
            expand_section(page, parent, label, log, resume=resume)

        local_metric = bool(metric and not metric.site)
        if local_metric:
            if state.directory:
                raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
            if not state.plan and not table_here(directory_root):
                if brief and getattr(page, "_echo_cards", False):
                    raise ResearchStop("card_list_unclear", "needs_user_takeover")
                # A banner alone is not evidence of a blocking modal.
                # Mention it only if there was no usable table on this page.
                if not visible_headings(page)[0]:
                    check_missing_content(page)
                elif brief and brief.section and detached_section(page, brief.section):
                    raise ResearchStop("section_outside_table", "needs_user_takeover")
                raise ResearchStop("metric_target_missing", "needs_user_takeover")
        state.directory = (
            directory_path(
                directory_root,
                target_page_name,
                planner,
                log,
                observe=visible_links,
                visit=go_to,
                menu=local_sections,
                expand=show,
                leave=lambda parent: leave_directory(page, parent, log),
                title=page.title,
                columns=headings,
                hints=search.entities if brief and search and search.request.site else frozenset(),
                objective=brief.purpose if brief and brief.site else "",
                table_here=table_here if discovery else None,
                joint=bool(joint_lookup),
                selected=observe_path
                if joint_lookup or (brief and metric and metric.site)
                else None,
                saved=replay,
            )
            if not local_metric and route != () and (state.directory or state.plan is None)
            else ()
        )
        home = state.directory[-1].target if state.directory else directory_root
        if route is not None and state.plan is None:
            # The user's selection binds this one observed landing. Replay
            # the live path above, but never browse further or try a tab.
            observe_path(route)
            if route:
                go_to(home, True)
            if not column_choice and not visible_table(home):
                raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
        if state.plan is not None and (
            (not metric and state.plan.topics != (target_page_name,))
            or (
                state.table_tab is not None
                and not discovery
                and state.table_tab.disclosure != "first"
            )
            or (not metric and discovery is not None and state.plan.target != discovery)
            or not state.proofs
            or not state.proofs[0]
            or state.proofs[0][0].source != home
        ):
            raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
        if metric and state.plan is None:
            if selected_metric is None:
                raise ResearchStop("metric_target_missing", "needs_user_takeover")
            state.plan = selected_metric
            log.add(
                "plan",
                topics=1,
                per_topic=metric.count,
                kind="number",
                order=selected_metric.order,
                pages=selected_metric.pages,
            )
        at_home = True
    elif state.directory or (state.table_tab and state.table_tab.disclosure != "first"):
        raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
    if (
        state.table_tab
        and state.table_tab.disclosure == "first"
        and (
            not state.plan
            or state.plan.table_mode != "entry"
            or state.plan.pages != 1
            or not state.sections
        )
    ):
        raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
    if state.plan is None:
        page_count(goal)
        matches: tuple[str, ...] = ()
        required = requirements(goal)
        columns: tuple[str, ...] = ()
        tables: list[dict[str, Any]] | None = None
        lookup_catalogue = ""
        requested_table = table_target(goal)
        need_headers = required.get("kind") == "number" or bool(split_table_filter(goal)[1])
        if requested_table and requested_table[0] == "tab":
            if page_count(goal) != 1 or _MUTATION.search(requested_table[1]):
                raise ResearchStop("unsupported_tab_control", "needs_user_takeover")
            home = _visit(page, home, origin, log, entry=True, table_entry=True)
            at_home = True
            activate_tab(page, home, requested_table[1], log, planner)
            if need_headers:
                columns = observe(page, "headers", limit=1, target=requested_table).columns
                check_tab_page(page, home)
        elif requested_table:
            required_headings = site_columns(goal, requested_table)
            if not at_home:
                home = _visit(page, home, origin, log, entry=True, table_entry=True)
            at_home = True
            for wait_ms in (0, 140, 270, 430, 620, 770):
                log.gate()
                if wait_ms:
                    page.wait_for_timeout(wait_ms)
                if hasattr(page, "_echo_table_assets"):
                    page._echo_table_assets.wait(page, log)
                if len(page.context.pages) != 1 or urldefrag(page.url).url != home:
                    raise ResearchStop("unexpected_navigation", "needs_user_takeover")
                if column_choice:
                    selected_table, lookup_catalogue = confirm_lookup(
                        page, home, required_headings, column_choice, log
                    )
                    tables = [selected_table]
                    break
                try:
                    tables = table_options(
                        page, requested_table, required=required_headings, joint=bool(joint_lookup)
                    )
                except ResearchStop as exc:
                    if joint_lookup and not discovery and not state.table_tab:
                        offer_lookup(page, home, required_headings, log, exc, route=None)
                    raise
                if state.table_tab:
                    check_tab_page(page, home)
                if tables:
                    break
            if not tables:
                if joint_lookup and not discovery:
                    _check_heading_hint(page, home, log, required_headings)
                raise ResearchStop("table_target_missing", "needs_user_takeover")
        elif need_headers:
            if not at_home:
                home = _visit(page, home, origin, log, entry=True, table_entry=True)
            at_home = True
            # Only headings enter the plan. Capture an independent fresh
            # observation of the whole visible table when executing it.
            headers = observe(page, "headers", limit=1)
            if (
                not headers.columns
                and page_count(goal) == 1
                and not getattr(page, "_echo_static_html", False)
            ):
                _reveal_first_table(page, home, state, log)
                if state.table_tab:
                    headers = observe(page, "headers", limit=1)
                    check_tab_page(page, home)
            if not headers.columns:
                raise ResearchStop("invalid_table_shape", "needs_user_takeover")
            columns = headers.columns
        elif not required.get("topics"):
            home = _visit(page, home, origin, log, entry=True)
            at_home = True
            initial = _page_state(page, home, log)
            matches = _matching_labels(goal, list(_choices(initial, origin, {home}, home)))
            log.add("match_goal_to_menu", labels=len(matches))
        if tables:
            state.plan = planner.plan(goal, log, tables=tables)
            if column_choice:
                if not lookup_catalogue:
                    raise ResearchStop("checkpoint_source_changed", "needs_user_takeover")
                state.plan = replace(
                    state.plan,
                    lookup_section=column_choice.label,
                    lookup_catalogue=lookup_catalogue,
                )
        elif columns:
            state.plan = planner.plan(goal, log, columns=columns)
        else:
            state.plan = planner.plan(goal, log, matches=matches)
        if linked:
            if state.plan.table_mode != "entry":
                raise ResearchStop("unsupported_table_request", "needs_user_takeover")
            state.plan = replace(state.plan, topics=(target_page_name,))
        elif discovery and state.plan.target != discovery:
            raise ResearchStop("unsupported_table_request", "needs_user_takeover")
    plan = state.plan
    if plan.across_sections is not across_sections or tuple(plan.required_columns) != (
        joint_lookup.pair if joint_lookup else ()
    ):
        raise ResearchStop("table_target_changed", "verification_failed")
    previous_preview = None
    if state.sections:
        # Site search can bind a table on the supplied entry itself. In
        # that case there is no link to replay, and directory_root above
        # is already fresh. Still require the original site scope below.
        root_preview = (
            log.allow_preview_refresh
            and plan.pages == 1
            and state.report_preview
            and not state.directory
            and not state.table_tab
            and not state.table_choice
        )
        fresh_entry = home if metric and at_home and (not metric.site or root_preview) else ""
        if (
            log.allow_preview_refresh
            and plan.pages == 1
            and metric
            and metric.site
            and at_home
            and state.directory
            and state.report_preview
            and not state.table_tab
            and not state.table_choice
        ):
            # directory_path just re-bound every saved link, leaving us on
            # the last parent. Load its exact destination once. The proof
            # and the actual browser URL must both agree in _revalidate.
            fresh_entry = _visit(page, home, origin, log, table_entry=plan.entry_table)
        try:
            _revalidate(page, origin, plan, state, log, fresh_entry=fresh_entry)
        except _ChangedRows:
            previous_preview = _reopen_selection(
                state, plan, fresh_entry, log, site=bool(metric and metric.site)
            )
            if previous_preview is None:
                log.add("recheck_rows_changed")
                raise
        else:
            log.add("checkpoint_rechecked", pages=sum(len(group) for group in state.proofs))
    if not at_home and len(state.sections) < len(plan.topics):
        home = _visit(page, home, origin, log, entry=True, table_entry=plan.entry_table)
        if plan.table_mode == "tab":
            activate_tab(page, home, plan.topics[0], log, None)
    if (
        not state.sections
        and plan.table_mode == "entry"
        and plan.pages == 1
        and not (plan.rank_column or plan.conditions or state.table_tab)
    ):
        _reveal_first_table(page, home, state, log)
    history = [home]
    menu: dict[str, str] = {}
    for topic in plan.topics[len(state.sections) :]:
        visited = {*history}
        stale = 0
        hops = 0
        while True:
            log.gate()
            if state.steps >= 32:
                raise ResearchStop("navigation_budget_exhausted")
            state.steps += 1
            current = history[-1]
            directory = (
                _directory_link_view(page, home, topic, plan, log) if current == home else None
            )
            view = directory or _page_state(page, current, log, plan)
            entry_only = plan.entry_table
            links = {} if entry_only else _choices(view, origin, visited, home)
            if current == home and plan.pages > 1:
                menu = links
            arrival = state.arrivals.get(current, "")
            candidates = collections_for(view, current, topic, plan, arrived_via=arrival)
            landed = entry_only or topic.casefold() == arrival.casefold()
            target_page = landed or topic.casefold() in view.title.casefold()
            if not candidates and (target_page or not links):
                view, candidates = _ready_collection(
                    page, current, topic, plan, arrival, log, stop_on_menu=not target_page
                )
                links = {} if entry_only else _choices(view, origin, visited, home)
            if landed and not candidates:
                if plan.table_mode:
                    if (
                        plan.entry_table
                        and not plan.rank_column
                        # A one-row link bar with synthetic column names is
                        # ambiguous. Only report counts for an identified table.
                        and view.has_header
                        and 0 < len(view.cells) < plan.per_topic
                    ):
                        log.add("short_table", rows=len(view.cells), records=plan.per_topic)
                        raise ResearchStop("insufficient_table_rows", "needs_user_takeover")
                    raise ResearchStop("invalid_table_shape", "needs_user_takeover")
                raise ResearchStop("target_has_no_supported_collection", "needs_user_takeover")
            # Present only bounded public labels and samples. URLs, cookies,
            # hidden markup and values in form fields are not model inputs.
            direct = [key for key in links if key.casefold() == topic.casefold()]
            if len(direct) > 1:
                raise ResearchStop("ambiguous_target", "needs_user_takeover")
            if direct and not landed and topic.casefold() not in view.title.casefold():
                # A link or teaser in a directory is not a landing page.
                candidates = []
            # Listing titles often dominate the page. For the parent-category
            # decision do not confuse product links with navigation.
            records = {label for group in view.groups for label, text in group if label != text}
            labels = direct or [k for k in links if k not in records] or list(links)
            visible: dict[str, Any] = {
                "title": view.title,
                "headings": list(view.headings[:6]),
                "links": labels[:85],
                "can_go_back": len(history) > 1,
                "collections": _samples(candidates, plan),
            }
            if not candidates and not labels and len(history) == 1:
                raise ResearchStop("no_visible_collections_or_links", "needs_user_takeover")
            log.add("observe", links=len(visible["links"]), collections=len(candidates))
            choice: str | int
            if not candidates and not labels and len(history) > 1:
                # Explore another branch instead of asking the model for a link
                # that cannot exist in the current observation.
                action, choice = "back", ""
            elif direct and not candidates:
                # The model's plan already names this unique, observed link.
                # Bind it directly. No redundant model call or guessed URL.
                action, choice = "follow", direct[0]
                log.add("bind_planned_topic")
            else:
                action, choice = planner.choose(plan, topic, visible, log)
            log.gate()
            if action == "collect":
                if any(current == p.source for group in state.proofs for p in group):
                    raise ResearchStop("overlapping_topic_sources", "needs_user_takeover")
                index = int(choice) - 1
                if index < 0 or index >= len(candidates):
                    raise ResearchStop("invalid_collection")
                selected = candidates[index]
                if _verify_section(page, current, topic, plan, selected, log, arrival, view):
                    if (
                        plan.metric_goal
                        and fingerprint(visible_headings(page)) != state.metric_proof
                    ):
                        raise ResearchStop("table_target_changed", "verification_failed")
                    _verify_metric_source(page, current, plan, selected, state, log, resume=False)
                    selected, proofs, omitted, plan = _collect_pages(
                        page,
                        topic,
                        arrival,
                        plan,
                        selected,
                        view,
                        planner,
                        log,
                        metric_proof=state.metric_proof,
                        recount=previous_preview is not None,
                    )
                    if omitted or plan.shortlist:
                        state.plan = plan = replace(plan, rank_omitted=omitted)
                    evidence = _digest(selected)
                    if getattr(page, "_echo_catalog", None) is not None:
                        state.catalog_path = tuple(history)
                    state.sections.append(selected)
                    state.proofs.append(proofs)
                    log.add(
                        "collect",
                        topic_index=len(state.sections),
                        records=len(selected),
                        pages=len(proofs),
                        evidence=evidence[:12],
                    )
                    if plan.pages > 1 and len(state.sections) < len(plan.topics):
                        history = [home]
                        sibling = _shared_menu_link(
                            page, home, menu, state, plan.topics[len(state.sections)], log
                        )
                        if sibling is None:
                            _visit(page, home, origin, log)
                        else:
                            if state.steps >= 32:
                                raise ResearchStop("navigation_budget_exhausted")
                            state.steps += 1
                            label, target = sibling
                            log.add("follow_shared_link", link_id=fingerprint(label)[:12])
                            _visit(page, target, origin, log)
                            state.arrivals[target] = label
                            history.append(target)
                    break
            elif action == "back" and len(history) > 1:
                history.pop()
                log.add("back")
                _visit(page, history[-1], origin, log)
                continue
            elif action == "follow" and isinstance(choice, str) and choice in visible["links"]:
                # The chosen label must still identify the same, unique link.
                latest = _choices(_page_state(page, current, log), origin, visited, home)
                if latest.get(choice) == links[choice]:
                    hops += 1
                    if hops > 4:
                        raise ResearchStop("off_topic_limit", "needs_user_takeover")
                    target = links[choice]
                    log.add("follow", link_id=fingerprint(choice)[:12])
                    _visit(page, target, origin, log)
                    state.arrivals[target] = choice
                    history.append(target)
                    visited.add(target)
                    continue
            else:
                raise ResearchStop("invalid_navigation_action")
            stale += 1
            log.add("stale_observation")
            if stale >= 3:
                raise ResearchStop("page_changed", "needs_user_takeover")
    results = state.rows()
    validate_findings(plan, results)
    if previous_preview is not None:
        state.preview_revision = PreviewRevision.between(previous_preview, plan, results)
        log.add("report_selection_updated", changed=state.preview_revision.changed)
    log.gate()
    return results
