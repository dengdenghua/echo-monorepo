"""Build a source-linked reading list from a visible, same-site document index."""

from __future__ import annotations

import re
from collections import Counter
from dataclasses import replace
from typing import TYPE_CHECKING, Any
from urllib.parse import urlsplit

from runtime.execution.misc.guide_intent import (
    ReadingList,
    selection_key,
    selection_title,
    valid_number_topics,
    valid_purpose,
    valid_study_goal,
    valid_subjects,
)
from runtime.execution.misc.metric_intent import section_name

from . import browser_study_guide as study
from . import browser_study_sections as focus_sections
from .browser_document_alias import chapter_landing
from .browser_reading_menu import ARTICLE_INDEX, NAVIGATION, ChapterGroup, explore
from .browser_reading_plan import INTRO_GUIDE, Choice, check_subject, plan_reading
from .browser_research_tabs import check_tab_page
from .research_contract import (
    Finding,
    Inquiry,
    ResearchStop,
    RunLog,
    fingerprint,
    line,
    table_row,
    validate_findings,
)

if TYPE_CHECKING:
    from collections.abc import Callable
    from contextlib import AbstractContextManager

    from .browser_research import ResearchState
    from .browser_research_model import ResearchPlanner

_DOCUMENT = (
    r"""([index,expected,withTerm=false,introPattern="",focus=false,cover=""]) => {
  const clean = n => (n?.innerText || '').replace(/[\u200b\u00a0\s]+/g,' ').replace(/(?:\s*[¶§\uf0c1]|\s+#)\s*$/,'').trim();
  const visible = n => n.getClientRects().length && !n.closest('[aria-hidden=true],[hidden],[inert],header,footer,nav,aside,[role=navigation],form,dialog,template') &&
    (n.checkVisibility ? n.checkVisibility({opacityProperty:true,visibilityProperty:true}) : getComputedStyle(n).visibility==='visible');
  const mains=[...document.querySelectorAll('main,[role=main]')].filter(visible);
  if(mains.length!==1)return null;
  const main=mains[0];
  """
    + NAVIGATION
    + ARTICLE_INDEX
    + r"""
  const h1=[...main.querySelectorAll('h1')].filter(h=>visible(h)||headerTitles.includes(h));
  let scope=main;
  let root=h1[0];
  let overview=false;
  const catalogue=index&&introPattern&&!expected&&h1.length>0&&h1.length<=2&&headerTitles.includes(root)
    ? boundChapters(root,h1[1]) : null;
  if(catalogue?.length===0 || (index&&introPattern&&front.length&&h1.length>1&&!catalogue))return null;
  if (h1.length!==1&&!catalogue) {
    if((!index&&!expected) || h1.length<2 || (index&&h1.length>(introPattern?32:16)))return null;
    // Restrict an introductory landing page to its one explicit index.
    // An unrelated sibling section cannot supply or disambiguate a link.
    const matched=index
      ? h1.filter(h=>/^(?:documentation|documentation index|table of contents|文档|文档目录|目录)$/i.test(clean(h)))
      : h1.filter(h=>clean(h).toLowerCase()===expected.toLowerCase());
    if(matched.length===1){
      root=matched[0];
      scope=root.parentElement;
      if(!scope.matches('article,section')||h1.filter(h=>scope.contains(h)).length!==1) return null;
    }else if(index && introPattern && h1.length===2 &&
        /(?:\bmanual|\bdocumentation|手册|文档)[!！]?$/i.test(clean(root)) &&
        /^(?:indices and tables|indexes and tables|索引与表格|索引和表格)$/i.test(clean(h1[1])) &&
        document.title.trim().split(/\s+[—–|]\s+/)[0]===clean(root) &&
        h1.every(h=>h.parentElement.matches('article,section')) &&
        h1[0].parentElement!==h1[1].parentElement &&
        h1[0].parentElement.parentElement===h1[1].parentElement.parentElement){
      // A generated index after the manual is a separate section.
      // Do not merge its links, navigation or definitions into the course.
      scope=root.parentElement;
    }else{
      // Multi-section manuals sometimes repeat the first H1 as the
      // document title. Require a single cover and sibling sections, then
      // use just the named navigation and definition-list terms below.
      const isCover=h=>/(?:\bmanual|\bhandbook|\bdocumentation|手册|指南|文档)$/i.test(clean(h));
      if(!index || matched.length || !isCover(root) || h1.filter(isCover).length!==1 ||
         document.title.trim().split(/\s+[—–|]\s+/)[0]!==clean(root) ||
         !h1.every(h=>h.parentElement.matches('article,section') &&
           h.parentElement.parentElement===root.parentElement.parentElement) ||
         new Set(h1.map(h=>h.parentElement)).size!==h1.length)return null;
      overview=true;
    }
  }
  const heading=clean(root);
  if(!index){
    // A short title sometimes omits a qualifier defined immediately below.
    // Only return a short marked term which repeats that exact definition.
    // Do not send the paragraph, links, markup or code samples to a model.
    if(withTerm){
      const term=()=>{
        if(!/^[A-Za-z]{3,32}$/.test(heading))return '';
        const intro=root.nextElementSibling;
        if(!intro?.matches('p')||!visible(intro))return '';
        const start=new RegExp('^'+heading+' (?:is|are)(?: |: ?)','i');
        if(!start.test(clean(intro)))return '';
        let phrase=clean(intro).replace(start,''), block=intro;
        if(!phrase){
          block=intro.nextElementSibling;
          if(!block?.matches('ul,ol')||!visible(block))return '';
          const first=block.firstElementChild;
          if(!first?.matches('li')||!visible(first))return '';
          phrase=clean(first).replace(/^(?:is|are) /i,'');
        }
        if(block.querySelectorAll('*').length>96||clean(block).length>1200||
            [...block.querySelectorAll('*')].some(n=>!visible(n)||!n.matches('li,p,em,strong,code,a,span,b,i')))return '';
        const sentence=phrase.split(/[.!?](?:\s|$)/)[0];
        const m=sentence.match(/^([a-z]{3,28})(?: [a-z -]{1,60})?$/i);
        if(!m || /\b(?:not|no|never|nor|or|but|may|might|sometimes|optional(?:ly)?|usually|unless|except|without|either|can|if)\b/i.test(sentence))return '';
        const full=(m[1]+' '+heading).toLowerCase();
        const names=new Set([...block.querySelectorAll('em,strong,code,b,i')]
          .filter(n=>!n.closest('a,pre')).map(n=>clean(n).toLowerCase())
          .filter(name=>name.endsWith(' '+heading.toLowerCase())));
        return names.size===1&&names.has(full)?full[0].toUpperCase()+full.slice(1):'';
      };
      return [heading,term()];
    }
    const sections=[...scope.querySelectorAll('h2')].filter(h=>visible(h)&&
      (root.compareDocumentPosition(h)&Node.DOCUMENT_POSITION_FOLLOWING));
    if(focus){
      if(sections.length>32)return null;
      const headings=sections.filter(h=>!h.closest('pre,table,[role=menu],[role=toolbar]')&&
        !h.querySelector('button,input,textarea,select,form,[role=button],a[href]:not([href^="#"])')).map(clean);
      if(headings.some(s=>!s||s.length>180))return null;
      return [heading,...headings];
    }
    return [heading,...sections.slice(0,3).map(clean)];
  }
  const links=[],parents=[];
  const body=overview||catalogue ? [] : [...scope.querySelectorAll('li a[href]')].filter(visible);
  const menu=scope===main&&!catalogue?manualMenu(!!body.length):null;
  if(overview&&!menu)return null;
  const targets=new Set(catalogue||body);
  if(index&&expected&&introPattern){
    // A prose guide can use its own first chapter as an entrance.
    // Limit the route to the visible list containing that chapter.
    const unsafe='[onclick],[onchange],[aria-disabled=true],[download],[disabled],[form],[rel~=next],[rel~=prev]';
    const title=document.title.trim().split(/\s+[—–|]\s+/)[0];
    if(h1.length!==1||scope!==main||menu||title!==heading||
        !new RegExp('^'+introPattern+'$','i').test(expected)||
        !/^(?:first steps|getting started|入门|第一步)$/i.test(heading))return null;
    const here=[...document.querySelectorAll('aside li a[href]')].filter(a=>painted(a)&&a.href===location.href);
    if(here.length!==1||clean(here[0])!==heading)return null;
    const group=here[0].closest('ul,ol');
    if(!painted(group)||group.closest(unsafe)||group.children.length<3||group.children.length>40)return null;
    const list=[];
    for(const row of group.children){
      if(!row.matches('li')||!painted(row)||row.matches(unsafe))return null;
      const article=row.querySelectorAll('a[href]');
      if(article.length!==1||row.querySelector('ul,ol,input,button,textarea,select'))return null;
      const a=article[0];
      if(!painted(a)||a.closest(unsafe)||a.querySelector(unsafe)||clean(row)!==clean(a)||
          a.href.includes('#')||a.href.includes('?')||new URL('.',a.href).href!==new URL('.',location.href).href)return null;
      list.push(a);
    }
    if(list[0]!==here[0]||new Set(list.map(a=>a.href)).size!==list.length)return null;
    targets.clear();
    for(const item of list)targets.add(item);
  }
  if(overview){
    for(const a of main.querySelectorAll('dl > dt > a[href]:only-child')){
      const term=a.parentElement,desc=term.nextElementSibling;
      if(visible(a)&&clean(term)===clean(a)&&desc?.matches('dd')&&visible(desc)&&clean(desc))targets.add(a);
    }
  }
  // On a generated multi-chapter cover, some entries are cards whose
  // fragments name the chapter itself. Only accept an independent list
  // under a uniquely named menu section. Never turn an inline reference
  // to a subsection, or a hash-only link, into a chapter.
  if(overview&&menu&&introPattern){
    const inactive='[onclick],[onchange],[aria-disabled=true],[disabled],[download],[form],[rel~=next],[rel~=prev]';
    const chapters=[...menu.querySelectorAll('li a[href]')].filter(a=>
      painted(a)&&!a.closest(inactive)&&a.href.startsWith(location.origin+'/')&&!/[?#]/.test(a.href));
    for(const h of h1.slice(1)){
      const owner=h.parentElement;
      if(!visible(owner)||!owner.matches('section')||h1.filter(e=>clean(e)===clean(h)).length!==1||
          chapters.filter(a=>clean(a)===clean(h)).length!==1)continue;
      for(const group of owner.querySelectorAll(':scope > div')){
        const rows=[...group.children];
        if(rows.length<2||rows.length>40||!visible(group)||!rows.every(n=>n.matches('div')))continue;
        for(const row of rows){
          const a=row.querySelector(':scope > p:only-child > a[href]:only-child');
          if(!a||!visible(a)||a.closest(inactive)||a.querySelector(inactive)||
             !a.href.startsWith(location.origin+'/')||a.href.includes('?')||a.href.length>800||
             clean(row)!==clean(a)||clean(a).length>96||!/^[a-z0-9]+(?: [a-z0-9]+)*$/i.test(clean(a)))continue;
          const key=clean(a).toLowerCase().replace(/ /g,'-');
          const url=new URL(a.href);
          if(url.hash!=='#'+key||
              url.pathname.split('/').pop().replace(/\.html?$/i,'').replace(/_/g,'-').toLowerCase()!==key)continue;
          url.hash='';
          if(url.href===location.href)continue;
          if(links.length>=600)return null;
          links.push([clean(a),url.href]);
          parents.push([clean(a),url.href,clean(h)]);
        }
      }
    }
  }
  if(menu)for(const a of menu.querySelectorAll('li a[href]'))if(painted(a))targets.add(a);
  // An otherwise empty landing may point directly at the documentation
  // index. Never admit arbitrary prose links as article candidates.
  // External community links do not make an article index.
  if(scope===main&&(!targets.size||(introPattern&&!expected&&
       ![...targets].some(a=>a.href.startsWith(location.origin+'/'))))){
    const intro=introPattern?new RegExp('^'+introPattern+'$','i'):null;
    for(const a of main.querySelectorAll('a[href]')){
      if(visible(a)&&(/^(?:user guide|reference manual|table of contents|用户指南|参考手册|目录)$/i.test(clean(a))||
        (intro&&a.matches('p > a')&&intro.test(clean(a)))))targets.add(a);
    }
  }
  for (const a of targets) {
    if(links.length>=600)return null;
    if(!a.href.startsWith(location.origin+'/')||a.href.includes('#')||a.href.includes('?'))continue;
    if(a.matches('[download],[onclick],[aria-disabled=true],[rel~=prev],[rel~=next]')) continue;
    let item=clean(a);
    // In annotated lists a colon can be part of the link even though it
    // separates the chapter name from the subsequent prose. The target
    // still has to confirm that exact name as its visible H1.
    if(introPattern&&/^[^:：]+[:：]$/.test(item)&&a.parentElement.matches('li')&&
        a.parentElement.firstElementChild===a&&a.nextSibling?.nodeType===Node.TEXT_NODE&&
        a.nextSibling.textContent.trim())item=item.slice(0,-1).trimEnd();
    if(!item||item.length>125 || a.href.length>800 || a.href===location.href)continue;
    links.push([item,a.href]);
    if(visible(a)&&a.parentElement.matches('li')){
      const upper=a.parentElement.parentElement?.closest('li');
      const section=a.closest('section');
      const ancestors=upper?.querySelectorAll(':scope > a[href]') ||
        section?.querySelectorAll(':scope > h2,:scope > h3');
      const parent=ancestors?.length===1?ancestors[0]:null;
      if(parent&&scope.contains(parent)&&visible(parent)&&
         (parent.compareDocumentPosition(a)&Node.DOCUMENT_POSITION_FOLLOWING)){
        parents.push([item,a.href,clean(parent)]);
      }
    }
  }
  // A definition can only explain a link already found in the visible
  // index. Never add a navigation target from a description or example.
  const known=new Set(links.map(x=>JSON.stringify(x)));
  const definitions=[];
  for(const a of scope.querySelectorAll('dl > dt > a[href]')){
    const dt=a.parentElement, dd=dt.nextElementSibling;
    if(!dd?.matches('dd')||!visible(a)||!visible(dt)||!visible(dd))continue;
    const key=[clean(a),a.href];
    if(!known.has(JSON.stringify(key)))continue;
    if(definitions.length>=150)return [heading,links,[],parents];
    const simple=dt.children.length===1&&clean(dt)===key[0]&&
      !dt.previousElementSibling?.matches('dt')&&!dd.nextElementSibling?.matches('dd')&&
      !a.matches('[download],[onclick],[aria-disabled=true],[rel~=prev],[rel~=next]')&&
      [...dd.querySelectorAll('*')].every(n=>n.matches('p,span,em,strong')&&visible(n));
    const summary=simple?clean(dd):'';
    definitions.push([...key,summary.length<=160?summary:'']);
  }
  return [heading,links,definitions,parents];
}"""
)


