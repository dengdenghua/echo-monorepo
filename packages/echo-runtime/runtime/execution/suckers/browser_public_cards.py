"""Read one explicit, already displayed collection of labelled cards.

There is no navigation, scrolling, selector generation or DOM mutation here.
A card title acts as a row identity. Only repeated, adjacent label/value
pairs can become columns. Rebinding also checks subtitles and *all* cards.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

from .browser_research_tabs import VISIBLE_TEXT
from .research_contract import MAX_TABLE_COLUMNS, ResearchStop, fingerprint, line

_READ = (
    "(standalone) => {"
    + VISIBLE_TEXT
    + r"""
  if (standalone && document.querySelector(
    'table,[role=table],[role=grid],[role=treegrid],[role=tab],[role=tabpanel]'
  ))return null;
  const region = 'nav,aside,footer,form,[role=navigation],dialog,[role=dialog],table,[role=table],[role=grid]';
  const card = 'article,li,a[href],[role=listitem]';
  const heading = 'h2,h3';
  const groups = new Set(), checked = new Set();
  const pageHeadings = [...document.querySelectorAll('h1')].filter(visible);
  if(pageHeadings.length!==1)return null;
  const title=pageHeadings[0];
  const unclipped = (n,box) => {
    for(let a=n;a&&a!==document.body;a=a.parentElement){
      const style=getComputedStyle(a);
      if(style.clipPath!=='none'||style.clip!=='auto'||style.filter.includes('opacity('))return false;
      if(a===n)continue;
      const extent=a.getBoundingClientRect();
      if(style.overflowX!=='visible' && (box.left<extent.left-1 || box.right>extent.right+1))return false;
      if(style.overflowY!=='visible' && (box.top<extent.top-1 || box.bottom>extent.bottom+1))return false;
    }
    return true;
  };
  const rendered = (n,visualGroup=null) => {
    if(!text(n) || n.closest('[inert],[hidden]'))return false;
    if(visualGroup!==null){
      // Some link cards leave only their heading in the accessibility
      // tree. Accept one visual block only when every field belongs to it,
      // is laid out as text and the complete block agrees with innerText.
      if(n.closest('[aria-hidden=true]')!==visualGroup||!n.checkVisibility?.({
        opacityProperty:true, visibilityProperty:true
      }))return false;
    }else if(!visible(n))return false;
    const box=n.getBoundingClientRect(), st=getComputedStyle(n);
    if(box.width<=1||box.height<=1||box.right<=0||box.bottom<=0||
       box.left>=document.documentElement.clientWidth ||
       st.opacity==='0' || st.color==='transparent' || st.color==='rgba(0, 0, 0, 0)' ||
       parseFloat(st.fontSize)<6 || st.textIndent.startsWith('-999'))return false;
    if(!unclipped(n,box))return false;
    if(visualGroup!==null){
      const range=document.createRange();
      range.selectNodeContents(n);
      if(st.webkitTextFillColor==='rgba(0, 0, 0, 0)' ||
         ![...range.getClientRects()].some(r=>r.width>1 && r.height>1) ||
         [...range.getClientRects()].some(r=>r.left<box.left-2 || r.right>box.right+2))return false;
      const x=box.left+box.width/2,y=box.top+box.height/2;
      if(y>0&&y<innerHeight&&!n.contains(document.elementFromPoint(x,y)))return false;
    }
    for(const pseudo of ['::before','::after']){
      if(!['none','normal','""',"''"].includes(getComputedStyle(n,pseudo).content))return false;
    }
    if((st.overflowX!=='visible' && n.scrollWidth>n.clientWidth+1) ||
       (st.overflowY!=='visible' && n.scrollHeight>n.clientHeight+1))return false;
    return true;
  };
  if(!rendered(title) || title.closest(region))return null;
  // Include the parent of the outer wrapper when both article and link
  // surround a heading. Only a set of three or more siblings can qualify.
  const heads=document.querySelectorAll(heading);
  if(heads.length>512)return null;
  for(const h of heads){
    if(!visible(h) || h.closest(region))continue;
    for(let e=h.parentElement;e && e!==document.body;e=e.parentElement){
      if(!e.matches(card))continue;
      const p=e.parentElement;
      if(checked.has(p)||p.childElementCount<3)continue;
      checked.add(p);
      if(p.childElementCount>1000)return null;
      if([...p.children].filter(c=>c.matches(card)&&c.querySelector(heading)).length>=3)
        groups.add(p);
    }
  }
  if(groups.size!==1)return null;
  const group=[...groups][0], kids=[...group.children];
  if(kids.length>100 || !visible(group) ||
     group.closest('[aria-busy=true],[aria-live=assertive],[aria-roledescription=carousel]') ||
     group.querySelector('input,select,button,textarea,[contenteditable],[role=button],iframe,form,script:not([type="application/ld+json"])'))return null;
  const hasRawText=e=>[...e.childNodes].some(v=>v.nodeType===3 && norm(v.textContent));
  if(hasRawText(group))return null;
  const leaf=e=>e.childElementCount===0 && rendered(e);
  let result=[], firstVisual;
  for(const c of kids){
    if(!c.matches(card) || c.tagName!==kids[0].tagName || !visible(c) ||
       c.querySelectorAll('*').length>180 || c.matches('[aria-hidden=true],[aria-disabled=true]'))return null;
    const hs=c.querySelectorAll(heading);
    if(hs.length!==1 || !rendered(hs[0]))return null;
    const h=hs[0], links=[...c.querySelectorAll('a')];
    if(c.matches('a'))links.unshift(c);
    if(links.length>1 || links.some(a=>a.hasAttribute('download')||!a.contains(h)))return null;
    const pairs=[];
    const fieldsOnly=[...c.querySelectorAll('[aria-hidden=true]')].filter(w=>text(w));
    if(fieldsOnly.length>1)return null;
    const visualGroup=fieldsOnly[0]||null;
    if(!result.length)firstVisual=!!visualGroup;
    if(firstVisual!==!!visualGroup || visualGroup?.contains(h))return null;
    const field=n=>n.childElementCount===0 && rendered(n,visualGroup);
    const dl=c.querySelectorAll('dl');
    if(dl.length){
      if(dl.length!==1 || hasRawText(dl[0]))return null;
      const fields=[...dl[0].children];
      if(fields.length%2)return null;
      for(let i=0;i<fields.length;i+=2){
        const k=fields[i],v=fields[i+1];
        if(!k.matches('dt')||!v.matches('dd')||!field(k)||!field(v))return null;
        pairs.push([text(k),text(v)]);
      }
    }else{
      // Adjacent leaves of the same repeated element. Neither order,
      // spacing nor the contents of an anchor URL can supply a label.
      for(const w of c.querySelectorAll('div,li,p')){
        if(w.childElementCount!==2||w.contains(h)||hasRawText(w))continue;
        const [k,v]=w.children;
        if(!k.matches('span,div,strong,b')||!v.matches('span,div,strong,b')||
           k.childElementCount||v.childElementCount)continue;
        if(!field(k)||!field(v))return null;
        pairs.push([text(k),text(v)]);
      }
    }
    if(pairs.length<2 || pairs.length>12)return null;
    const whole=text(c), suffix=pairs.flat().join(' '), name=text(h);
    if(visualGroup && text(visualGroup)!==suffix)return null;
    if(whole.length>1400|| !whole.startsWith(name+' ') || !whole.endsWith(' '+suffix))return null;
    const middle=whole.slice(name.length,whole.length-suffix.length).trim();
    if(middle){
      // At most one plain subtitle (e.g. an operator). No unparsed
      // measurements before, between or after the labelled pairs.
      const extra=[...c.querySelectorAll('span,p,div,small')].filter(n=>
          !h.contains(n)&&n.childElementCount===0&&text(n)===middle&&leaf(n));
      if(extra.length!==1||middle.length>100||/[0-9%:：$£€]/.test(middle))return null;
    }
    const href=links.length?links[0].getAttribute('href')||'':'';
    if(links.length && (!href.trim() || href.length>2048 ||
        !['http:','https:'].includes(links[0].protocol) ||
        links[0].username || links[0].password))return null;
    result.push({name,middle,href,pairs,visual:!!visualGroup});
  }
  return {title:text(title), cards:result};
}"""
)


@dataclass(frozen=True)
class CardBatch:
    columns: tuple[str, ...]
    rows: tuple[tuple[str, ...], ...]
    digest: str

    def inventory(self) -> tuple[list[dict[str, Any]], str]:
        name = self.columns[0]
        return [
            {
                "columns": list(self.columns),
                "caption": name,
                "page_title": name,
                "card_fingerprint": self.digest,
            }
        ], name


def _missing() -> ResearchStop:
    return ResearchStop("card_list_unclear", "needs_user_takeover")


def read_cards(page: Any) -> CardBatch:
    """Reject incomplete or inconsistent groups before choosing any column."""
    return _checked(page.evaluate(_READ, getattr(page, "_echo_cards", False) == "page_cards"))


def discover_cards(page: Any) -> CardBatch | None:
    """Look for one stand-alone batch, with no table or tab on the same page."""
    observed = page.evaluate(_READ, True)
    if observed is None:
        return None
    return _checked(observed)


def _checked(value: Any) -> CardBatch:
    if not isinstance(value, dict) or set(value) != {"title", "cards"}:
        raise _missing()

    def plain(v: Any, maximum: int) -> str:
        if not isinstance(v, str) or not v or line(v, maximum) != v:
            raise _missing()
        return v

    name = plain(value["title"], 80)
    batch = value["cards"]
    if not isinstance(batch, list) or not 3 <= len(batch) <= 100:
        raise _missing()
    fields: tuple[str, ...] = ()
    names: set[str] = set()
    rows = []
    for c in batch:
        if not isinstance(c, dict) or set(c) != {"name", "middle", "href", "pairs", "visual"}:
            raise _missing()
        if not isinstance(c["middle"], str) or (
            c["middle"] and line(c["middle"], 100) != c["middle"]
        ):
            raise _missing()
        if not isinstance(c["href"], str) or len(c["href"]) > 2048:
            raise _missing()
        if type(c["visual"]) is not bool:
            raise _missing()
        pairs = c["pairs"]
        key = plain(c["name"], 120)
        if (
            key.casefold() in names
            or not isinstance(pairs, list)
            or not 2 <= len(pairs) <= min(MAX_TABLE_COLUMNS - 1, 12)
            or any(not isinstance(item, list) or len(item) != 2 for item in pairs)
        ):
            raise _missing()
        names.add(key.casefold())
        labels = (name, *(plain(k, 70) for k, _ in pairs))
        if (
            len({s.casefold() for s in labels}) != len(labels)
            or fields
            and fields != labels
            or any(
                not re.search(r"[^\W\d_]", s) or re.search(r"[\[\]{}<>:：|=]", s) for s in labels
            )
        ):
            raise _missing()
        fields = labels
        rows.append((key, *(plain(v, 140) for _, v in pairs)))
    return CardBatch(fields, tuple(rows), fingerprint(value))
