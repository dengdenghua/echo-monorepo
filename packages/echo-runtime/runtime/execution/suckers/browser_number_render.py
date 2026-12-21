"""Finish a server-streamed document without giving it a network connection.

A document shell may contain the final table and heading, but no painted main
until its inline loader moves those fragments into place. No link discovery
or prose reading is allowed in this fallback. Never collect from hidden cells.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any
from urllib.parse import urlsplit

from .browser_research_tabs import check_tab_page
from .research_contract import RESEARCH_HEIGHT, RESEARCH_WIDTH, ResearchStop, RunLog

# No script src, connections, navigation controls, cookies or browser storage.
# A second script-disabled document must reproduce the rendered observations.
_POLICY = (
    "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline'; "
    "style-src 'unsafe-inline' https:; base-uri 'none'; form-action 'none'; "
    "worker-src 'none'; frame-src 'none'; object-src 'none'; connect-src 'none'"
)

_STREAM = r"""()=>{
 const shown=n=>n.getClientRects().length&&n.checkVisibility({opacityProperty:true,visibilityProperty:true});
 const doc=document.body;
 if(!doc||doc.innerText.trim().length>256||document.querySelectorAll("main,[role=main]").length!==1||
    [...document.querySelectorAll("main,[role=main],h1,table,form,button,dialog,input,textarea,select,[aria-modal=true]")].some(shown)||
    document.querySelector("base,iframe,object,embed,meta[http-equiv=refresh i],input[type=password],input[autocomplete=one-time-code]"))return false;
 // Match streaming placeholders, not hidden tabs, dialogs or disclosures.
 const stages=[...doc.querySelectorAll('[hidden][id^="S:"]')];
 const slots=[...doc.querySelectorAll('template[id^="B:"],template[id^="P:"]')];
 if(!slots.length||slots.length>64||slots.length!==stages.length||
    !stages.every(s=>/^S:[a-z0-9_-]{1,32}$/i.test(s.id)&&
       document.querySelectorAll('#'+CSS.escape(s.id)).length===1&&
       slots.filter(n=>n.id.slice(2)===s.id.slice(2)).length===1))return false;
 return stages.some(s=>s.querySelector("table thead tr th"))&&
    stages.some(s=>s.querySelector("h1"))&&!!doc.querySelector("script:not([src])");
}"""

# Verify that each accepted default came from the same unmodified row.
# Only a boolean is returned. Source fragments cannot generate candidates.
_ORIGINAL = r"""([title,rows,proof])=>{
 const text=n=>n.textContent.replace(/[\u200b\u00a0\s]+/g," ").trim();
 // A table can arrive several fragments after its article title. Reconnect
 // the unique server-provided slots on a detached copy with no scripts.
 // A renderer cannot move a row here from another article or sidebar.
 const root=document.body.cloneNode(true);
 const stages=[...root.querySelectorAll('[hidden][id^="S:"]')];
 const slots=new Map([...root.querySelectorAll('template[id^="B:"],template[id^="P:"]')].map(n=>[n.id.slice(2),n]));
 const headings=[...root.querySelectorAll('[hidden][id^="S:"] h1')];
 const originals=new Set(root.querySelectorAll('[hidden][id^="S:"] table'));
 for(const stage of stages){
   const slot=slots.get(stage.id.slice(2));
   if(!slot||stage.contains(slot)||!root.contains(slot)||!root.contains(stage))return false;
   const fragment=document.createDocumentFragment();
   while(stage.firstChild)fragment.append(stage.firstChild);
   slot.replaceWith(fragment);
   stage.remove();
 }
 const titles=headings.filter(h=>root.contains(h)&&h.closest('main,[role=main]')&&
    !h.closest('nav,aside,footer,[role=banner],[aria-hidden=true],[hidden],[inert]'));
 if(titles.length!==1||!rows.length||rows.length!==proof.length)return false;
 const h=titles[0],a=h.firstElementChild;
 let original=text(h).replace(/(?:\s*[¶§\uf0c1]|\s+#)\s*$/,'').trim();
 if(h.id&&a?.matches("a")&&a.getAttribute("href")==="#"+h.id&&text(a)==="#"&&original.startsWith("# "))
    original=original.slice(2);
 // Adjacent Latin and Chinese spans may acquire a space in innerText.
 const join=s=>s.replace(/([a-zA-Z0-9]) (?=[\u3400-\u9fff])|([\u3400-\u9fff]) (?=[a-zA-Z0-9])/g,'$1$2');
 if(join(original)!==join(title))return false;
 const main=h.closest('main,[role=main]'),article=h.closest('article');
 const seen=new Map(rows.map(([k])=>[k.toLowerCase(),[]]));
 if(seen.size!==rows.length)return false;
 let count=0;
 for(const table of root.querySelectorAll('table')){
   if(!table.tHead||table.tHead.rows.length!==1)continue;
   const labels=[...table.tHead.rows[0].cells].map(text);
   const key=labels.findIndex(s=>/^(?:config option|option|property|parameter|name|setting|参数|选项|属性|名称)$/i.test(s));
   const value=labels.findIndex(s=>/^(?:default(?: value)?|默认值|缺省值)$/i.test(s));
   const desc=labels.findIndex(s=>/^(?:description|meaning|说明|描述)$/i.test(s));
   if(key<0||value<0||desc<0)continue;
   for(const body of table.tBodies)for(const tr of body.rows){
     if(++count>2400||tr.cells.length!==labels.length)return false;
     const hits=seen.get(text(tr.cells[key]).toLowerCase());
     if(!hits)continue;
     // Do not accept a newly revealed condition, changed type, name,
     // scope, header or value. The streaming container alone may unhide.
     const hidden='[hidden],[aria-hidden="true"],[inert],del,s,ins,template,nav,header,aside,footer,[role=navigation]';
     if(!originals.has(table)||!main.contains(table)||article&&!article.contains(table)||
        !(h.compareDocumentPosition(table)&Node.DOCUMENT_POSITION_FOLLOWING)||
        tr.closest(hidden)||tr.querySelector(hidden)||table.tHead.querySelector(hidden)||
        table.tHead.closest(hidden)||table.querySelector('[rowspan]:not([rowspan="1"]),[colspan]:not([colspan="1"])'))return false;
     hits.push([labels,[...tr.cells].map(text)]);
   }
 }
 return rows.every(([key],i)=>JSON.stringify(seen.get(key.toLowerCase()))===JSON.stringify([proof[i]]));
}"""


def watch_stream(page: Any) -> None:
    """Keep response handles only for this page. Read bytes only for a shell."""
    if not getattr(page, "_echo_static_html", False) or not getattr(
        page, "_echo_public_context", False
    ):
        return
    seen: list[Any] = []

    def observed(response: Any) -> None:
        if len(seen) <= 96 and response.request.resource_type in ("document", "stylesheet"):
            seen.append(response)

    page.on("response", observed)
    page._echo_guide_parts = seen


def _assets(page: Any, addr: str, log: RunLog) -> dict[str, tuple[str, bytes]]:
    parts = getattr(page, "_echo_guide_parts", ())
    saved: dict[str, tuple[str, bytes]] = {}
    if not 1 <= len(parts) <= 96 or not page.evaluate(_STREAM):
        return saved
    total = 0
    for response in parts:
        log.gate()
        typ = response.request.resource_type
        headers = response.headers
        mime = headers.get("content-type", "")
        if (
            response.status != 200
            or response.request.method != "GET"
            or response.request.frame != page.main_frame
            or response.url in saved
            or urlsplit(response.url)[:2] != urlsplit(addr)[:2]
            or "content-security-policy" in headers
            or "refresh" in headers
            or (typ == "document") != (response.url == addr)
            or mime.partition(";")[0].strip().lower()
            != ("text/html" if typ == "document" else "text/css")
        ):
            return {}
        data = response.body()
        total += len(data)
        if len(data) > 6_000_000 or total > 9_000_000:
            return {}
        saved[response.url] = (mime, data)
    return saved if addr in saved else {}


@contextmanager
def _view(
    browser: Any, addr: str, saved: dict[str, tuple[str, bytes]], log: RunLog, *, snapshot: str = ""
) -> Iterator[Any]:
    with browser.new_context(
        offline=True,
        java_script_enabled=not snapshot,
        service_workers="block",
        accept_downloads=False,
        permissions=[],
        viewport={"width": RESEARCH_WIDTH, "height": RESEARCH_HEIGHT},
    ) as ctx:
        current = ctx.new_page()
        current.set_default_timeout(3000)
        requests: set[str] = set()
        rejected = []

        def serve(route: Any) -> None:
            req = route.request
            if (
                req.url not in saved
                or req.url in requests
                or req.method != "GET"
                or req.frame != current.main_frame
                or req.resource_type != ("document" if req.url == addr else "stylesheet")
            ):
                rejected.append(True)
                route.abort()
                return
            requests.add(req.url)
            typ, data = saved[req.url]
            if snapshot and req.url == addr:
                typ, data = "text/html; charset=utf-8", snapshot.encode("utf8")
            route.fulfill(body=data, content_type=typ, headers={"content-security-policy": _POLICY})

        def deny(dialog: Any) -> None:
            rejected.append(True)
            dialog.dismiss()

        ctx.route("**/*", serve)
        ctx.route_web_socket("**/*", lambda ws: ws.close())
        current.on("dialog", deny)
        current.on("download", lambda _: rejected.append(True))
        current.goto(addr, wait_until="load")
        current.wait_for_timeout(280)

        def recheck() -> None:
            log.gate()
            check_tab_page(current, addr)
            if (
                rejected
                or requests != set(saved)
                or current.url != addr
                or len(current.frames) != 1
            ):
                raise ResearchStop("unexpected_navigation", "needs_user_takeover")
            if current.locator(
                'input[type=password]:visible,input[autocomplete="one-time-code"]:visible'
            ).count():
                raise ResearchStop("manual_input_required", "needs_user_takeover")
            if current.locator(
                'dialog[open]:visible,[role="dialog"]:visible,[aria-modal=true]:visible'
            ).count():
                raise ResearchStop("manual_input_required", "needs_user_takeover")

        recheck()
        yield current
        recheck()


def streamed_table(page: Any, addr: str, log: RunLog, script: str) -> Any:
    """Replay exactly the already-read HTML and CSS on a disconnected origin."""
    try:
        saved = _assets(page, addr, log)
        if not saved:
            return None
        check_tab_page(page, addr)
        log.add("start_table_render", styles=len(saved) - 1)
        browser = page.context.browser
        with _view(browser, addr, saved, log) as live:
            visible = live.evaluate(script, "only")
            if not visible or not visible[3]:
                return None
            live.wait_for_timeout(150)
            if visible != live.evaluate(script, "only"):
                raise ResearchStop("page_changed", "needs_user_takeover")
            dom = live.content()
        if (
            not dom
            or len(dom) > 6_000_000
            or not page.evaluate(_ORIGINAL, [visible[0], visible[3], visible[5]])
        ):
            return None
        with _view(browser, addr, saved, log, snapshot=dom) as passive:
            if visible != passive.evaluate(script, "only"):
                raise ResearchStop("page_changed", "needs_user_takeover")
        check_tab_page(page, addr)
        log.add("render_table_offline", styles=len(saved) - 1)
        return visible
    except ResearchStop:
        raise
    except Exception:
        return None