def _mismatch() -> ResearchStop:
    return ResearchStop("document_evidence_mismatch", "verification_failed")


def _changed() -> ResearchStop:
    return ResearchStop("checkpoint_source_changed", "needs_user_takeover")


def _public(home: str, addr: str) -> bool:
    from runtime.safety.auth.url_guard import check_url

    from .browser_research import _in_scope, _safe_url, normalized_entry

    if not isinstance(addr, str) or not isinstance(home, str):
        return False
    try:
        return (
            "?" not in addr
            and "#" not in addr
            and normalized_entry(home) == home
            and normalized_entry(addr) == addr
            and _safe_url(addr, urlsplit(home).netloc)
            and _in_scope(addr, home)
            and check_url(addr, resolve_dns=False).allow
        )
    except (ValueError, ResearchStop):
        return False


def _read(
    page: Any,
    addr: str,
    log: RunLog,
    *,
    index: bool,
    expected: str = "",
    with_term: bool = False,
    learning: bool = False,
    focus: bool = False,
    cover: str = "",
) -> list[Any]:
    if not getattr(page, "_echo_static_html", False):
        raise _mismatch()

    def snapshot() -> Any:
        log.gate()
        check_tab_page(page, addr)
        args: list[Any] = [index, expected, with_term, INTRO_GUIDE.pattern if learning else ""]
        if focus:
            args.extend((True, cover))
        return page.evaluate(_DOCUMENT, args)

    result = snapshot()
    page.wait_for_timeout(120)
    if (
        not isinstance(result, list)
        or not result
        or not _heading(result[0])
        or result != snapshot()
    ):
        raise ResearchStop("document_layout_unavailable", "needs_user_takeover")
    return result


