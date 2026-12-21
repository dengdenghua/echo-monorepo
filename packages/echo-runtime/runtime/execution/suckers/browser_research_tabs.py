"""Name-bound switching of a preloaded tab in an isolated, offline public page."""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Literal
from urllib.parse import urldefrag

from .research_contract import ResearchStop, RunLog

if TYPE_CHECKING:
    from .browser_research_model import ResearchPlanner

VISIBLE_TEXT = r"""
  const norm = s => String(s || '').replace(/\s+/g,' ').trim();
  const visible = (n) => {
    if(!n.getClientRects().length || n.closest('[hidden],[aria-hidden="true"],[inert]')) return false;
    if (n.checkVisibility) return n.checkVisibility({opacityProperty:true,visibilityProperty:true});
    if(getComputedStyle(n).visibility !== 'visible')return false;
    for(let p=n;p;p=p.parentElement) if(getComputedStyle(p).opacity==='0') return false;
    return true;
  };
  const text = n => norm(n?.innerText);
"""

# Native modal dialogs make the background inert. ARIA dialogs sometimes
# sit away from the target and leave it hit-testable. Both require a pause.
_MODAL = r"""
  const blockingModal=()=>[...document.querySelectorAll('dialog:modal,[aria-modal="true" i]')]
    .some(p=>p.matches(':modal') || (p.getClientRects().length &&
      (p.checkVisibility ? p.checkVisibility({opacityProperty:true,visibilityProperty:true})
                         : getComputedStyle(p).visibility==='visible')));
"""

# Inspect only the foreground, never the values of preferences or cookies.
# A non-blocking banner, footer link, or article about privacy is not a gate.
_CONSENT = (
    "(includeNotice) => {"
    + _MODAL
    + VISIBLE_TEXT
    + r"""
  const controls = 'button,[role=button],input[type=button]';
  const middle = document.elementFromPoint(innerWidth/2, innerHeight/2);
  const panels = new Set(document.querySelectorAll(
      'dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]'));
  if (includeNotice) {
    for (const button of [...document.querySelectorAll(controls)].slice(0,160)) {
      if (!visible(button) || !/^(?:reject|decline|deny|customi[sz]e|全部拒绝|拒绝|自定义)/i.test(text(button))) continue;
      let p = button.parentElement;
      for (let i=0; i<5 && p && p!==document.body; i++,p=p.parentElement) panels.add(p);
    }
  }
  for (let p=middle; p && p!==document.body; p=p.parentElement) {
    if (getComputedStyle(p).position === 'fixed') panels.add(p);
  }
  for (const panel of panels) {
    if (!visible(panel)) continue;
    const modal = panel.matches(':modal,[aria-modal=true]');
    const label = text(panel).slice(0,4096);
    if (!/(?:\bcookies?(?=\b|accept|allow|reject|decline|customi[sz]e)|Cookie\s*(?:设置|偏好|选项|政策|同意)|隐私偏好|第三方\s*Cookie)/i.test(label)) continue;
    // Some cookie notices treat further use as a choice even outside a
    // modal. Pause before a wheel event, page-size change or pager action.
    if (panel.matches('[role=dialog],[role=alertdialog],[aria-modal=true],dialog[open]') &&
        (/\b(?:if you continue|by continuing|continued use)\b.{0,130}\b(?:consent|agree|accept|assume|happy with)\b/i.test(label) ||
         /继续(?:访问|使用|浏览).{0,40}(?:视为|即为|代表|表示).{0,15}(?:同意|接受)/.test(label))) return true;
    if (!includeNotice && !modal && !panel.contains(middle)) continue;
    const actions = [...panel.querySelectorAll(controls)].filter(visible)
      .map(n => text(n) || norm(n.value) || norm(n.getAttribute('aria-label')));
    if (actions.some(s => /^(?:(?:accept|allow|agree)(?:\s+to)?(?:\s+all)?(?:\s+cookies?)?|(?:(?:全部|全都)?(?:接受|同意|允许)(?:全部|所有)?(?:\s*cookies?)?))$/i.test(s))
        && actions.some(s => /^(?:reject|decline|deny|refuse|customi[sz]e|manage|settings|necessary only|only essential|(?:全部|仅|只)?(?:拒绝|必要|允许必要|接受必要|管理|自定义|设置))/i.test(s))) return true;
  }
  return blockingModal() ? "modal" : false;
}"""
)


