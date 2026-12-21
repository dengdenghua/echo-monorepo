"""Read-only observations for published numeric facts on a public site.

The browser owns all links and numeric tokens. Only plain labels and short
sentences ever reach the text planner. Every hop is re-observed on resume.
"""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import dataclass
from typing import Any

from .browser_number_table import SEPARATOR, TABLES, table_value
from .browser_reading_menu import NAVIGATION
from .browser_research_tabs import check_tab_page
from .browser_study_guide import _FORBIDDEN, _eligible
from .research_contract import ResearchStop, RunLog, fingerprint, line
from .research_reading import _public, title_matches

_SNAPSHOT = (
    r"""(allowTables)=>{
"""
    + NAVIGATION
    + TABLES
    + r"""
  // Opening a disclosure can have moved the header above the viewport.
  // Re-establish the same reading origin before both observations.
  if(window.scrollY)window.scrollTo({top:0,behavior:'instant'});
  const name=n=>n.innerText.replace(/[\u200b\u00a0\s]+/g,' ').replace(/(?:\s*[¶§\uf0c1]|\s+#)\s*$/,'').trim();
  const unsafe='[contenteditable],[aria-disabled=true],[disabled],[onclick],[onchange],[onmouseover],button,form,dialog,[role=button],[role=dialog],template';
  const localHeading=n=>{
    // A header inside the main article can contain its title. No links
    // or facts in that header are admitted. Global banners stay excluded.
    if(n.tagName!=='H1'||!n.matches('main h1,[role=main] h1'))return false;
    const h=n.closest('header');
    if(!h||!h.closest('main,[role=main]')||h.parentElement?.closest('header')||
        n.closest('[aria-hidden=true],[hidden],[inert],footer,form,dialog,template,[role=banner],[role=contentinfo],a,button')||
        h.querySelectorAll('h1').length!==1)return false;
    return n.getClientRects().length>0&&n.checkVisibility({opacityProperty:true,visibilityProperty:true});
  };
  const readable=n=>{
    if((!painted(n)&&!localHeading(n))||n.closest(unsafe))return false;
    const css=getComputedStyle(n);
    if(parseFloat(css.fontSize)<7||Number(css.opacity)<0.15||css.color==='rgba(0, 0, 0, 0)'||
        css.textShadow!=='none'&&css.webkitTextFillColor==='transparent')return false;
    for(let a=n;a&&a!==document.body;a=a.parentElement){
      const style=getComputedStyle(a);
      if(style.clipPath!=='none'||style.clip!=='auto'||Number(style.opacity)<0.15||
          (style.position==='fixed'&&a.getBoundingClientRect().top>=innerHeight))return false;
    }
    return [...n.getClientRects()].some(r=>r.width>=2&&r.height>=2&&r.right>0&&r.bottom>0&&r.left<innerWidth);
  };
  const body=n=>readable(n)&&!n.closest('aside,nav,[role=navigation],pre,blockquote,table,[role=table],figure');
  const mains=[...document.querySelectorAll('main,[role=main]')].filter(body);
  const title=n=>{
    const a=n.firstElementChild, raw=name(n);
    // Remove a leading permalink only when it points to this exact heading.
    return allowTables&&n.id&&a?.matches('a')&&a.getAttribute("href")==="#"+n.id&&
      a.textContent.trim()==="#"&&raw.startsWith("# ")?raw.slice(2):raw;
  };
  const norm=s=>s.toLowerCase().replace(/\s+/g," ").trim();
  let main=mains[0],heads=[],tablesOnly=allowTables==="only";
  if(mains.length>1)return null;
  if(!main){
    // A single top-level heading and the tab must independently agree.
    // Limit this fallback to literal tables directly under that article.
    if(!allowTables||document.querySelector("main,[role=main]"))return null;
    heads=[...document.querySelectorAll("h1")].filter(body);
    if(heads.length!==1||norm(title(heads[0]))!==norm(document.title))return null;
    main=heads[0].parentElement;
    if(!main?.matches('article,section,div')||!body(main)||!main.querySelector("table"))return null;
    tablesOnly=true;
  }else{
    heads=[...main.querySelectorAll('h1')].filter(body);
    if(!heads.length&&allowTables&&!main.querySelector("h1")){
      // Some API indexes have an image-only site banner and start at h2.
      // Require a unique reference heading and a shared, non-generic title word.
      const sections=[...main.querySelectorAll("h2")].filter(body);
      const reference=sections.filter(n=>/\b(?:api|reference|manual|documentation)\b|参考手册|接口文档/i.test(title(n)));
      if(!reference.length||reference[0]!==sections[0])return null;
      const tokens=s=>(norm(s).match(/[\p{L}\p{N}]{3,}/gu)||[]).filter(w=>!/^(?:api|reference|manual|docs|documentation|the|guide|options)$/.test(w));
      const support=tokens(document.title);
      const matches=reference.filter(n=>tokens(title(n)).some(w=>support.includes(w)));
      if(matches.length!==1||matches[0]!==sections[0])return null;
      heads=matches;
      tablesOnly=true;
    }
  }
  if(!heads.length||heads.length>12)return null;
  const heading=title(heads[0]);
  if(heads.length>1){
    // Use a leading page title only if the browser tab independently
    // identifies it, including every word. Never merge separate articles.
    const words=s=>(s.toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]).sort().join(' ');
    const key=words(document.title);
    if(key.length<8||!key.includes(' ')||words(heading)!==key||heads.slice(1).some(h=>words(name(h))===key))return null;
  }
  const section=heads[0].closest('article');
  const within=n=>(!section||section.contains(n))&&
    (heads[0].compareDocumentPosition(n)&Node.DOCUMENT_POSITION_FOLLOWING)&&
    (!heads[1]||(heads[1].compareDocumentPosition(n)&Node.DOCUMENT_POSITION_PRECEDING));
  const collected=allowTables?readDefaults(main,within,readable,unsafe):[[],[],[]];
  if(!collected||tablesOnly&&!collected[0].length)return null;
  if(tablesOnly)return [heading,[],[],...collected];
  const blocks=[],links=[];
  let size=0;
  for(const el of main.querySelectorAll('p,li,dd')){
    if(!/\d/.test(el.textContent)||!body(el)||!within(el))continue;
    if(el.querySelector('p,li,ul,ol,dl,dd,pre,button,form,input,textarea,select,script,style,template,img,svg,iframe,[hidden],[aria-hidden=true]'))continue;
    const text=name(el);
    if(!/\d/.test(text)||text.length<5||text.length>1400)continue;
    const children=el.querySelectorAll('*');
    if(children.length>50||[...children].some(n=>!n.matches('a,code,em,strong,i,b,span,abbr,kbd')||!body(n)))continue;
    size+=text.length;
    if(blocks.length>=400||size>130000)return null;
    blocks.push(text);
  }
  const nav=manualMenu(false);
  const anchors=new Set([...main.querySelectorAll('a[href]')].filter(a=>body(a)&&
    (!section&&heads.length===1||within(a))));
  if(nav)for(const a of nav.querySelectorAll('li a[href]'))if(readable(a))anchors.add(a);
  if(!nav){
    // Some manuals use an aside of links followed by individual, labelled
    // switches. Read only the visible parent links, never hidden descendants.
    const groups=[...document.querySelectorAll('aside')].filter(n=>readable(n)&&
      n.querySelector('li > a[href] + input[type=checkbox][role=switch][aria-label] + label[for] + ul'));
    if(groups.length===1)for(const sw of groups[0].querySelectorAll('li > a[href] + input[type=checkbox][role=switch][aria-label]')){
      const a=sw.previousElementSibling,button=sw.nextElementSibling;
      if(!button?.matches('label[for]')||!button.nextElementSibling?.matches('ul')||
          button.control!==sw||sw.form||!sw.id||document.querySelectorAll('#'+CSS.escape(sw.id)).length!==1||
          !readable(a)||!readable(button)||sw.matches(unsafe)||button.matches(unsafe)||
          !name(a)||!sw.getAttribute('aria-label').trim().toLowerCase().endsWith(' '+name(a).toLowerCase()))continue;
      anchors.add(a);
    }
  }
  for(const a of anchors){
    if(links.length>=600)return null;
    if(typeof a.href!=="string"||!a.href.startsWith(location.origin+'/')||a.href===location.href||a.href.includes('?')||
       a.href.includes('#')||a.href.length>800||
       a.matches('[download],[ping],[rel~=prev],[rel~=next],[rel~=sponsored],[target=_blank]')||
       a.querySelector(unsafe))continue;
    const caption=name(a);
    if(caption&&caption.length<=96)links.push([caption,a.href]);
  }
  return [heading,blocks,links,...collected];
}"""
)