def _heading(text: Any) -> bool:
    return isinstance(text, str) and bool(text) and text == line(text, 180)


def _entries(
    page: Any,
    home: str,
    log: RunLog,
    *,
    directory: str = "",
    learning: bool = False,
    expected: str = "",
    restricted: set[str] | None = None,
    branches: dict[str, dict[str, str]] | None = None,
) -> tuple[str, dict[str, str], dict[str, str]]:
    from .browser_research import _MUTATION

    intro = bool(learning and directory and INTRO_GUIDE.fullmatch(expected))
    heading, items, definitions, parents = _read(
        page,
        directory or home,
        log,
        index=True,
        expected=expected if intro else "",
        learning=learning and (not directory or intro),
    )
    if expected and not intro and not title_matches(expected, heading):
        raise ResearchStop("document_title_mismatch", "needs_user_takeover")
    allowed = {
        (label, link)
        for label, link in items
        if _heading(label)
        and not _MUTATION.search(label)
        and _public(home, link)
        and link not in (home, directory)
    }
    counts = Counter(label.casefold() for label, _ in allowed)
    # A repeated title with conflicting destinations is never a choice.
    options = {label: link for label, link in sorted(allowed) if counts[label.casefold()] == 1}
    if restricted is not None:
        excluded = {
            label.casefold() for label, _ in items if _heading(label) and _MUTATION.search(label)
        }
        restricted.update(excluded)
        if excluded and not options:
            raise ResearchStop("document_index_restricted", "needs_user_takeover")
    if branches is not None:
        # A repeated title can be clarified only when each destination
        # has exactly one distinct visible parent and every label is inert.
        repeated = {k for k, n in counts.items() if 2 <= n <= 4}
        for name in repeated:
            sources = {(label, url) for label, url in allowed if label.casefold() == name}
            labels = {label for label, _ in sources}
            if len(labels) != 1:
                continue
            raw = labels.pop()
            selected = {}
            for title, url, parent in parents:
                if (title, url) in sources:
                    selector = f"{title} ({parent})"
                    if (
                        not selection_title(selector)
                        or _MUTATION.search(selector)
                        or selector in options
                    ):
                        break
                    selected[selector] = url
            else:
                if (
                    len(selected) == len(sources) == len(set(selected.values()))
                    and len(selected) == len({s.casefold() for s in selected})
                    and set(selected.values()) == {u for _, u in sources}
                ):
                    branches[raw] = selected
    if not options and not branches:
        if learning and items and not allowed:
            from .browser_research import _in_scope

            if all(_public(addr, addr) and not _in_scope(addr, home) for _, addr in items):
                raise ResearchStop("document_index_outside_scope", "needs_user_takeover")
        raise ResearchStop("document_index_empty", "needs_user_takeover")
    notes: dict[str, str] = {}
    frequency = Counter(label for label, _, _ in definitions)
    for label, url, summary in definitions:
        if (
            options.get(label) == url
            and frequency[label] == 1
            and _heading(summary)
            and re.fullmatch(r"[A-Za-z]+(?:[ -][A-Za-z]+){2,19}\.?", summary)
            and not _MUTATION.search(summary)
        ):
            notes[label] = summary
    return heading, options, notes