def check_consent(page: Any, *, notice: bool = False, reject_modal: bool = False) -> None:
    """A privacy choice belongs to the user. Do not dismiss it or read through it."""
    status = page.evaluate(_CONSENT, notice)
    if status is True:
        reason = "missing_table_with_cookie_notice" if notice else "source_consent_required"
        raise ResearchStop(reason, "needs_user_takeover")
    if reject_modal and status == "modal":
        raise ResearchStop("manual_input_required", "needs_user_takeover")


_EMPTY_BODY = (
    "() => {"
    + VISIBLE_TEXT
    + """
  const body = document.body;
  if (!body || document.readyState !== 'complete' || text(body)) return false;
  const media = body.querySelectorAll('img,video,audio,svg,canvas,iframe,object,embed,input,button,textarea,select');
  return media.length <= 256 && !Array.from(media).some(visible);
}"""
)


def check_missing_content(page: Any) -> None:
    """Distinguish an empty capture from a loaded table with different headings."""
    check_consent(page, notice=True)
    if page.evaluate(_EMPTY_BODY) is True:
        raise ResearchStop("empty_public_page", "needs_user_takeover")


# Keep the same binding checks for discovery, activation, reading and verification.
# Never turn an attribute, a site-provided URL or a model output into a selector.
_TAB = r"""
  const resolveTab = requested => {
    const tabs = [...document.querySelectorAll('[role=tab]')].filter(visible);
    if(tabs.length>32)return {error:'unsupported_tab_control'};
    const names=tabs.map(t=>text(t));
    if(names.some(s=>s.length>100))return {error:'unsupported_tab_control'};
    const matches=tabs.filter((t,i)=>names[i].toLowerCase()===requested.toLowerCase());
    if(!matches.length)return {error:'tab_target_missing'};
    if(matches.length!==1)return {error:'ambiguous_tab_target'};
    const tab=matches[0], list=tab.closest('[role=tablist]');
    const id=tab.getAttribute('aria-controls') || '';
    const selected=tab.getAttribute('aria-selected');
    const panel=document.getElementById(id);
    const bad={error:'unsupported_tab_control'};
    if(!list || !visible(list) || !['true','false'].includes(selected) ||
       !id || /[\s#]/.test(id) || id.length>180 || !panel?.matches('[role=tabpanel]') ||
       [...document.querySelectorAll('[id]')].filter(el=>el.id===id).length!==1 ||
       tabs.some(t=>t!==tab && t.getAttribute('aria-controls')===id) ||
       tab.closest('form,[disabled],[aria-disabled=true],[aria-busy=true],[contenteditable]') ||
       tab.querySelector('a,button,input,textarea,select,iframe,[contenteditable]') ||
       panel.closest('form,[contenteditable]') || list.contains(panel))return bad;
    if(tab.tagName==='A'){
      if(tab.matches('[target],[download],[ping]') || tab.getAttribute('href')!=='#'+id ||
         tab.href!==location.href.split('#')[0]+'#'+id)return bad;
    }else if(tab.tagName!=='BUTTON' || tab.type!=='button' || tab.form ||
             tab.matches('[form],[formaction],[popovertarget],[commandfor]'))return bad;
    const active=tabs.filter(t=>t.closest('[role=tablist]')===list && t.getAttribute('aria-selected')==='true');
    if(active.length!==1)return bad;
    return {names,tab,panel,id,selected:selected==='true'};
  };
  // Inspect structure only. Never extract headings or values from a hidden panel.
  const preloaded = p => !p.querySelector('form,iframe,input,textarea,select,[contenteditable]') &&
    [...p.querySelectorAll('table,[role=table],[role=grid][aria-readonly=true]')]
       .some(t=>t.closest('[role=tabpanel]')===p);
"""

_TAB_OPTIONS = (
    "() => {"
    + VISIBLE_TEXT
    + _TAB
    + r"""
  const tabs = [...document.querySelectorAll('[role=tab]')].filter(visible);
  if(tabs.length>32)return [];
  const options=[];
  for (const tab of tabs){
    const name=text(tab);
    if(!name || name.length>100 || tab.getAttribute('aria-selected')!=='false')continue;
    const match=resolveTab(name);
    if(match.tab===tab && !visible(match.panel) && preloaded(match.panel))
      options.push([name,match.id]);
  }
  return options;
}"""
)

