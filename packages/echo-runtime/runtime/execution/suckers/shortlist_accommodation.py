"""Verify the meaning of an unqualified guest count against visible listings.

A number of current visitors is not a capacity. The table and each separate
listing must independently identify the same item by name and public link.
Do not follow those links or expose the card, URL or contents to a model.
"""

from __future__ import annotations

import re
from typing import TYPE_CHECKING, Any

from .browser_research_tabs import VISIBLE_TEXT
from .research_contract import Inquiry, ResearchStop, fingerprint

if TYPE_CHECKING:
    from .browser_research_dom import PageData

_GUEST = re.compile(
    r"\b(?:host|fit|accommodate|sleep|have room for) (more|fewer|less) guests?(?: overnight)?$|"
    r"(?:容纳|接待|留宿|住下)(更多|更少)(?:的)?(?:客人|宾客|住客)$",
    re.I,
)
_PLAIN = {"guests", "guest count", "number of guests", "宾客数", "客人数", "住客数"}
_CAPACITY = {
    "guest capacity",
    "maximum guests",
    "max guests",
    "maximum guest capacity",
    "sleeping capacity",
    "最多入住人数",
    "最多住客数",
}
_PROPOSALS = _CAPACITY | {"capacity", "accommodation capacity", "接待能力", "容量", "住宿容量"}


def guest_order(purpose: str) -> str | None:
    match = _GUEST.search(purpose)
    if not match:
        return None
    if re.search(
        r"\b(?:no|avoid|not|without|never|don.t|present|current|actual|today)\b|(?:不要|不想|并非|避免|实际|当前|今日)",
        purpose,
        re.I,
    ):
        return ""
    return "highest" if (match[1] or match[2]).casefold() in ("more", "更多") else "lowest"


def permitted(purpose: str, measure: str, order: str, field: str = "") -> bool:
    intent = guest_order(purpose)
    return intent is None or bool(
        intent
        and intent == order
        and measure.casefold() in _PROPOSALS
        and (not field or field.casefold() in _PLAIN | _CAPACITY)
    )


def needs_berths(purpose: str, label: str) -> bool:
    return guest_order(purpose) is not None and label.casefold() in _PLAIN


def unambiguous(fields: list[str], selected: str) -> bool:
    return [s for s in fields if s.casefold() in _PLAIN | _CAPACITY] == [selected]