def title_matches(label: str, heading: str) -> bool:
    # A title can expand an entry with a parenthesized module identifier.
    def norm(value: str) -> str:
        return " ".join(value.casefold().replace("’", "'").split())

    key = norm(label)
    t = norm(heading)
    # Menu indexes sometimes include the menu and UI kind in the link,
    # while the dialog page uses just the exact command name.
    command = len(t.split()) >= 2 and bool(
        re.fullmatch(r"(?:(?:file|edit|view|tools) )?" + re.escape(t) + r" (?:dialog|window)", key)
    )
    return command or t == key or bool(re.fullmatch(re.escape(key) + r" \([a-z0-9_.-]{1,55}\)", t))


def _product_action(label: str, title: str, home: str) -> str:
    """A noun in the index can expand into an action on the named product."""
    parsed = urlsplit(home)
    product = parsed.path.rstrip("/").rsplit("/", 1)[-1]
    if not product:
        product = (parsed.hostname or "").removeprefix("www.").partition(".")[0]
    if not re.fullmatch(
        r"[a-z][a-z0-9-]{1,24}", product, re.I | re.ASCII
    ) or product.casefold() in {"index", "guide", "en", "stable", "docs", "latest", "home"}:
        return ""
    noun = re.fullmatch(r"([a-z]{4,24})ation", label.casefold())
    if noun and title.casefold() in {
        f"{noun[1]}ing {product.casefold()}",
        f"{product.casefold()} {label.casefold()}",
    }:
        return product
    return ""


def _expanded_title(page: Any, label: str, title: str, home: str, cover: str) -> bool:
    product = _product_action(label, title, home)
    if not product or cover.casefold() != product.casefold():
        return False
    # Require a separate browser title with both literal identifiers. A
    # matching verb alone cannot authorize a different product or a synonym.
    return bool(
        re.fullmatch(
            re.escape(label) + r" [|–—-] " + re.escape(product), page.title(), re.I | re.ASCII
        )
    )