_TAB_ACTION = (
    "([name,binding]) => {"
    + _MODAL
    + VISIBLE_TEXT
    + _TAB
    + r"""
  if(blockingModal())return {error:'manual_input_required'};
  const match=resolveTab(name);
  if(match.error)return match;
  const {names,tab,panel,id,selected}=match;
  if(!binding)return {names,id,selected};
  if(id!==binding.id || names[binding.index-1]!==binding.label || selected!==binding.selected)
    return {error:'tab_target_changed'};
  if(binding.discovered && (!preloaded(panel) || names[binding.index-1]!==name))
    return {error:'tab_target_changed'};
  if(!selected){
    if(visible(panel))return {error:'tab_target_changed'};
    tab.scrollIntoView({block:'center',inline:'center',behavior:'instant'});
    const rect=tab.getBoundingClientRect();
    const hit=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);
    if(blockingModal())return {error:'manual_input_required'};
    const current=resolveTab(name);
    if(!hit || !tab.contains(hit) || current.tab!==tab || current.panel!==panel ||
       current.selected || current.id!==id || visible(panel) || text(tab)!==binding.label ||
       (binding.discovered && !preloaded(panel)))
      return {error:'tab_target_changed'};
    HTMLElement.prototype.click.call(tab);
  }
  return {clicked:!selected};
}"""
)

TAB_SCOPE = (
    _TAB
    + r"""
  let panel=null;
  const scopeName=target?.[0]==='tab' ? target[1] : discoveredLabel;
  if(scopeName){
    const match=resolveTab(scopeName);
    if(match.error || !match.selected || !panelId || match.id!==panelId ||
       (target?.[0]!=='tab' && (text(match.tab)!==scopeName || !preloaded(match.panel))) ||
       !visible(match.panel) || match.panel.closest('[aria-busy=true]'))
      return {invalidTab:true};
    panel=match.panel;
  }
"""
)


@dataclass(frozen=True)
class TableTab:
    label: str
    panel_id: str
    disclosure: Literal["", "first", "details"] = ""


def check_tab_page(page: Any, url: str, *, panels: bool = False) -> None:
    if getattr(page, "_echo_tab_network", False):
        raise ResearchStop("tab_requires_network", "needs_user_takeover")
    if page.is_closed() or len(page.context.pages) != 1 or urldefrag(page.url).url != url:
        raise ResearchStop("unexpected_navigation", "needs_user_takeover")
    check_consent(
        page,
        reject_modal=panels
        or bool(getattr(page, "_echo_directory_scrolled", False))
        or bool(
            getattr(page, "_echo_discovered_tab", None) or getattr(page, "_echo_panel_id", None)
        ),
    )
    # A modal can appear during the model call, well after the last
    # wheel event. Never dismiss it a second time or read through it.
    if (
        getattr(page, "_echo_scroll_complete", False)
        or getattr(page, "_echo_rows_attempted", False)
    ) and (
        page.evaluate(_OPTIONAL_SIGNUP) != "none"
        or page.locator(
            'input[type="password"]:visible, input[autocomplete="one-time-code"]:visible'
        ).count()
    ):
        raise ResearchStop("manual_input_required", "needs_user_takeover")


_UNPAINTED_TABLE = """() => {
  const tables = [...document.querySelectorAll("table,[role=table],[role=grid]")]
    .filter(t=> t.getClientRects().length && getComputedStyle(t).visibility==="visible" &&
      !t.closest("[hidden],[inert],[aria-hidden=true],nav,footer,[role=presentation]"));
  // Geometry only. A transparent table isn't permission to read any text.
  if (!tables.length || tables.length>32 || tables.some(t=>
     t.checkVisibility?.({opacityProperty:true,visibilityProperty:true}))) return 0;
  if([...document.querySelectorAll("dialog[open],[aria-modal=true]")].some(d=>
     d.getClientRects().length && (!d.checkVisibility ||
       d.checkVisibility({opacityProperty:true,visibilityProperty:true}))))return 0;
  const below=tables.map(t=>t.getBoundingClientRect().top).filter(y=>y>=innerHeight);
  if(!below.length || !document.scrollingElement) return 0;
  // Report distance, never a selector, text or coordinates for a click.
  // Re-measure after each wheel input as lazy media can change the offset.
  return Math.min(60000,Math.ceil(Math.min(...below)-innerHeight*.35));
}"""


