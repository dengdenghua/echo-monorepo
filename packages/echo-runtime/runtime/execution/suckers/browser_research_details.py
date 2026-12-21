"""Read-only expansion of native HTML details containing a preloaded data table."""

from __future__ import annotations

import re
from typing import Any

from .browser_research_tabs import _MODAL, VISIBLE_TEXT, TableTab, check_tab_page
from .research_contract import ResearchStop, RunLog, fingerprint

# Before a click inspect only structure, visible summaries and identity. In
# particular, no hidden header or cell text is a signal for the planner.
_DETAILS = r"""
  const tableSelector='table,[role=table],[role=grid]';
  // Some summary controls put an independent Show/Hide indicator next
  // to the heading. Accept only a painted heading and one inert status
  // span. A change to any part of the actual title changes the key.
  const detailName=(summary)=>{
    const raw=text(summary), normal={label:raw,marker:null};
    const [h,badge]=summary.children;
    if(summary.children.length!==2 || !h.matches('h2,h3,h4') || h.childElementCount ||
       !badge.matches('span') || !visible(h) || !visible(badge) ||
       summary.querySelector('a,button,input,select,textarea,[tabindex],[contenteditable],[role=button],[role=link]') ||
       badge.querySelectorAll('*').length>32 ||
       [summary.parentElement,summary,h,badge,...badge.querySelectorAll('*')].some(n=>
         n.getAttributeNames().some(k=>k.startsWith("on"))))return normal;
    const title=text(h), indicator=text(badge);
    if(!title || title.length>90 || raw!==title+' '+indicator)return normal;
    const pair=[['Show','Hide'],['Expand','Collapse'],['展开','收起'],['显示','隐藏']]
      .find(names=>names[summary.parentElement.open?1:0]===indicator);
    if(!pair)return normal;
    return {label:title,marker:[h.tagName,h.id,pair[0]]};
  };
  const candidates=(first)=>{
    const seen=[...document.querySelectorAll('details > summary')].filter(visible);
    if(seen.length>128)return [];
    const names=seen.map(detailName);
    const rows=[];
    for (const [index,summary] of seen.entries()){
      const panel=summary.parentElement;
      const tables=[...panel.querySelectorAll(tableSelector)]
        .filter(t=>t.closest('details')===panel);
      if(!tables.length)continue;
      const table=tables[0];
      const {label,marker}=names[index];
      if(!label || label.length>100 || tables.length!==1 ||
         panel.querySelector('summary')!==summary ||
         names.filter(n=>n.label.toLowerCase()===label.toLowerCase()).length!==1 ||
         panel.closest('form,nav,header,footer,dialog,[role=navigation],[role=dialog],[role=tabpanel]') ||
         panel.querySelector('details,iframe,input,textarea,form,select,[contenteditable]') ||
         summary.closest('a,button,[contenteditable],[aria-disabled=true],[aria-busy=true]') ||
         summary.matches('[role]:not([role=button]),[tabindex="-1"],[form],[disabled],[download],[href]') ||
         summary.querySelector('a,button,input,select,textarea,[role=button],[contenteditable]') ||
         table.closest('summary,[role=presentation],[hidden],[aria-hidden=true],[inert]') ||
         [panel,summary,table].some(n=>n.id && (n.id.length>100 ||
           [...document.querySelectorAll('[id]')].filter(x=>x.id===n.id).length!==1))){
        if(first)return [];
        continue;
      }
      const identity=[panel.id,summary.id,table.id,table.tagName,table.getAttribute('role')];
      if(marker)identity.push(marker);
      const key=JSON.stringify(identity);
      rows.push({label,key,summary,panel,table});
      if(first)break;
      if(rows.length>32)return [];
    }
    return rows;
  };
  const permitted=(x,first,open)=>{
    if(!x || x.panel.open!==open || visible(x.table)!==open ||
        (open && (!visible(x.panel) || x.table.closest('[aria-busy=true]'))))return false;
    if(!first)return true;
    // Never silently substitute another table when the user said "first".
    const all=[...document.querySelectorAll(tableSelector)].filter(visible);
    return open ? all.length===1 && all[0]===x.table : !all.length;
  };
  const resolveDetail=(name,key,first)=>candidates(first).find(
     r=>r.label===name && r.key===key);
"""