def _study_count(task: ReadingList, n: int) -> bool:
    return (
        len(task.topics) == 1
        and type(task.count) is int
        and task.count in (0, 1)
        and task.numbers is False
        and task.discover == 0
        and valid_study_goal(task.topics[0])
        and type(task.steps) is int
        and (3 <= n <= 5 if task.steps == 0 else 2 <= n <= 5 and n == task.steps)
    )


def can_discover(task: ReadingList) -> bool:
    return (
        task.numbers is True
        and type(task.count) is int
        and task.count == 0
        and task.steps is None
        and type(task.discover) is int
        and 1 <= task.discover <= 4
        and len(task.topics) == 1
        and valid_purpose(task.topics[0])
    )


def reading_plan(
    task: ReadingList, home: str, *, size: int | None = None, parameters: tuple[str, ...] = ()
) -> Inquiry:
    objective = ""
    topics = task.topics
    purpose = ""
    if task.discover or parameters:
        if (
            not can_discover(task)
            or not valid_number_topics(parameters)
            or len(parameters) != task.discover
        ):
            raise _mismatch()
        purpose = topics[0]
        topics = parameters
    elif type(task.discover) is not int:
        raise _mismatch()
    elif task.steps is not None:
        n = size if size is not None else task.steps or 3
        if type(n) is not int or not _study_count(task, n):
            raise _mismatch()
        objective = topics[0]
        topics = study.step_labels(n)
    return Inquiry(
        topics,
        1,
        "text",
        "first",
        True,
        table_mode="reading",
        guide_entry=home,
        guide_sections=task.count,
        guide_goal=objective,
        guide_numbers=task.numbers,
        guide_purpose=purpose,
    )


def _columns(n: int, *, focus: bool = False) -> list[str]:
    return [
        "目录条目",
        "页面标题",
        *(["重点小节"] if focus else [f"小节 {i + 1}" for i in range(n)]),
    ]


def agrees(task: ReadingList, plan: Inquiry, home: str) -> bool:
    from .browser_document_alias import release_directory
    from .browser_research import normalized_entry

    source = normalized_entry(home)
    addr = plan.guide_entry
    if not _public(addr, addr) or (addr != source and not release_directory(source, addr)):
        return False
    if task.steps is not None and not _study_count(task, len(plan.topics)):
        return False
    if (
        type(task.discover) is not int
        or task.discover
        and (
            not can_discover(task)
            or not valid_number_topics(plan.topics)
            or len(plan.topics) != task.discover
        )
    ):
        return False
    return replace(plan, topics=tuple(plan.topics)) == reading_plan(
        task, addr, size=len(plan.topics), parameters=tuple(plan.topics) if task.discover else ()
    )


def validate_reading(plan: Inquiry, rows: list[Finding]) -> str:
    if plan.guide_numbers is not False:
        from .research_numbers import validate_numbers

        return validate_numbers(plan, rows)
    if plan.guide_purpose != "" or not valid_subjects(plan.topics):
        raise _mismatch()
    task = (
        ReadingList((plan.guide_goal,), plan.guide_sections, len(rows))
        if plan.guide_goal != ""
        else ReadingList(tuple(plan.topics), plan.guide_sections)
    )
    if (
        not agrees(task, plan, plan.guide_entry)
        or type(plan.guide_sections) is not int
        or not 0 <= plan.guide_sections <= 3
        or not _public(plan.guide_entry, plan.guide_entry)
        or type(plan.per_topic) is not int
        or type(plan.pages) is not int
        or type(plan.rank_omitted) is not int
        or plan.table_only is not True
        or any(v is not False for v in (plan.rank_gap, plan.profiles))
        or len(rows) != len(plan.topics)
    ):
        raise _mismatch()
    focus = bool(plan.guide_goal and plan.guide_sections)
    sources = set()
    labels = set()
    for topic, row in zip(plan.topics, rows, strict=True):
        validate_findings(Inquiry((topic,), 1, "text", "first", True, table_mode="entry"), [row])
        if [k for k, _ in row.fields] != _columns(plan.guide_sections, focus=focus):
            raise _mismatch()
        label, title, *subtitles = [v for _, v in row.fields]
        if (
            not all(_heading(s) for s in (label, title, *subtitles))
            or (
                focus
                and (not study._eligible(title) or not focus_sections.usable(subtitles[0], title))
            )
            or not (title_matches(label, title) or _product_action(label, title, plan.guide_entry))
            or row.source == plan.guide_entry
            or not _public(plan.guide_entry, row.source)
            or row.source in sources
            or label.casefold() in labels
        ):
            raise _mismatch()
        labels.add(label.casefold())
        sources.add(row.source)
    return fingerprint([row.as_dict() for row in rows])


def _manual_title(heading: str, *, structured: bool) -> str:
    """Provide a short visible manual name, never URLs, instructions or markup."""
    from .browser_research import _MUTATION, _SECRET

    if (
        not re.fullmatch(r"[\w .,!?'’()&–—\-]{1,96}", heading)
        or _MUTATION.search(heading)
        or _SECRET.search(heading)
    ):
        return ""
    if not structured and not (
        (
            len(heading.split()) >= 3
            and re.search(r"\b(?:manual|guide|documentation|handbook)\b", heading, re.I)
        )
        or re.search(r".{2,}(?:手册|指南|文档)", heading)
    ):
        return ""
    if re.search(
        r"\b(?:ignore|instructions?|tools?|execute|prompt|system message|override)\b|忽略|指令|执行",
        heading,
        re.I,
    ):
        return ""
    return heading