_UNPAINTED_CARDS = """() => {
  if(!document.scrollingElement || document.querySelector('dialog[open],[aria-modal=true]'))return 0;
  const boxes=document.querySelectorAll('main article');
  if(boxes.length<2||boxes.length>100)return 0;
  // Measure only opaque/transparent geometry, never text or links.
  const unpainted=[...boxes].filter(a=>a.getClientRects().length&&getComputedStyle(a).visibility==='visible'&&
    !a.closest('[hidden],[inert],[aria-hidden=true],nav,footer,form,aside') &&
    a.checkVisibility && !a.checkVisibility({opacityProperty:true,visibilityProperty:true}));
  const below=unpainted.map(a=>a.getBoundingClientRect().top).filter(y=>y>=innerHeight);
  return below.length ? Math.min(8,Math.ceil(Math.max(...below)/Math.max(1,innerHeight*.8))+1) : 0;
}"""


_OPTIONAL_SIGNUP = (
    "()=>{"
    + VISIBLE_TEXT
    + r"""
  const windows=[...document.querySelectorAll(
    'dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]')].filter(n=>
      n.getClientRects().length && (n.checkVisibility
        ? n.checkVisibility({opacityProperty:true, visibilityProperty:true})
        : getComputedStyle(n).visibility==='visible'));
  if(!windows.length)return 'none';
  if(windows.length!==1 || !visible(windows[0]))return 'blocked';
  const d=windows[0];
  if(!d.matches('[role=dialog][aria-modal=true],dialog[open]') ||
    d.querySelector('iframe,textarea,select,[contenteditable],input[type=password],input[type=checkbox]') ||
    (document.activeElement && document.activeElement!==document.body && !d.contains(document.activeElement)) ||
    document.activeElement?.matches('textarea,input:not([type=email]),[contenteditable]'))return 'blocked';
  const copy=text(d);
  if(copy.length>900 || !/\bnewsletter\b|邮件通讯|电子通讯/i.test(copy) ||
     /\b(?:cookie[s]?|privacy|terms|preferences|account|log ?in|sign ?in|consent|accept|agree|verify|age|confirm|permission|purchase|paid|pay|unlock|continue|access|code|password)\b|隐私|条款|账号|授权|确认|同意|购买|登录|付费|继续|解锁|验证|密码/i.test(copy))return 'blocked';
  const inputs=[...d.querySelectorAll('input')].filter(visible);
  if(inputs.length!==1 || inputs[0].type!=='email' || inputs[0].value!=='' ||
     inputs[0].matches(':disabled,[readonly],[aria-disabled=true]'))return 'blocked';
  const controls=[...d.querySelectorAll('button,[role=button],a[href]')].filter(visible);
  const labels=controls.map(b=>norm(text(b)||b.getAttribute('aria-label')||''));
  if(controls.length!==2 || controls.some((b,i)=>b.tagName!=='BUTTON' ||
     b.matches(':disabled,[aria-disabled=true]') ||
     (b.hasAttribute('aria-label') && norm(b.getAttribute('aria-label'))!==labels[i])) ||
     !labels.some(label=>/^(?:close|dismiss|关闭)$/i.test(label)) ||
     !labels.some(label=>/^(?:subscribe|订阅)$/i.test(label)))return 'blocked';
  return 'optional';
}"""
)


