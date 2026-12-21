"""Resolve short row labels through explicitly permitted, same-origin profile links.

The model can select a bounded action but never proposes URLs, names or scripts.
Only a visible, complete row of a verified ranking can supply an anchor.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any
from urllib.parse import urlsplit

from .browser_research_tabs import VISIBLE_TEXT, check_tab_page
from .research_contract import Finding, Inquiry, ResearchStop, RunLog, fingerprint

if TYPE_CHECKING:
    from .browser_research import ResearchState
    from .browser_research_model import ResearchPlanner

COLUMNS = ("名称原文", "链接文字", "资料页")
MAX_PROFILES = 8


def _stop(code: str = "profile_name_unverified") -> ResearchStop:
    return ResearchStop(code, "needs_user_takeover")


def _personal_name(value: str) -> bool:
    # No identifiers, email addresses, commands, digits or invisible separators.
    return (
        1 < len(value) <= 96
        and value[0].isalpha()
        and value[-1].isalpha()
        and "  " not in value
        and all(c.isalpha() or c in " .-'’·‐‑" for c in value)
    )


def permitted_link(source: str, link: str) -> bool:
    from .browser_research import _safe_url, normalized_entry

    try:
        base = urlsplit(source)
        target = urlsplit(link)
        return bool(
            link != source
            and len(link) <= 360
            and target.netloc == base.netloc
            and not target.query
            and not target.fragment
            and "?" not in link
            and "#" not in link
            and re.fullmatch(r"/[A-Za-z0-9._~-]+(?:/[A-Za-z0-9._~-]+)*/?", target.path)
            and not {
                "edit",
                "actions",
                "subscribe",
                "authorize",
                "admin",
                "settings",
                "share",
                "billing",
                "api",
                "pay",
                "transfer",
                "join",
                "upload",
                "remove",
                "create",
                "save",
                "update",
                "logout",
                "execute",
                "unsubscribe",
            }.intersection(target.path.casefold().split("/"))
            and not {".", ".."}.intersection(target.path.split("/"))
            and normalized_entry(link) == link
            and _safe_url(link, base.netloc.lower())
        )
    except (ResearchStop, ValueError):
        return False


@dataclass(frozen=True)
class Profile:
    original: str
    label: str
    link: str
    name: str

    def check(self, source: str, raw: str) -> None:
        if not (
            self.original == raw
            and len(raw) <= 180
            and (raw == self.label or raw.startswith(self.label + " "))
            and permitted_link(source, self.link)
            and _personal_name(self.label)
            and _personal_name(self.name)
            and " " in self.name
            and (self.name == self.label or self.name.endswith(" " + self.label))
        ):
            raise _stop()


def verify_profiles(profiles: tuple[Profile, ...], originals: list[str], source: str) -> None:
    if not 1 <= len(profiles) == len(originals) <= MAX_PROFILES:
        raise _stop()
    for profile, raw in zip(profiles, originals, strict=True):
        profile.check(source, raw)
    for items in ([p.name.casefold() for p in profiles], [p.link for p in profiles]):
        if len(set(items)) != len(profiles):
            raise _stop("profile_name_ambiguous")


# Compare the complete visible row, not a site-specific class or row number.
# Never read a title attribute, a hidden label, link slug or private identifier.
_BIND = (
    "(arg) => {"
    + VISIBLE_TEXT
    + r"""
  const eq=(xs,ys)=>xs.length===ys.length && xs.every((s,i)=>s===ys[i]);
  const found=[];
  for(const t of document.querySelectorAll("table")){
    if(!visible(t) || t.closest('form,aside,footer,nav,[role=presentation]'))continue;
    const tr=[...t.rows].filter(visible);
    if(tr.length<2 || tr.length>301)continue;
    const cells=r=>[...r.cells].filter(visible);
    const header=cells(tr[0]);
    if(!header.every(c=>c.tagName==="TH" && c.colSpan===1 && c.rowSpan===1) ||
       !eq(header.map(text),arg.head))continue;
    const rows=tr.slice(1).map(cells);
    const anchors=[];
    for(const expected of arg.rows){
      const matches=rows.filter(cs=>eq(cs.map(text),expected));
      if(matches.length!==1) return null;
      const cell=matches[0][arg.column];
      if(!cell || cell.rowSpan!==1 || cell.colSpan!==1 ||
         cell.querySelector('input,select,button,textarea,[contenteditable],iframe,table'))return null;
      const links=[...cell.querySelectorAll('a[href]')].filter(visible);
      if(links.length!==1)return null;
      const a=links[0];
      if(a.matches('[download],[onclick],[ping],[role=button],[aria-disabled=true]') ||
         a.closest('form,[contenteditable]') || a.href.length>360 ||
         a.origin!==location.origin || !text(a) ||
         text(a)!==norm(cell.innerText.trim().split(/\r?\n/)[0]))return null;
      anchors.push([text(a),a.href]);
    }
    found.push(anchors);
  }
  return found.length===1 ? found[0] : null;
}"""
)

_HEADING = (
    "() => {"
    + VISIBLE_TEXT
    + """
  const titles=[...document.querySelectorAll('h1,[role=heading][aria-level="1"]')].filter(visible);
  if(titles.length!==1) return "";
  const node=titles[0];
  if(node.closest('nav,aside,form,footer') || node.querySelector('input,button,textarea,select,iframe,[contenteditable]'))return "";
  let title=text(node);
  // Require a separate visible badge and a title confirming the remaining
  // spelling. The tab title alone cannot supply or expand a name.
  const first=node.firstElementChild;
  let numbered=false;
  if(first && visible(first) && /^#?[0-9]{1,3}$/.test(text(first)) &&
     title.startsWith(text(first)+" ")){
    title=title.slice(text(first).length+1);
    numbered=true;
  }
  const transform=getComputedStyle(node).textTransform;
  if(numbered || transform==="uppercase" || transform==="lowercase"){
    const tab=norm(document.title.split(/:| [|–—-] /,1)[0]);
    const painted=transform==="uppercase" ? tab.toUpperCase() :
        transform==="lowercase" ? tab.toLowerCase() : tab;
    if(!tab || painted!==title)return "";
    title=tab;
  }
  return title.length<=96 ? title : "";
}"""
)


def linked_rows(
    page: Any, plan: Inquiry, rows: list[Finding], log: RunLog, *, personal: bool
) -> tuple[tuple[str, str, str], ...]:
    """Bind links to entire visible rows before visiting any one of them."""
    source = rows[0].source
    columns = [h for h, _ in rows[0].fields]
    if columns.count(plan.topics[0]) != 1 or any(
        [h for h, _ in row.fields] != columns or row.source != source for row in rows
    ):
        raise _stop("profile_link_unclear")
    index = columns.index(plan.topics[0])
    values = [[v for _, v in row.fields] for row in rows]
    observed: list[list[str]] = []
    for delay in (0, 180):
        if delay:
            page.wait_for_timeout(delay)
        log.gate()
        check_tab_page(page, source)
        current = page.evaluate(_BIND, {"head": columns, "column": index, "rows": values})
        if not isinstance(current, list) or len(current) != len(rows):
            raise _stop("profile_link_unclear")
        if observed and current != observed:
            raise _stop("profile_link_changed")
        observed = current
    check_tab_page(page, source)
    result = []
    for cells, pair in zip(values, observed, strict=True):
        if (
            not isinstance(pair, list)
            or len(pair) != 2
            or not all(isinstance(s, str) for s in pair)
        ):
            raise _stop("profile_link_unclear")
        label, url = pair
        original = cells[index]
        if personal:
            if not _personal_name(label) or not (
                original == label or original.startswith(label + " ")
            ):
                raise _stop("profile_link_unclear")
        elif original != label or not 1 <= len(label) <= 120:
            raise _stop("profile_link_unclear")
        if not permitted_link(source, url):
            raise _stop("profile_link_not_allowed")
        result.append((original, label, url))
    # Two different rows sharing either a displayed surname or a URL
    # require a stronger identifier than this workflow can guarantee.
    if any(len({p[i].casefold() for p in result}) != len(result) for i in (1, 2)):
        raise _stop("profile_name_ambiguous")
    return tuple(result)


def resolve(
    page: Any, state: ResearchState, rows: list[Finding], planner: ResearchPlanner, log: RunLog
) -> tuple[Profile, ...]:
    """A fresh binding and title check is mandatory even when resuming after a file write."""
    from .browser_research import _visit

    plan = state.plan
    if (
        not plan
        or not 1 <= len(rows) == plan.per_topic <= MAX_PROFILES
        or plan.table_mode != "column"
    ):
        raise _stop("comparison_mismatch")
    source = rows[0].source
    if log.comparison_duplicates and any(
        fingerprint(dict(r.fields)[plan.topics[0]].casefold()) in log.comparison_duplicates
        for r in rows
    ):
        raise _stop("metric_entity_not_unique")
    targets = linked_rows(page, plan, rows, log, personal=True)
    if state.profile_links:
        if state.profile_links != targets or len(state.profile_names) > len(targets):
            raise _stop("checkpoint_source_changed")
    else:

        def validate(data: dict[str, Any]) -> None:
            if data.get("stop") is True:
                raise _stop()
            if (
                data != {"next": "verify_profiles", "list": "A", "count": len(targets)}
                or type(data["count"]) is not int
            ):
                raise ValueError("verify_only_the_requested_profiles_in_list_A")

        planner._ask(
            "Select a next action. Both rankings need exact full names. The user permits checking only the chosen names in A using their visible links. "
            "Use the number of selected rows as count. You cannot supply or change any URL. "
            'Example for 3 rows: {"next":"verify_profiles","list":"A","count":3}. If links are missing or ambiguous, return {"stop":true}. JSON only.',
            {"selected_rows": len(rows), "unique_links": len(targets)},
            validate,
            log,
            limit=55,
        )
        state.profile_links = targets
        log.add("plan_profile_checks", records=len(targets))
    origin = urlsplit(source).netloc.lower()
    profiles: list[Profile] = []
    checked = len(state.profile_names)
    for i, (raw, label, url) in enumerate(targets):
        log.gate()
        _visit(page, url, origin, log, table_entry=True)
        previous = ""
        for delay in (0, 210, 330, 580, 780):
            if delay:
                page.wait_for_timeout(delay)
            log.gate()
            check_tab_page(page, url)
            if page.locator(
                'input[type="password"]:visible, input[autocomplete="one-time-code"]:visible'
            ).count():
                raise _stop("manual_input_required")
            title = page.evaluate(_HEADING)
            if title and title == previous:
                break
            previous = title
        else:
            raise _stop()
        check_tab_page(page, url)
        if i < checked and title != state.profile_names[i]:
            raise _stop("checkpoint_source_changed")
        profile = Profile(raw, label, url, title)
        profile.check(source, raw)
        if any(p.name.casefold() == title.casefold() for p in profiles):
            raise _stop("profile_name_ambiguous")
        if i >= checked:
            state.profile_names.append(title)
        profiles.append(profile)
        log.add(
            "recheck_profile" if i < checked else "verify_profile",
            checked=i + 1,
            records=len(targets),
        )
    return tuple(profiles)