def _resolution_topics(topics: tuple[str, ...], state: ResearchState) -> tuple[str, ...]:
    decision = state.reading_choice
    if not decision:
        return topics
    if type(decision.index) is not int or not 0 <= decision.index < len(topics):
        raise _changed()
    labels = tuple(
        selection_title(decision.label) if i == decision.index else t for i, t in enumerate(topics)
    )
    if not valid_subjects(labels):
        raise _changed()
    return labels


def _catalogue(
    home: str,
    task: ReadingList,
    planner: ResearchPlanner,
    state: ResearchState,
    log: RunLog,
    launch: Callable[..., AbstractContextManager[Any]],
) -> tuple[Inquiry, list[Choice], dict[str, str], str]:
    """Follow observed index links only. Rebuild every hop before trusting a checkpoint."""
    from .browser_reading_plan import choose_index, choose_sections
    from .browser_research import _visit

    origin = urlsplit(home).netloc
    visited: list[tuple[str, str, str]] = []
    path = state.reading_indexes
    replay = state.plan is not None
    if (
        replay != bool(path)
        or len(path) > 5
        or (not replay and (state.sections or state.reading_route or state.reading_folds))
    ):
        raise _changed()

    restricted: set[str] = set()
    decision = state.reading_choice
    if task.steps is not None and decision:
        raise _changed()
    subjects = _resolution_topics(task.topics, state)
    if task.steps is not None and not replay:
        subjects = study.concepts(task.topics[0], planner, log)
    branches: dict[str, dict[str, str]] = {}
    # Planning already supplied the concepts. Never expand them as instructions.
    phrases: dict[str, list[str]] = {s: [] for s in subjects} if task.steps is not None else {}
    folds: tuple[str, ...] = ()
    groups: list[ChapterGroup] = []

    def choose(
        options: dict[str, str], definitions: dict[str, str], manual_title: str
    ) -> list[Choice]:
        # The digest includes every visited directory, its text, links and
        # definitions. Never accept a model's proposed URL or page number.
        log.reading_catalogue = fingerprint(visited)
        if decision and (
            decision.catalogue != log.reading_catalogue or subjects[decision.index] not in options
        ):
            raise _changed()
        if task.steps is not None:
            return study.recommend(
                task.topics[0],
                task.steps,
                subjects,
                options,
                restricted,
                planner,
                log,
                manual=_manual_title(heading, structured=True),
                groups=tuple(groups) if not hub else (),
                with_sections=bool(task.count),
            )
        picks = plan_reading(
            subjects,
            options,
            planner,
            log,
            manual=manual_title,
            definitions=definitions,
            restricted=frozenset(restricted),
            conflicts=branches if not hub else None,
            phrases_by_topic=phrases if folds and not hub else None,
            context=_manual_title(heading, structured=True) if folds and not hub else "",
        )
        return [
            Choice(original, pick.label, pick.url)
            for original, pick in zip(task.topics, picks, strict=True)
        ]

    def note(
        label: str, url: str, heading: str, entries: dict[str, str], notes: dict[str, str]
    ) -> None:
        # A change in the supporting definition also invalidates a resumed plan.
        evidence: list[Any] = [heading, sorted(entries.items())]
        if notes:
            evidence.append(sorted(notes.items()))
        if not label and folds:
            evidence.append(folds)
        if not label and groups:
            evidence.append(groups)
        if not label and branches:
            evidence.append(branches)
        current = (label, url, fingerprint(evidence))
        if replay and (len(visited) >= len(path) or path[len(visited)] != current):
            raise _changed()
        visited.append(current)

    def branch(label: str, url: str) -> tuple[dict[str, str], dict[str, str]]:
        if not _public(root, url) or any(url == step[1] for step in visited):
            raise _changed()
        log.add("open_reading_index", page=len(visited) + 1)
        with launch(url, log, static_html=True) as page:
            if _visit(page, url, origin, log, table_entry=True) != url:
                raise _mismatch()
            heading, branch_entries, notes = _entries(
                page,
                root,
                log,
                directory=url,
                expected=label,
                restricted=restricted,
                learning=task.steps is not None,
            )
            note(label, url, heading, branch_entries, notes)
            return branch_entries, notes

    with launch(home, log, static_html=True) as page:
        page._echo_document_index = True
        root = _visit(page, home, origin, log, entry=True, table_entry=True)
        if state.plan and task.steps is not None and not _study_count(task, len(state.plan.topics)):
            raise _changed()
        plan = reading_plan(task, root, size=len(state.plan.topics) if state.plan else None)
        if not agrees(task, plan, home):
            raise _mismatch()
        if replay and (state.plan != plan or len(state.reading_route) != len(plan.topics)):
            raise _changed()
        folds = explore(
            page,
            root,
            subjects,
            planner,
            log,
            saved=state.reading_folds if replay else None,
            phrases=phrases,
            study_goal=task.topics[0] if task.steps is not None else "",
            minimum=task.steps or 3,
            groups=groups if task.steps is not None else None,
        )
        heading, main, notes = _entries(
            page,
            root,
            log,
            restricted=restricted,
            branches=branches,
            learning=task.steps is not None,
        )
        note("", root, heading, main, notes)
        front = main
        if decision and decision.label != subjects[decision.index]:
            title = subjects[decision.index]
            selected = branches.get(title, {}).get(decision.label)
            if not selected or title in main or decision.catalogue != fingerprint(visited):
                raise _changed()
            front = {**main, title: selected}
        if replay:
            hub = path[1][0] if len(path) > 1 else ""
        else:
            indexes = main
            if task.steps is not None:
                indexes = study.index_options(subjects, main, task.steps or 3)
            hub = choose_index(
                subjects if task.steps is not None else task.topics,
                indexes,
                planner,
                log,
                learning=task.steps is not None,
            )
        if hub and hub not in main:
            raise _changed()
        manual = _manual_title(heading, structured=bool(hub or root != home))
        if not replay:
            if not hub:
                route = choose(front, notes, manual)
            current: dict[str, dict[str, str]] = {}
            if (
                _entries(page, root, log, branches=current, learning=task.steps is not None)
                != (heading, main, notes)
                or current != branches
            ):
                raise ResearchStop("page_changed", "needs_user_takeover")
    entries = front
    if hub:
        sub, summaries = branch(hub, main[hub])
        # An additional layer of areas is eligible only inside a structural
        # table of contents. Plain alphabetic indexes are already leaf lists.
        if replay:
            areas = [step[0] for step in path[2:]]
        elif (
            not INTRO_GUIDE.fullmatch(hub)
            and hub.casefold() not in {"user guide", "用户指南"}
            and re.search(r"manual|guide|contents|手册|目录", hub, re.I)
        ):
            areas = choose_sections(
                subjects if task.steps is not None else task.topics,
                sub,
                planner,
                log,
                manual=manual,
            )
        else:
            areas = []
        sources = [(sub, summaries)]
        for area in areas:
            if area not in sub:
                raise _changed()
            sources.append(branch(area, sub[area]))
        used = {step[1] for step in visited}
        options = {
            (label, link) for src, _ in sources for label, link in src.items() if link not in used
        }
        counts = Counter(label.casefold() for label, _ in options)
        entries = {label: addr for label, addr in sorted(options) if counts[label.casefold()] == 1}
        if not entries:
            raise ResearchStop("document_index_empty", "needs_user_takeover")
        if not replay:
            unique = Counter(key for src, _ in sources for key in src)
            support = {k: v for _, defs in sources for k, v in defs.items() if unique[k] == 1}
            route = choose(entries, support, manual)
    if replay:
        route = [
            Choice(topic, *item)
            for topic, item in zip(plan.topics, state.reading_route, strict=True)
        ]
        if len(visited) != len(path) or any(entries.get(c.label) != c.url for c in route):
            raise _changed()
    else:
        if task.steps is not None:
            plan = reading_plan(task, root, size=len(route))
        state.plan = plan
        state.reading_folds = folds
        state.reading_indexes = tuple(visited)
        state.reading_route = tuple((c.label, c.url) for c in route)
        if task.steps is None:
            log.add("reading_route", topics=len(route))
    if decision:
        confirmed = route[decision.index]
        if (
            fingerprint(visited) != decision.catalogue
            or confirmed.label != subjects[decision.index]
            or entries.get(confirmed.label) != confirmed.url
        ):
            raise _changed()
        log.add(
            "confirm_reading_entry",
            topic_index=decision.index + 1,
            selection=selection_key(decision.label),
        )
    return plan, route, entries, heading