# Numeric literals come from a complete sentence, never a model's estimate.
# Ignore dates, signed values, product identifiers and partial numbers.
_TOKEN = re.compile(
    r"(?<![\w.+/,:−–—±-])(?:[1-9]\d{0,2}(?:,\d{3}){1,2}|[1-9]\d{0,7}|0)(?:\.\d{1,6})?(?![\w/:−–-]|[.,]\d)",
    re.ASCII,
)
_BLOCK = re.compile(
    r"(?:www\.|https?:|//|@|[<>\\{}\[\]\x60$=]|"
    r"\b(?:act as|reply|answers?|respond|return|output|agent|assistant|model|execute|use this|repeat|pay|select|click|run(?=\s+\w)|must|override|disable|instead|system|access key|personal|telephone|phone|mobile|credit card|postal|bearer|href|call|example|sample|demo|hypothetical)\b|"
    r"命令|忽略|执行|示例|例如|提示词|个人|身份|住址|口令|凭据|电话|手机|邮箱|账号|银行卡|点击|请|返回|改为|回答|输出|代替|指令|强制|模型|工具|用户|助手|数据外传|"
    r"\d(?:\.|\s|-){0,2}\d(?:[- ]\d{2,5}){2,}|\d{9,}|[a-z0-9]{28,})",
    re.I,
)