# The corroborating record must be separately visible. Require a single
# complete, flat table and a one-to-one set of cards in the same main region.
# Link order is immaterial. Never infer an item from its position or number.
_OBSERVE = (
    "([column,header])=>{"
    + VISIBLE_TEXT
    + r"""
    const tables=[...document.querySelectorAll('table,[role=table],[role=grid]')].filter(visible);
    if(tables.length!==1||document.querySelector('base[href]'))return null;
    const t=tables[0], main=t.closest('main');
    const invalid='form,nav,aside,footer,[contenteditable],dialog,template,[aria-hidden=true],[inert]';
    if(!main||!t.matches('table')||t.closest(invalid)||!t.tHead||t.tHead.rows.length!==1||
       t.tBodies.length!==1||t.tFoot||t.rows.length<3||t.rows.length>101)return null;
    const heads=[...t.tHead.rows[0].cells];
    if(heads.length!==header.length||heads.some((c,i)=>!visible(c)||c.colSpan!==1||text(c)!==header[i]))return null;
    const path=a=>{
      if(!visible(a)||a.matches('[onclick],[download],[ping]')||a.closest(invalid)||
         a.origin!==location.origin||a.username||a.password||a.search||a.hash||
         !/^\/[A-Za-z0-9_.\/-]{1,240}$/.test(a.pathname))return '';
      return a.pathname;
    };
    // innerText includes some transparent or accessibility-hidden nodes.
    // Veto invisible evidence even if its raw value looks plausible.
    const painted=(root,signals)=>{
      const walk=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
      let part,n=0;
      while((part=walk.nextNode())){
        if(++n>320)return false;
        const parent=part.parentElement;
        if(!parent||parent.closest("svg,script,template,style,noscript"))continue;
        const value=norm(part.data).toLowerCase();
        if(!value||!signals.some(s=>s.toLowerCase().includes(value)))continue;
        if(!visible(parent))return false;
        const css=getComputedStyle(parent);
        if(parseFloat(css.fontSize)<1||css.color==="rgba(0, 0, 0, 0)"||
           css.webkitTextFillColor==="rgba(0, 0, 0, 0)")return false;
        const range=document.createRange();
        range.selectNodeContents(part);
        if(![...range.getClientRects()].some(r=>r.width>0&&r.height>0))return false;
      }
      return true;
    };
    const entries=new Map();
    for(const row of t.tBodies[0].rows){
      if(!visible(row)||row.closest(invalid)||row.cells.length!==header.length||
          [...row.cells].some(c=>c.colSpan!==1||c.rowSpan!==1))return null;
      const first=row.cells[0], anchors=first.querySelectorAll('a[href]'),cell=row.cells[column];
      if(anchors.length!==1||text(first)!==text(anchors[0])||!visible(cell)||!text(first)||
         text(first).length>100||cell.querySelector('input,button,select,[hidden],sup,[aria-hidden=true]'))return null;
      if(!painted(first,[text(first)])||!painted(cell,[text(cell)]))return null;
      const id=path(anchors[0]);
      if(!id||entries.has(id))return null;
      entries.set(id,{id,name:text(first),value:text(cell)});
    }
    const records=main.querySelectorAll('article');
    if(records.length>160)return null;
    for(const card of records){
      if(!visible(card)||card.closest(invalid)||card.contains(t)||t.contains(card))continue;
      const links=card.querySelectorAll('a[href]');
      if(links.length>12)return null;
      const paths=new Set([...links].filter(visible).map(path));
      const matching=[...paths].filter(id=>entries.has(id));
      if(!matching.length)continue;
      if(paths.size!==1||card.querySelector("article,table,input,textarea,select,[contenteditable]"))return null;
      const e=entries.get(matching[0]);
      if(e.count||card.innerText.length>1600)return null;
      const lines=card.innerText.split(/\n/).map(norm).filter(Boolean);
      if(lines.filter(x=>x===e.name).length!==1)return null;
      const read=pattern=>{
        const candidates=lines.flatMap((s,i)=>pattern.test(s)?[i]:[]);
        return candidates.length===1&&candidates[0]>0 ? lines[candidates[0]-1] : "";
      };
      e.count=read(/^(?:guests|宾客数|客人数|住客数)$/i);
      e.berths=read(/^(?:berths|铺位|床位)$/i);
      if(!e.count||!e.berths||e.count.length>3||e.berths.length>20)return null;
      if(!painted(card,[e.name,e.count,e.berths,"guests","berths","宾客数","客人数","住客数","铺位","床位"]))return null;
    }
    return Array.from(entries.values());
    }"""
)


def confirm(page: Any, view: PageData, plan: Inquiry) -> str:
    """Bind every advertised count, including unselected and tied items."""

    def ambiguous() -> ResearchStop:
        return ResearchStop("shortlist_criterion_unclear", "needs_user_takeover")

    if (
        not view.has_header
        or not view.columns
        or view.columns[0] != plan.topics[0]
        or view.columns.count(plan.rank_column) != 1
        or not 2 <= len(view.cells) <= 100
    ):
        raise ambiguous()
    index = view.columns.index(plan.rank_column)
    raw = page.evaluate(_OBSERVE, [index, list(view.columns)])
    if not isinstance(raw, list) or len(raw) != len(view.cells):
        raise ambiguous()
    names: set[str] = set()
    for item, row in zip(raw, view.cells, strict=True):
        if (
            not isinstance(item, dict)
            or len(row) != len(view.columns)
            or item.get("name") != row[0]
            or row[0].casefold() in names
            or not isinstance(item.get("id"), str)
            or not item["id"]
            or item.get("value") != row[index]
            or item.get("count") != row[index]
            or not re.fullmatch(r"[1-9][0-9]{0,2}", row[index])
            or not isinstance(item.get("berths"), str)
            or not re.fullmatch(r"[1-9][0-9]{0,2}(?: *\+ *[1-9][0-9]{0,2}){0,3}", item["berths"])
            or sum(int(n) for n in item["berths"].split("+")) != int(row[index])
        ):
            raise ambiguous()
        names.add(row[0].casefold())
    return fingerprint(["guest-berths", view.identity_proof, raw])