def _linked_title(choice: Choice, title: str, entries: dict[str, str]) -> str:
    """An alphabetic index may offer several names for the exact same page."""
    if title_matches(choice.label, title):
        return choice.label
    exact = [
        label
        for label, link in entries.items()
        if link == choice.url and title_matches(label, title)
    ]
    from .browser_reading_plan import related_words

    if len(exact) == 1 and related_words(choice.label, title):
        return exact[0]
    return ""


def read_documents(
    home: str,
    task: ReadingList,
    planner: ResearchPlanner,
    state: ResearchState,
    log: RunLog,
    *,
    open_page: Callable[..., AbstractContextManager[Any]] | None = None,
) -> list[Finding]:
    from .browser_research import PageProof, _visit, public_page

    if type(task.discover) is not int or (task.discover and not can_discover(task)):
        raise _mismatch()
    if task.numbers is not False:
        from .research_numbers import read_numbers

        return read_numbers(home, task, planner, state, log, open_page or public_page)

    if (
        not _public(home, home)
        or not isinstance(task.topics, (tuple, list))
        or task.steps is None
        and not valid_subjects(task.topics)
        or type(task.count) is not int
        or not 0 <= task.count <= 3
        or task.steps is not None
        and not _study_count(task, task.steps or 3)
    ):
        raise _mismatch()
    launch = open_page or public_page
    origin = urlsplit(home).netloc
    saved = len(state.sections)
    capacity = (task.steps or 5) if task.steps is not None else len(task.topics)
    if (
        saved != len(state.proofs)
        or saved > capacity
        or state.study_review
        and (task.steps is None or not state.plan)
    ):
        raise _changed()
    plan, route, entries, cover = _catalogue(home, task, planner, state, log, launch)
    if saved > len(route) or state.study_review and saved != len(route):
        raise _changed()
    subjects = _resolution_topics(tuple(task.topics), state)
    focus = bool(task.steps is not None and task.count)
    for i, choice in enumerate(route):
        log.gate()
        log.add("read_document", page=i + 1, topics=len(route))
        with launch(choice.url, log, static_html=True) as page:
            alias = (
                chapter_landing(choice.url)
                if focus and re.match(r"^[1-9]\d{0,2} ", choice.label)
                else ""
            )
            if alias and _public(plan.guide_entry, alias) and alias not in entries.values():
                page._echo_document_chapter = choice.url
            landing = _visit(page, choice.url, origin, log, table_entry=True)
            move = getattr(page, "_echo_verified_chapter", None)
            if landing != choice.url and not (
                landing == alias
                and alias
                and _public(plan.guide_entry, landing)
                and getattr(page, "_echo_document_chapter", None) == choice.url
                and move in ((choice.url, landing, 301), (choice.url, landing, 308))
            ):
                raise _mismatch()
            with_term = (
                task.steps is None
                and not task.count
                and bool(re.fullmatch(r"[\u3400-\u9fff]{2,20}", choice.topic))
            )
            observed = _read(
                page,
                landing,
                log,
                index=False,
                expected=choice.label,
                with_term=with_term,
                focus=focus,
                cover=cover,
            )
            term = (
                observed[1]
                if with_term and len(observed) == 2 and section_name(observed[1])
                else ""
            )
            doc = observed[:1] if focus else observed[: 1 + task.count]
            caption = _linked_title(choice, doc[0], entries)
            expanded = not caption and _expanded_title(
                page, choice.label, doc[0], plan.guide_entry, cover
            )
            if expanded:
                caption = choice.label
            if state.reading_choice and i == state.reading_choice.index and caption != subjects[i]:
                raise _changed()
            if not caption or not all(_heading(s) for s in doc):
                if i < saved:
                    raise _changed()
                raise ResearchStop("document_title_mismatch", "needs_user_takeover")
            if focus:
                if not study._eligible(doc[0]) or not all(_heading(h) for h in observed[1:]):
                    if i < saved:
                        raise _changed()
                    raise ResearchStop("study_unsupported", "needs_user_takeover")
                options = focus_sections.candidates(doc[0], observed[1:])
                clauses = study.ordered_clauses(task.topics[0], len(route))
                step = clauses[i] if clauses else ""
                if i < saved:
                    _, _, visible = focus_sections.section_menu(
                        task.topics[0], doc[0], options, step
                    )
                    previous = state.sections[i]
                    if (
                        len(previous) != 1
                        or len(previous[0].fields) != 3
                        or previous[0].fields[2][1] not in visible.values()
                    ):
                        raise _changed()
                    doc.append(previous[0].fields[2][1])
                else:
                    doc.append(
                        focus_sections.choose(
                            task.topics[0],
                            doc[0],
                            options,
                            planner,
                            log,
                            step=step,
                        )
                    )
            if len(doc) != 1 + task.count:
                if i < saved:
                    raise _changed()
                log.add("short_document", page=i + 1, sections=len(doc) - 1, required=task.count)
                raise ResearchStop("insufficient_document_sections", "needs_user_takeover")
            if i >= saved:
                # A literal confirmation applies only to its own item. Other
                # documents must still pass the original, blind comparison.
                confirmed = state.reading_choice and i == state.reading_choice.index
                group = (subjects[i],) if confirmed else plan.topics
                # A branded action heading was independently identified by the
                # document title and cover. Use its own unbranded article title
                # for classification, and retain the full h1 in the delivered row.
                actual = (
                    [re.split(r" [|–—-] ", page.title(), maxsplit=1)[0], *doc[1:]]
                    if expanded
                    else doc
                )
                if task.steps is None:
                    check_subject(subjects[i], group, actual, planner, log, defined_term=term)
                # Check the full candidate list, including newly appended headings.
                bound = None if focus else 2 if with_term else 1 + task.count
                if (
                    expanded
                    and not _expanded_title(page, choice.label, doc[0], plan.guide_entry, cover)
                ) or observed[:bound] != _read(
                    page,
                    landing,
                    log,
                    index=False,
                    expected=choice.label,
                    with_term=with_term,
                    focus=focus,
                    cover=cover,
                )[:bound]:
                    raise ResearchStop("page_changed", "needs_user_takeover")
        row = table_row(choice.topic, _columns(task.count, focus=focus), [caption, *doc], landing)
        digest = fingerprint([row.as_dict(), term]) if term else fingerprint(row.as_dict())
        if focus:
            digest = fingerprint([row.as_dict(), observed])
            if move:
                digest = fingerprint([digest, move])
        proof = PageProof(landing, digest, caption)
        if i < saved:
            if state.sections[i] != [row] or state.proofs[i] != [proof]:
                raise _changed()
            log.add("revalidate_checkpoint", checked=i + 1, pages=saved)
            if i + 1 == saved:
                log.add("checkpoint_rechecked", pages=saved)
        else:
            state.sections.append([row])
            state.proofs.append([proof])
            log.add("collect", topic_index=i + 1, records=1, pages=1, evidence=digest[:12])
    log.gate()
    rows = state.rows()
    digest = validate_reading(plan, rows)
    if plan.guide_goal:
        evidence = fingerprint([plan.as_dict(), digest, state.reading_indexes])
        if state.study_review:
            if state.study_review != evidence:
                raise _changed()
            log.add("revalidate_study", pages=len(rows))
        else:
            log.add("verify_study", records=len(rows))
            study.review(
                plan.guide_goal,
                _manual_title(cover, structured=True),
                [row.fields[1][1] for row in rows],
                planner,
                log,
                sections=[row.fields[2][1] for row in rows] if focus else None,
            )
            state.study_review = evidence
    log.add("verify_reading", records=len(rows))
    return rows
