"""Inspect only labelled disclosures of preloaded groups of links."""

from __future__ import annotations

import re
from typing import Any
from urllib.parse import urldefrag

from .browser_research_tabs import VISIBLE_TEXT
from .research_contract import ResearchStop, RunLog

# A control may reveal a list. It cannot be a link, submit a form, accept an
# arbitrary selector or request more content. No labels in a hidden group are
# read until the actual page has made the group visible.
_SECTIONS = (
    "([action, wanted, expected]) => {"
    + VISIBLE_TEXT
    + r"""
  // A portalled navigation panel must be explicitly controlled by a single
  // menu button. Do not inspect hidden link text or rely on a CSS selector
  // supplied by a site. Other dialogs, forms and action panels stay closed.
  const menuName=/^(?:(?:open\s+)?(?:(?:main|site|navigation)\s+)?menu(?:\s+menu)?|(?:打开|展开)?(?:主菜单|导航菜单|网站导航|菜单))$/i;
  const menuSlot=(btn,panel)=>{
    const triggers=[...document.querySelectorAll('[aria-controls]')].filter(n=>
      n.getAttribute("aria-controls").split(/\s+/).includes(panel.id));
    // A responsive copy must be both hidden and non-interactive. Opacity
    // alone does not prevent a transparent element from receiving clicks.
    const inactive=t=>{
      if(!t.getClientRects().length || t.closest("[inert]"))return true;
      return [t,...t.querySelectorAll("*")].every(el=>
        getComputedStyle(el).visibility==="hidden" || !el.getClientRects().length);
    };
    if(!triggers.includes(btn) || triggers.length>2 || triggers.some(t=>t!==btn && (
       !t.matches('button[aria-expanded="false"],button[aria-expanded="true"]') ||
       t.getAttribute("aria-controls")!==panel.id || !inactive(t) || t.form)))return '';
    return [panel.id,triggers.indexOf(btn),triggers.length].join("|");
  };
  const portalNav=(btn,panel)=>{
    if(!/^[a-zA-Z][a-zA-Z0-9_:-]{0,79}$/.test(panel.id) || panel.contains(btn) ||
       !btn.matches('button') || btn.form || btn.matches('[type]:not([type=button]),[formaction],[popovertarget],[commandfor],[aria-labelledby],[aria-owns],[aria-pressed],[role]:not([role=button])') ||
       btn.closest('dialog,[role=dialog],[role=alertdialog]') ||
       [btn,...btn.querySelectorAll("*")].some(el=>[...el.attributes].some(a=>a.name.startsWith("on"))) ||
       !menuName.test(text(btn)) || (btn.hasAttribute("aria-label") && !menuName.test(norm(btn.getAttribute("aria-label")))) ||
       !menuSlot(btn,panel) ||
       panel.closest('form,[contenteditable]') ||
       !panel.matches('nav,[role=navigation],[role=dialog]') ||
       panel.querySelector('form,input,textarea,select,iframe,embed,object,[contenteditable],dialog,[role=dialog],[role=alertdialog],[role=switch],[role=checkbox],[role=radio]'))return null;
    const navs=panel.matches("nav,[role=navigation]")?[panel]:[...panel.querySelectorAll("nav,[role=navigation]")];
    if(navs.length!==1)return null;
    const nav=navs[0], controls=panel.querySelectorAll('button,[role=button]');
    if(controls.length>1 || (controls.length && (nav.contains(controls[0]) ||
       controls[0].form || controls[0].matches('[formaction],[aria-pressed],[aria-controls],[onclick]'))))return null;
    const links=nav.querySelectorAll('a[href]');
    return links.length>=2 && links.length<=240 ? nav : null;
  };
  const menuHit=node=>{
    const r=node.getBoundingClientRect();
    return node.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
  };
  const candidates=[];
  const counts=new Map();
  const placeholder='nav li > a[href="#"][aria-haspopup="menu"][aria-controls]';
  for(const node of document.querySelectorAll(
      'details > summary, button[aria-expanded], li > a:not([href]), li > [role=button], nav button:not([aria-expanded]),'+placeholder)){
    const flyout=node.matches(placeholder);
    if(!visible(node) || node.closest('form,[contenteditable],[aria-disabled=true]') ||
       node.matches('[disabled],:disabled,[form],[download],[tabindex="-1"]'))continue;
    if(!flyout && (node.closest('a[href]') || node.matches('[href]') ||
       node.querySelector('a,button,input,textarea,select,[contenteditable],[role=button]')))continue;
    let panel, open, label=text(node), kind;
    if(flyout){
      // This placeholder is never activated. The only permitted input is
      // a pointer move to its visible text, in an already offline context.
      // A nested disclosure icon must name the very same adjacent panel.
      const id=node.getAttribute("aria-controls");
      panel=node.nextElementSibling;
      if(!id || /\s/.test(id) || !panel || panel.id!==id ||
         !panel.matches("div,ul,ol") ||
         [...document.querySelectorAll('[id]')].filter(t=>t.id===id).length!==1 ||
         !label || label.length>64 || node.matches("[target],[ping],[title],[role],[aria-label],[aria-labelledby]") ||
         node.querySelector('a,button,form,input,textarea,select,iframe,[contenteditable],[aria-disabled=true]') ||
         panel.querySelector("button,[role=button]") ||
         [node,...node.querySelectorAll('*')].some(el=>[...el.attributes].some(t=>/^on/i.test(t.name))))continue;
      const icons=[...node.querySelectorAll('[role=button]')];
      const icon=icons[0];
      if(icons.length>1 || (icon && (
         icon.parentElement!==node || icon.tagName!=="SPAN" ||
         !visible(icon) || text(icon) || icon.getAttribute("aria-controls")!==id ||
         icon.getAttribute("aria-haspopup")!=="menu" ||
         !icon.matches('[aria-expanded="false"],[aria-expanded="true"]'))))continue;
      kind="hover";open=visible(panel);
    }else if(node.tagName==='SUMMARY'){
      panel=node.parentElement;
      if(panel.querySelector('summary')!==node)continue;
      kind='details';open=panel.open;
    }else if(node.hasAttribute('aria-expanded')){
      const id=node.getAttribute('aria-controls')||'';
      const flag=node.getAttribute('aria-expanded');
      if(!id || /\s/.test(id) || !['true','false'].includes(flag))continue;
      panel=document.getElementById(id);
      if(!panel || [...document.querySelectorAll('[id]')].filter(t=>t.id===id).length!==1)continue;
      open=flag==='true';
      if(panel!==node.nextElementSibling){
        if(!portalNav(node,panel) || (!open && (!menuHit(node) ||
           [...document.querySelectorAll('dialog[open],[aria-modal=true],[role=alertdialog]')].some(visible))))continue;
        kind='drawer';
      }else kind='aria';
    }else if(node.tagName==="BUTTON" && node.closest("nav")){
      // An unlinked navigation flyout can be inspected with a hover.
      // Never click a button whose disclosure role is inferred from styling.
      const match=/^(.{2,64}?)\s*[▼▾]$/.exec(label);
      panel=node.nextElementSibling;
      if(!match || !panel || !panel.matches("div,ul,ol") || node.form ||
          node.matches("[onclick],[onmouseover],[onmouseenter],[formaction],[aria-labelledby]") ||
          panel.querySelector("button,[role=button]"))continue;
      label=match[1];kind="hover";open=visible(panel);
      if(node.hasAttribute("aria-label")){
        const key=s=>norm(s).toLowerCase().replace(/\band\b/g,"&");
        const name=key(node.getAttribute("aria-label"));
        if(name!==key(label) && name!==key(label)+" menu")continue;
      }
    }else{
      const mark=label.match(/^([►▶▸▼▾])\s+(.+)$/);
      panel=node.nextElementSibling;
      if(!mark || node.tabIndex<0 || !panel || !['UL','OL'].includes(panel.tagName))continue;
      label=mark[2];kind='list';open='▼▾'.includes(mark[1]);
    }
    const list=panel.querySelector('a[href]');
    if(!label || label.length>90 || !list ||
       panel.querySelector('form,input,textarea,select,iframe,[contenteditable]'))continue;
    if(kind!=='details' && visible(panel)!==open)continue;
    if(!open && visible(list))continue;
    counts.set(label,(counts.get(label)||0)+1);
    candidates.push({node,panel,kind,label,open});
    if(candidates.length>32)return null;
  }
  const unique=candidates.filter(r=>counts.get(r.label)===1);
  const rows=unique.filter(r=>!r.open);
  const names=rows.map(r=>r.label);
  if(action==='list')return names;
  if(action==='drawer'){
    const r=unique.find(r=>r.kind==="drawer" && r.label===wanted && r.open && menuSlot(r.node,r.panel)===expected);
    if(!r)return null;
    const nav=portalNav(r.node,r.panel);
    if(!nav || !visible(nav))return null;
    const entries=[];
    for(const a of nav.querySelectorAll("a[href]")){
      if(!visible(a) || !text(a) || a.closest('[aria-disabled=true],form,[contenteditable]') ||
         a.matches('[ping],[download],[onclick],[role]:not([role=link])') ||
         a.querySelector('button,input,[role=button]') || a.href.length>800 || text(a).length>90)continue;
      if(entries.length>=96)return null;
      entries.push([text(a),a.href]);
    }
    return entries;
  }
  if(action==='shown'){
    const r=unique.find(r=>r.label===wanted && r.open && r.kind==="hover");
    return r?[...r.panel.querySelectorAll("a[href]")].filter(a=>visible(a) && text(a) &&
          !a.matches("[ping],[download],[onclick]") && a.href.length<=800)
          .slice(0,97).map(a=>[a.href,text(a).slice(0,200)]):[];
  }
  if(action==='opened')return unique.some(r=>r.label===wanted && r.open &&
      [...r.panel.querySelectorAll('a[href]')].some(visible));
  const chosen=rows.find(r=>r.label===wanted);
  if(!chosen || names.length!==expected.length ||
     names.some((s,i)=>s!==expected[i]))return false;
  if(chosen.kind==="hover"){
    const b=chosen.node.getBoundingClientRect();
    const x=b.left+b.width/2,y=b.top+b.height/2;
    const hit=document.elementFromPoint(x,y);
    if(!chosen.node.contains(hit) || (chosen.node.matches(placeholder) && hit.closest('[role=button]')))return false;
    return {x,y};
  }
  if(chosen.kind==='drawer'){
    const id=menuSlot(chosen.node,chosen.panel);
    if(!menuHit(chosen.node))return false;
    chosen.node.click();
    return {drawer:id};
  }
  chosen.node.click();
  return true;
}"""
)