_ACTION = (
    "([op,label,key,first,original])=>{"
    + _MODAL
    + VISIBLE_TEXT
    + _DETAILS
    + r"""
    if(blockingModal())return op==='list'?[]:false;
    if(op==='list')return candidates(first).filter(
      x=>permitted(x,first,false)).map(x=>[x.label,x.key]);
    const x=resolveDetail(label,key,first);
    if(op==='read')return permitted(x,first,true) &&
       original.panel===x.panel && original.summary===x.summary && original.table===x.table &&
       original.heading===x.summary.firstElementChild && original.badge===x.summary.lastElementChild;
    if(!permitted(x,first,false))return false;
    x.summary.scrollIntoView({block:'center',inline:'center',behavior:'instant'});
    const r=x.summary.getBoundingClientRect();
    const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
    const live=resolveDetail(label,key,first);
    if(blockingModal() || !hit || !x.summary.contains(hit) || !permitted(live,first,false) ||
        x.panel!==live.panel || x.table!==live.table || x.summary!==live.summary)return false;
    const bound={panel:x.panel,summary:x.summary,table:x.table,
      heading:x.summary.firstElementChild,badge:x.summary.lastElementChild};
    HTMLElement.prototype.click.call(x.summary);
    return bound;
}"""
)

DETAIL_SCOPE = (
    "if(disclosure){"
    + _DETAILS
    + r"""
      const x=resolveDetail(panelLabel,panelId,disclosure==='first');
      if(!permitted(x,disclosure==='first',true))return {invalidTab:true};
      panel=x.panel;
    }
"""
)


# A caption may promise more rows than the (apparently complete) DOM has.
# Accept only whole captions with a single count and explicit row units.
# Years, ranges, measurements and partial "top n" labels are not row counts.
_TOTAL = re.compile(
    r"(?:(?:(?:full|complete) (?:ranking|table|list|results|dataset)\s*(?:[·•:\-–—]\s*|\(\s*)"
    r"|(?:show |view |see )?all )(?P<en>[1-9][0-9]{0,5}) (?!years?\b|months?\b|days?\b|"
    r"hours?\b|minutes?\b|seconds?\b|miles?\b|meters?\b|points?\b|columns?\b|pages?\b)"
    r"[a-z][a-z-]{0,39}s\)?|(?:(?:显示|查看|展开)?全部|完整(?:列表|榜单|排名|表格)\s*[·•：:（(]?\s*共?)"
    r"\s*(?P<zh>[1-9][0-9]{0,5})\s*(?:条(?:记录)?|项|行)[）)]?)",
    re.I,
)


def check_disclosure_count(page: Any, rows: int) -> None:
    """Compare with the raw table size before any filter or top-k selection."""
    target = getattr(page, "_echo_discovered_tab", None)
    if not isinstance(target, TableTab) or target.disclosure != "details" or not rows:
        return
    label = target.label
    if label.count("(") + label.count("（") != label.count(")") + label.count("）"):
        return
    match = _TOTAL.fullmatch(label)
    if match and int(match["en"] or match["zh"]) != rows:
        raise ResearchStop("table_rows_incomplete", "verification_failed")


def disclosures(page: Any, url: str, log: RunLog, *, first: bool = False) -> list[TableTab]:
    log.gate()
    check_tab_page(page, url, panels=True)
    raw = page.evaluate(_ACTION, ["list", "", "", first])
    check_tab_page(page, url, panels=True)
    return [TableTab(name, key, "first" if first else "details") for name, key in raw]


def open_details(page: Any, url: str, log: RunLog, target: TableTab, *, resume: bool) -> None:
    """One offline attempt. Recheck identity at click, observation and resume."""
    changed = "checkpoint_source_changed" if resume else "tab_target_changed"
    first = target.disclosure == "first"
    if not target.disclosure or target not in disclosures(page, url, log, first=first):
        raise ResearchStop(changed, "needs_user_takeover")
    page._echo_tab_local = True
    page.context.set_offline(True)
    check_tab_page(page, url, panels=True)
    args = [target.label, target.panel_id, first]
    log.gate()
    original = page.evaluate_handle(_ACTION, ["open", *args])
    try:
        if not original.evaluate("x => !!x"):
            check_tab_page(page, url, panels=True)
            raise ResearchStop(changed, "needs_user_takeover")
        for delay in (80, 150, 300, 600):
            page.wait_for_timeout(delay)
            log.gate()
            check_tab_page(page, url, panels=True)
            if page.evaluate(_ACTION, ["read", *args, original]):
                check_tab_page(page, url, panels=True)
                page._echo_discovered_tab = target
                # Record the selected painted title in the context of its
                # exact page without retaining page text or a URL in the event.
                log.add(
                    "open_details",
                    resume=resume,
                    disclosure_id=fingerprint([url, target.label])[:12],
                )
                return
    finally:
        original.dispose()
    raise ResearchStop(changed, "needs_user_takeover")