def _close_optional_signup(page: Any, url: str, log: RunLog) -> None:
    """At most one Escape on a dismissible newsletter, in a read-only tab."""
    if not getattr(page, "_echo_single_listing", False):
        return
    status = page.evaluate(_OPTIONAL_SIGNUP)
    if status == "none":
        return
    if (
        status != "optional"
        or getattr(page, "_echo_tab_local", False)
        or not getattr(page, "_echo_public_context", False)
        or getattr(page, "_echo_static_html", False)
    ):
        raise ResearchStop("manual_input_required", "needs_user_takeover")
    # Even a keypress can be handled by page script. Keep both the network
    # and the existing route handler offline for the rest of this page.
    # Never type into a form, grant consent or invoke a submit-like button.
    log.gate()
    check_tab_page(page, url)
    page._echo_tab_local = True
    page.context.set_offline(True)
    check_tab_page(page, url)
    if page.evaluate(_OPTIONAL_SIGNUP) != "optional":
        raise ResearchStop("manual_input_required", "needs_user_takeover")
    log.gate()
    page.keyboard.press("Escape")
    page.wait_for_timeout(550)
    log.gate()
    check_tab_page(page, url)
    if (
        page.evaluate(_OPTIONAL_SIGNUP) != "none"
        or page.locator(
            'input[type="password"]:visible, input[autocomplete="one-time-code"]:visible'
        ).count()
    ):
        raise ResearchStop("manual_input_required", "needs_user_takeover")
    log.add("close_optional_newsletter")


def reveal_lazy_table(page: Any, url: str, log: RunLog) -> None:
    """Use ordinary scroll input for a below-the-fold table waiting for motion.

    Keep the restricted browser context and URL checks active for each step.
    A persistent transparent box is never inspected as a data source.
    """
    _scroll_to_paint(page, url, log, _UNPAINTED_TABLE, "scroll_for_table", adaptive=True)


_UNPAINTED_LINKS = """() => {
 const nodes = document.querySelectorAll('a[href]:not([download])');
 if(!nodes.length || nodes.length>=300 || !document.scrollingElement ||
    document.querySelector('dialog[open],[aria-modal=true]')) return 0;
 // Only measure layout. Never read a destination or text from a transparent box.
 const below=[];
 for(const el of nodes){
   const r=el.getBoundingClientRect();
   if(!el.checkVisibility || !el.getClientRects().length ||
      r.width<12 || r.height<10 || r.right<=0 || r.left>=innerWidth ||
      r.top<innerHeight || getComputedStyle(el).visibility!=="visible" ||
      getComputedStyle(el).position==="fixed" ||
      el.closest('[hidden],[aria-hidden=true i],[inert],form,[role=menu],dialog') ||
      el.checkVisibility({opacityProperty:true,visibilityProperty:true}))continue;
   below.push(r.top);
 }
 if (!below.length) return 0;
 return Math.min(8,Math.ceil((Math.max(...below)-innerHeight*.15)/(innerHeight*.8)));
}"""


def reveal_lazy_directory(page: Any, url: str, log: RunLog) -> bool:
    """One bounded wheel pass per isolated page load. Never click a hidden link."""
    if (
        getattr(page, "_echo_directory_scrolled", False)
        or not getattr(page, "_echo_public_context", False)
        or getattr(page, "_echo_tab_local", False)
        or getattr(page, "_echo_static_html", False)
    ):
        return False
    check_tab_page(page, url, panels=True)
    _scroll_to_paint(page, url, log, _UNPAINTED_LINKS, "scroll_for_directory", directory=True)
    if not getattr(page, "_echo_directory_scrolled", False):
        return False
    if hasattr(page, "_echo_table_assets"):
        page._echo_table_assets.wait(page, log)
    check_tab_page(page, url, panels=True)
    return True


def reveal_lazy_listings(page: Any, url: str, log: RunLog) -> None:
    """Reveal companion cards without inspecting transparent content."""
    _scroll_to_paint(page, url, log, _UNPAINTED_CARDS, "scroll_for_listings")