class OfflineHover:
    """Account for speculative GETs aborted during an offline pointer move.

    No request is allowed. A prefetch of a now visible menu link is not
    evidence that its content was needed to display that link. Any other
    attempted load, including ordinary fetch(), still invalidates the view.
    """

    def __init__(self) -> None:
        self.attempts = 0
        self.blocked: set[str] = set()
        self.shown: set[str] | None = None

    def speculative(self, request: Any, page: Any) -> bool:
        if (
            self.attempts >= 48
            or request.method != "GET"
            or request.resource_type != "fetch"
            or request.frame != page.main_frame
            or request.is_navigation_request()
        ):
            return False
        self.attempts += 1
        headers = request.headers
        path, _, query = request.url.partition("?")
        if (
            headers.get("next-router-prefetch") != "1"
            or headers.get("rsc") != "1"
            or "next-router-segment-prefetch" not in headers
            or not re.fullmatch(r"_rsc=[A-Za-z0-9_-]{1,40}", query)
            or (self.shown is not None and path not in self.shown)
        ):
            return False
        self.blocked.add(path)
        return True

    def matches(self, urls: list[str]) -> bool:
        self.shown = set(urls)
        return len(urls) <= 96 and self.blocked <= self.shown


def _check(page: Any, parent: str, log: RunLog) -> None:
    log.gate()
    if (
        page.is_closed()
        or len(page.context.pages) != 1
        or urldefrag(page.url).url != parent
        or getattr(page, "_echo_tab_network", False)
    ):
        raise ResearchStop("page_changed", "needs_user_takeover")