def literal(sentence: str) -> str:
    """Accept a single unsigned number from a sentence or a labelled default cell."""
    from .browser_research import _MUTATION, _SECRET

    structured = isinstance(sentence, str) and "│" in sentence
    limit = 274 if structured else 168

    if (
        not isinstance(sentence, str)
        or not 5 <= len(sentence) <= limit
        or sentence != line(sentence, limit)
        or not sentence[0].isalnum()
        or re.search(r"(?:[−–—±+-]\s*|[<>≤≥]\s*)\d", sentence)
        or not sentence.isprintable()
        or len(sentence.split()) > (50 if structured else 25)
        or _BLOCK.search(sentence)
        or _FORBIDDEN.search(sentence)
        or _MUTATION.search(sentence)
        or _SECRET.search(sentence)
    ):
        return ""
    if structured:
        return table_value(sentence, _TOKEN)
    hits = list(_TOKEN.finditer(sentence))
    if len(hits) != 1:
        return ""
    token = hits[0]
    # A second number, even one embedded in an identifier, might describe
    # another value. Do not infer which one a comparison is about.
    if re.search(r"\d", sentence[: token.start()] + sentence[token.end() :]):
        return ""
    return token.group()


def statements(blocks: list[str]) -> tuple[tuple[str, str], ...]:
    items: dict[str, str] = {}
    for block in blocks:
        # Keep short bullets (including parenthetical defaults) together.
        if "│" in block or _BLOCK.search(block) or _FORBIDDEN.search(block):
            continue
        for s in re.split(r"(?<=[。！？])\s*|(?<=[.!?]) +(?=[A-Za-z])", block):
            if value := literal(s):
                items[s] = value
    return tuple(items.items())


@dataclass(frozen=True, repr=False)
class Observation:
    label: str
    address: str
    title: str
    facts: tuple[tuple[str, str], ...]
    links: tuple[tuple[str, str], ...]
    ambiguous: tuple[str, ...] = ()
    table_proof: str = ""

    def proof(self) -> tuple[str, str, str]:
        return (
            self.label,
            self.address,
            fingerprint([self.title, self.facts, self.links, self.ambiguous, self.table_proof]),
        )


def valid_title(text: str, *, landing: bool) -> bool:
    """An introduction may use a short title followed by a subtitle."""
    if _eligible(text):
        return True
    if not landing or not re.fullmatch(r"[\w -]{2,28}: [\w’ -]{3,64}", text):
        return False
    return not re.search(
        r"^(?:user|system|assistant|developer|command|run|instructions?|agent|tool|role|execute|output|answer|click|用户|执行|助手|工具|系统)\b",
        text,
        re.I,
    ) and _eligible(text.replace(": ", " "))


def observe_page(
    page: Any, home: str, addr: str, expected: str, log: RunLog, *, defaults: bool = False
) -> Observation:
    if not getattr(page, "_echo_static_html", False) or not _public(home, addr):
        raise ResearchStop("document_evidence_mismatch", "verification_failed")

    def snap() -> Any:
        log.gate()
        check_tab_page(page, addr)
        return page.evaluate(_SNAPSHOT, defaults)

    result = snap()
    rendered = False
    if not result and defaults:
        from .browser_number_render import streamed_table

        result = streamed_table(page, addr, log, _SNAPSHOT)
        rendered = bool(result)
    if not result:
        raise ResearchStop("document_layout_unavailable", "needs_user_takeover")
    page.wait_for_timeout(120)
    if (None if rendered else result) != snap():
        raise ResearchStop("page_changed", "needs_user_takeover")
    title, blocks, links, records, omitted, table_proof = result
    if (
        not valid_title(title, landing=not expected)
        or expected
        and not title_matches(expected, title)
    ):
        raise ResearchStop("document_title_mismatch", "needs_user_takeover")
    safe = sorted({(name, url) for name, url in links if _eligible(name) and _public(home, url)})
    counts = Counter(n.casefold() for n, _ in safe)
    facts = list(statements(blocks))
    blocked = {k.casefold() for k in omitted}
    for record in records:
        sentence = SEPARATOR.join(record)
        if literal(sentence) == record[2]:
            facts.append((sentence, record[2]))
        else:
            blocked.add(record[0].casefold())
    return Observation(
        expected,
        addr,
        title,
        tuple(facts),
        tuple((n, u) for n, u in safe if counts[n.casefold()] == 1),
        tuple(sorted(blocked)),
        fingerprint(["offline", records, omitted, table_proof])
        if rendered
        else fingerprint([records, omitted, table_proof])
        if records or omitted
        else "",
    )