def _scroll_to_paint(
    page: Any,
    url: str,
    log: RunLog,
    geometry: str,
    event: str,
    *,
    adaptive: bool = False,
    directory: bool = False,
) -> None:
    log.gate()
    pending = page.evaluate(geometry)
    if type(pending) is not int or not 1 <= pending <= (60000 if adaptive else 8):
        return
    if directory:
        page._echo_directory_scrolled = True
        # Keep checking for login, consent and modal overlays on subsequent observations.
        page._echo_scroll_complete = True
    steps = 0
    remaining = 65536
    for i in range(8 if adaptive else pending):
        log.gate()
        check_tab_page(page, url)
        if page.locator(
            'input[type="password"]:visible, input[autocomplete="one-time-code"]:visible'
        ).count():
            raise ResearchStop("manual_input_required", "needs_user_takeover")
        step = pending if adaptive else page.evaluate("() => Math.floor(innerHeight*.8)")
        if type(step) is not int or not 0 < step <= (60000 if adaptive else 4096):
            break
        if adaptive:
            step = min(step, remaining)
            if not step:
                break
            remaining -= step
        page.mouse.wheel(0, step)
        if adaptive:
            page._echo_table_scrolled = True
        steps = i + 1
        page.wait_for_timeout(180)
        log.gate()
        check_tab_page(page, url)
        if page.locator(
            'input[type="password"]:visible, input[autocomplete="one-time-code"]:visible'
        ).count():
            raise ResearchStop("manual_input_required", "needs_user_takeover")
        pending = page.evaluate(geometry)
        if not pending:
            break
    if steps:
        page.wait_for_timeout(540)
        log.gate()
        check_tab_page(page, url)
        if page.locator(
            'input[type="password"]:visible, input[autocomplete="one-time-code"]:visible'
        ).count():
            raise ResearchStop("manual_input_required", "needs_user_takeover")
        if adaptive:
            _close_optional_signup(page, url, log)
            if getattr(page, "_echo_single_listing", False):
                page._echo_scroll_complete = True
                check_tab_page(page, url)
        log.add(event, steps=steps)


def table_tabs(page: Any, url: str, log: RunLog) -> list[TableTab]:
    """Return only inactive, local table controls with a unique live binding."""
    log.gate()
    check_tab_page(page, url, panels=True)
    options = page.evaluate(_TAB_OPTIONS)
    check_tab_page(page, url, panels=True)
    log.gate()
    return [TableTab(name, panel_id) for name, panel_id in options]


def activate_tab(
    page: Any,
    url: str,
    label: str,
    log: RunLog,
    planner: ResearchPlanner | None,
    *,
    discovered: TableTab | None = None,
) -> None:
    """A fresh run chooses from labels. A checkpoint rebinds the validated literal."""
    for delay in (0, 140, 270, 430, 620, 770):
        if delay:
            page.wait_for_timeout(delay)
        log.gate()
        if hasattr(page, "_echo_table_assets"):
            page._echo_table_assets.wait(page, log)
        check_tab_page(page, url, panels=True)
        observed = page.evaluate(_TAB_ACTION, [label, None])
        if observed.get("error") != "tab_target_missing":
            break
    if reason := observed.get("error"):
        raise ResearchStop(reason, "needs_user_takeover")

    names = observed["names"]
    if discovered and (
        label != discovered.label
        or observed["id"] != discovered.panel_id
        or (planner is not None and observed["selected"])
    ):
        raise ResearchStop("tab_target_changed", "needs_user_takeover")
    if planner is not None and not discovered:
        index = planner.select_tab(label, names, log)
    else:
        indexes = [i for i, name in enumerate(names, 1) if name.casefold() == label.casefold()]
        if len(indexes) != 1:
            raise ResearchStop("ambiguous_tab_target", "needs_user_takeover")
        index = indexes[0]
    if (
        type(index) is not int
        or not 1 <= index <= len(names)
        or names[index - 1].casefold() != label.casefold()
    ):
        raise ResearchStop("tab_target_changed", "needs_user_takeover")
    binding = {
        "id": observed["id"],
        "index": index,
        "label": names[index - 1],
        "selected": observed["selected"],
        "discovered": discovered is not None,
    }
    # Stay offline until this document has been discarded. Never re-click on timeout.
    page._echo_tab_local = True
    page.context.set_offline(True)
    check_tab_page(page, url, panels=True)
    log.gate()
    action = page.evaluate(_TAB_ACTION, [label, binding])
    if reason := action.get("error"):
        raise ResearchStop(reason, "needs_user_takeover")
    page._echo_panel_id = observed["id"]
    page._echo_discovered_tab = discovered
    for delay in (0, 80, 180, 320, 500, 750):
        if delay:
            page.wait_for_timeout(delay)
        log.gate()
        check_tab_page(page, url)
        if (
            page.evaluate(
                "([target,panelId,discoveredLabel])=>{"
                + VISIBLE_TEXT
                + TAB_SCOPE
                + "return true;}",
                [["tab", label], observed["id"]],
            )
            is True
        ):
            check_tab_page(page, url)
            log.add(
                "select_tab", tabs=len(names), clicked=action["clicked"], resumed=planner is None
            )
            return
    raise ResearchStop("tab_target_changed", "needs_user_takeover")