def _drawer_snapshot(
    page: Any, parent: str, log: RunLog, label: str, panel: str
) -> tuple[tuple[str, str], ...]:
    """Return complete visible link bindings for the controlled navigation region."""
    _check(page, parent, log)
    raw = page.evaluate(_SECTIONS, ["drawer", label, panel])
    _check(page, parent, log)
    if (
        not isinstance(raw, list)
        or not 1 <= len(raw) <= 96
        or any(
            not isinstance(pair, list)
            or len(pair) != 2
            or not all(isinstance(v, str) and v for v in pair)
            for pair in raw
        )
    ):
        return ()
    return tuple((name, url) for name, url in raw)


def drawer_links(page: Any, parent: str, log: RunLog) -> tuple[tuple[str, str], ...] | None:
    saved = getattr(page, "_echo_directory_drawer", None)
    if saved is None:
        return None
    label, panel, expected = saved
    current = _drawer_snapshot(page, parent, log, label, panel)
    if not current or current != expected:
        raise ResearchStop("page_changed", "needs_user_takeover")
    return current


def sections(page: Any, parent: str, log: RunLog) -> list[str]:
    if drawer_links(page, parent, log) is not None:
        return []
    _check(page, parent, log)
    labels = page.evaluate(_SECTIONS, ["list", "", None])
    _check(page, parent, log)
    return labels or []


def _settled_hover(
    page: Any, parent: str, label: str, hover: OfflineHover, log: RunLog, reason: str
) -> None:
    """Account for delayed requests before changing the hovered menu.

    This remains entirely offline. Freeze the first set of visible links
    and labels, then require the same set over a quiet interval. In
    particular, an old prefetch cannot be attributed to a different menu.
    """
    query = ["shown", label, None]
    first = page.evaluate(_SECTIONS, query)
    _check(page, parent, log)
    if not first or not hover.matches([url for url, _ in first]):
        raise ResearchStop(reason, "needs_user_takeover")
    for delay in (120, 180, 260, 360):
        count = hover.attempts
        page.wait_for_timeout(delay)
        _check(page, parent, log)
        current = page.evaluate(_SECTIONS, query)
        _check(page, parent, log)
        if first != current:
            raise ResearchStop(reason, "needs_user_takeover")
        if hover.attempts == count:
            log.add("inspect_offline_menu", links=len(first), blocked=count)
            return
    raise ResearchStop(reason, "needs_user_takeover")


def expand_section(page: Any, parent: str, label: str, log: RunLog, *, resume: bool) -> None:
    reason = "checkpoint_source_changed" if resume else "page_changed"
    labels = sections(page, parent, log)
    if label not in labels or sum(s.casefold() == label.casefold() for s in labels) != 1:
        raise ResearchStop(reason, "needs_user_takeover")
    if not getattr(page, "_echo_tab_local", False):
        page._echo_tab_local = True
        page.context.set_offline(True)
    _check(page, parent, log)
    page._echo_offline_hover = None
    action = page.evaluate(_SECTIONS, ["open", label, labels])
    if isinstance(action, dict) and set(action) == {"drawer"}:
        panel = action["drawer"]
        if not isinstance(panel, str) or not re.fullmatch(
            r"[A-Za-z][A-Za-z0-9_:-]{0,79}\|[01]\|[12]", panel
        ):
            raise ResearchStop(reason, "needs_user_takeover")
        for delay in (90, 160, 300, 480):
            page.wait_for_timeout(delay)
            links = _drawer_snapshot(page, parent, log, label, panel)
            if links:
                page.wait_for_timeout(180)
                if _drawer_snapshot(page, parent, log, label, panel) != links:
                    raise ResearchStop(reason, "needs_user_takeover")
                page._echo_directory_drawer = (label, panel, links)
                log.add("inspect_navigation_panel", links=len(links))
                log.add("expand_directory", resumed=resume)
                return
        raise ResearchStop(reason, "needs_user_takeover")
    if isinstance(action, dict) and set(action) == {"x", "y"}:
        _check(page, parent, log)
        page._echo_offline_hover = OfflineHover()
        page.mouse.move(action["x"], action["y"])
    elif action is not True:
        raise ResearchStop(reason, "needs_user_takeover")
    for delay in (70, 120, 250, 400, 600):
        page.wait_for_timeout(delay)
        _check(page, parent, log)
        if page.evaluate(_SECTIONS, ["opened", label, None]) is True:
            if hover := getattr(page, "_echo_offline_hover", None):
                _settled_hover(page, parent, label, hover, log, reason)
            _check(page, parent, log)
            log.add("expand_directory", resumed=resume)
            return
    raise ResearchStop(reason, "needs_user_takeover")


def leave_directory(page: Any, parent: str, log: RunLog) -> None:
    """Discard scripts while still offline before navigating to the verified href."""
    if not getattr(page, "_echo_tab_local", False):
        return
    _check(page, parent, log)
    drawer_links(page, parent, log)
    page.goto("about:blank", timeout=3000)
    if (
        page.url != "about:blank"
        or len(page.context.pages) != 1
        or getattr(page, "_echo_tab_network", False)
    ):
        raise ResearchStop("unexpected_navigation", "needs_user_takeover")
    log.gate()
    if getattr(page, "_echo_public_context", False):
        page.context.set_offline(False)
    page._echo_tab_local = False
    page._echo_directory_drawer = None
    page._echo_offline_hover = None
    page._echo_discovered_tab = None
    page._echo_panel_id = None
