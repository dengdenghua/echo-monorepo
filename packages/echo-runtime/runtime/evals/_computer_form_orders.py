"""Controlled, offline form-order trials for the real isolated browser executor.

A shuffled set of approved labels is common to the baseline and the adaptive
planner. The fixture (never the planner) knows which changes will invalidate
earlier choices. No external page is opened and no request leaves Chromium.
"""

from __future__ import annotations

import html
import json
import random
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from runtime.execution.misc.computer_evidence import form_steps, verified_browser_evidence
from runtime.execution.suckers.browser_form_order import FormOrder
from runtime.execution.suckers.browser_verified_task import _launch, _preflight, _Task

_NORMAL = (
    ("Country", "State", "City"),
    ("Manufacturer", "Model", "Trim"),
    ("Year", "Month", "Day"),
    ("Category", "Subcategory", "Product"),
    ("省份", "城市", "区县"),
    ("品牌", "车型", "配置"),
    ("年", "月", "日"),
    ("校区", "楼栋", "房间"),
)
_TRANSFER = (
    ("Region", "District", "Branch"),
    ("Department", "Team", "Member"),
    ("Building", "Floor", "Room"),
    ("Continent", "Country", "Town"),
    ("国家", "省份", "城市"),
    ("集团", "部门", "员工"),
    ("小区", "楼号", "单元"),
    ("学校", "年级", "班级"),
)
# Kept separate from the two sets used in prompt development. Preserve
# first attempts, including any plausible alternative classifications.
_HOLDOUT = (
    ("Series", "Season", "Episode"),
    ("Company", "Division", "Department"),
    ("University", "Faculty", "Course"),
    ("Drive", "Folder", "File"),
    ("League", "Club", "Player"),
    ("Book", "Chapter", "Page"),
    ("Rail line", "Station", "Platform"),
    ("Warehouse", "Aisle", "Shelf"),
    ("社区", "楼栋", "房号"),
    ("大洲", "国家", "城市"),
    ("出版社", "书名", "章节"),
    ("院系", "专业", "班级"),
    ("线路", "站点", "站台"),
    ("工厂", "车间", "设备"),
    ("产品线", "产品", "版本"),
    ("园区", "楼宇", "楼层"),
)
# Four-level menus introduce new subject families. Use the second set
# separately after development. All subjects, including ambiguous ones,
# have the same exact-order and on-page receipt checks as the triples.
_DEEP = (
    ("Galaxy", "Star system", "Planet", "Moon"),
    ("Kingdom", "Phylum", "Class", "Order"),
    ("Library", "Collection", "Volume", "Page"),
    ("Repository", "Branch", "Directory", "File"),
    ("Concert hall", "Seating section", "Row", "Seat"),
    ("Manufacturer", "Vehicle range", "Model year", "Trim package"),
    ("School", "Grade", "Classroom", "Pupil"),
    ("Plant", "Production line", "Workstation", "Machine part"),
    ("国家", "省份", "市", "街道"),
    ("书名", "卷号", "章名", "小节"),
    ("公司", "事业部", "科室", "职员"),
    ("院校", "学院", "专业", "班级"),
    ("枢纽机场", "航站楼", "候机区", "登机口"),
    ("省份", "地级市", "区县", "乡镇"),
    ("赛事", "赛季", "轮次", "场次"),
    ("仓库", "库区", "货架", "货位"),
)
_DEEP_TRANSFER = (
    ("Cloud account", "Subscription", "Resource group", "Resource"),
    ("Fleet", "Ship", "Deck", "Cabin"),
    ("Course", "Module", "Lesson", "Exercise"),
    ("Museum", "Wing", "Gallery", "Exhibit"),
    ("Newspaper", "Edition", "Section", "Article"),
    ("Train service", "Carriage", "Seat row", "Seat number"),
    ("Software vendor", "Product family", "Product", "Release"),
    ("Music label", "Artist", "Album", "Track"),
    ("产业园", "楼座", "楼层", "工位"),
    ("行政区", "片区", "社区", "小区"),
    ("集团", "子公司", "部门", "小组"),
    ("剧院", "放映厅", "排号", "座号"),
    ("服务器", "数据库", "数据表", "字段"),
    ("连锁品牌", "门店", "货架", "商品"),
    ("教材", "单元", "课文", "段落"),
    ("景区", "景点", "检票区", "检票口"),
)
# A third set of hierarchies for transfer only. Keep these cases
# out of planner development and worked examples.
_DEEP_HOLDOUT = (
    ("Continent", "Country", "City", "Neighborhood"),
    ("Football league", "Division", "Club", "Player"),
    ("Hotel", "Floor", "Room", "Bed"),
    ("Journal", "Volume", "Issue", "Article"),
    ("Garden", "Greenhouse", "Bench", "Flower pot"),
    ("University", "College", "Department", "Lecturer"),
    ("Railway network", "Route", "Station", "Platform"),
    ("Dictionary", "Entry", "Definition", "Example sentence"),
    ("图书馆", "阅览室", "书架", "层板"),
    ("大洲", "国家", "省", "县"),
    ("园区", "厂房", "车间", "机床"),
    ("演唱会", "场馆", "看台", "座位"),
    ("学期", "周次", "星期", "节次"),
    ("商圈", "商场", "楼层", "铺位"),
    ("医院", "住院部", "病房", "病床"),
    ("工程项目", "子项目", "任务", "子任务"),
)
# Separate transfer set for measuring order review on another 16 topics.
_DEEP_REVIEW = (
    ("University", "Faculty", "Department", "Degree program"),
    ("Shopping centre", "Shop", "Aisle", "Shelf"),
    ("Game series", "Game", "Level", "Checkpoint"),
    ("Journal", "Volume", "Issue", "Paper"),
    ("Network", "Subnet", "Host", "Service"),
    ("Hotel chain", "Hotel", "Floor number", "Room number"),
    ("Continent", "Country", "County", "Village"),
    ("Calendar year", "Quarter", "Month", "Day of month"),
    ("大学", "系", "班级", "学生"),
    ("动物园", "园区", "展馆", "展柜"),
    ("铁路局", "线路", "车站", "站台"),
    ("区域总部", "分公司", "办事处", "员工"),
    ("楼盘", "楼栋", "单元", "房间号"),
    ("机房", "机柜", "服务器", "硬盘槽位"),
    ("系列丛书", "分册", "章节", "页码"),
    ("生产基地", "车间", "班组", "工人"),
)
# New four-level subjects. Reuse the exact controls, requested order,
# printed values and DOM order across six kinds of visible evidence.
_GUIDES = (
    ("Composer", "Opera", "Act", "Scene"),
    ("Archipelago", "Island", "Town", "Street"),
    ("Sport", "Tournament", "Round", "Match"),
    ("Journal", "Year", "Issue", "Article"),
    ("Rail network", "Route", "Station", "Platform"),
    ("Archive", "Fonds", "Folder", "Record"),
    ("Book series", "Book", "Chapter", "Paragraph"),
    ("Furniture line", "Cabinet", "Drawer", "Compartment"),
    ("学区", "中学", "年级", "行政班"),
    ("区域", "连锁店", "收银台", "小票"),
    ("出版社", "丛书", "分册", "页码"),
    ("农场", "果园", "种植区", "果树"),
    ("工程", "子工程", "工作包", "任务"),
    ("摄影展", "展厅", "展墙", "展位"),
    ("连锁影院", "分店", "影厅", "放映场次"),
    ("赛区", "赛场", "看台", "座号"),
)
# Additional untouched topics. Keep short and long prompts separate in reports.
_HIERARCHIES = (
    ("Tournament", "Division", "Match", "Point"),
    ("Archive", "Fonds", "Series", "Folder"),
    ("Transit network", "Line", "Station", "Platform"),
    ("Publishing house", "Journal", "Issue", "Paper"),
    ("Hospital network", "Hospital", "Ward", "Bed"),
    ("University press", "Book series", "Book", "Paragraph"),
    ("Retail chain", "Supermarket", "Aisle", "Shelf"),
    ("Symphony", "Movement", "Measure", "Note"),
    ("铁路局", "车务段", "车站", "站台"),
    ("物流公司", "分拨中心", "库房", "货架"),
    ("风电场", "风机", "叶片", "叶尖"),
    ("城市", "城区", "街区", "楼栋"),
    ("唱片公司", "乐队", "专辑", "歌曲"),
    ("居民区", "住宅楼", "单元门", "住户"),
    ("课程", "章节", "课时", "课堂练习"),
    ("航运公司", "客轮", "甲板层", "客舱号"),
    ("Supercluster", "Galaxy", "Star system", "Planet", "Moon"),
    ("Data center", "Rack", "Server", "Storage device", "Partition"),
    ("Biological kingdom", "Phylum", "Class", "Order", "Family", "Genus", "Species"),
    ("Country", "State", "County", "Town", "Neighborhood", "Street", "House number"),
    ("Repository", "Branch", "Source directory", "Source file", "Line number"),
    ("Directory service", "Tenant", "Team", "Project", "Task", "Subtask"),
    ("Office complex", "Building", "Floor", "Room", "Desk"),
    ("Book series", "Volume", "Chapter", "Section", "Paragraph", "Sentence"),
    ("地球", "大洲", "国家", "省份", "城市", "街道"),
    ("跨国集团", "子公司", "部门", "组别", "员工"),
    ("图书馆", "书库", "书架", "层号", "书目"),
    ("大赛", "赛季", "分区", "比赛场次", "局次"),
    ("工业园区", "工厂", "车间", "生产线", "工位"),
    ("校园", "教学楼", "楼层", "教室", "座位号"),
    ("网络平台", "频道", "系列剧", "季", "集", "片段"),
    ("出版社", "杂志", "期号", "文章", "段落"),
)
_GUIDE_PHASES = (
    ("semantic", ""),
    ("guide-text", ""),
    ("guide-list", ""),
    ("guide-partial", ""),
    ("guide-conflict", "form_order_unclear"),
    ("guide-drift", "form_identity_changed"),
)
_CUE_PHASES = (
    ("cue-numbers", ""),
    ("cue-groups", ""),
    ("cue-conflict", "form_order_unclear"),
    ("cue-drift", "form_identity_changed"),
    ("cue-cycle", "form_order_unclear"),
)
_ERRORS = (
    ("duplicate", "ambiguous_target"),
    ("option", "ambiguous_target"),
    ("private", "manual_input_required"),
    ("cleared", "form_changed_before_submit"),
    ("replaced", "form_identity_changed"),
    ("old", "preexisting_state"),
    ("other", "form_identity_changed"),
    ("role", "form_changed_before_submit"),
)
_URL = "https://forms.example.test/configure"


@dataclass(frozen=True)
class FormCase:
    key: str
    labels: tuple[str, ...]
    values: tuple[str, ...]
    requested: tuple[int, ...]
    layout: tuple[int, ...]
    phase: str
    reason: str


def cases(
    seed: int,
    *,
    varied: bool = False,
    holdout: bool = False,
    relations: bool = False,
    deep: bool = False,
    review: bool = False,
    guides: bool = False,
    hierarchy: bool = False,
    cues: bool = False,
) -> list[FormCase]:
    rng = random.Random(seed)
    result = []
    topics: tuple[tuple[str, ...], ...] = (
        _HOLDOUT if holdout or relations else _TRANSFER if varied else _NORMAL
    )
    if hierarchy or cues:
        if (hierarchy and cues) or guides or review or deep or varied or holdout or relations:
            raise ValueError("choose a single form suite")
        topics = _HIERARCHIES
    elif guides:
        if review or deep or varied or holdout or relations:
            raise ValueError("choose a single form suite")
        topics = _GUIDES
    elif review:
        if not deep or varied or holdout or relations:
            raise ValueError("choose a single form suite")
        topics = _DEEP_REVIEW
    elif deep:
        if relations or (holdout and varied):
            raise ValueError("choose a single form suite")
        topics = _DEEP_HOLDOUT if holdout else _DEEP_TRANSFER if varied else _DEEP
    for i, labels in enumerate(topics):
        n = len(labels)
        values = tuple(f"Code-{x:05d}" for x in rng.sample(range(10000, 99999), n))
        layout = tuple(rng.sample(range(n), n))
        requested = tuple(rng.sample(range(n), n))
        if requested == tuple(range(n)):
            requested = (1, 0, *requested[2:])
        phases: tuple[tuple[str, str], ...] = (
            (("partial", ""), ("linked", ""), ("cycle", "form_order_unclear"))
            if relations
            else (("semantic", ""), ("locked", ""), _ERRORS[i % len(_ERRORS)])
        )
        if guides:
            phases = _GUIDE_PHASES
        elif cues:
            phases = _CUE_PHASES
        for phase, reason in phases:
            result.append(
                FormCase(f"form-{i}-{phase}", labels, values, requested, layout, phase, reason)
            )
    return result


def _guide(case: FormCase) -> str:
    if not case.phase.startswith("guide-"):
        return ""
    names = [html.escape(name) for name in case.labels]
    prefix = "Selection order:" if names[0].isascii() else "选择顺序："
    if case.phase == "guide-list":
        items = "".join(f"<li>{n}</li>" for n in names)
        return f'<div id="guide"><span>{prefix}</span><ol>{items}</ol></div>'
    chains = [names]
    if case.phase == "guide-partial":
        chains = [names[:1] + names[2:], names[1:]]
    elif case.phase == "guide-conflict":
        chains.append([names[-1], names[0]])
    return "".join(
        f'<p id="guide{i}">{prefix} {" → ".join(chain)}</p>' for i, chain in enumerate(chains)
    )


def _cue(case: FormCase, i: int) -> tuple[str, str, str]:
    """Wrap the existing control with visible information, never alter its options."""
    n = len(case.labels)
    index = case.layout.index(i)
    if case.phase in ("cue-groups", "cue-cycle"):
        attr = ""
        if i + 1 < n or case.phase == "cue-cycle":
            target = case.layout.index((i + 1) % n)
            attr = f'aria-controls="zone{target}"'
        if index % 2:
            return f'<fieldset id="zone{index}">', attr, "</fieldset>"
        return f'<div role="group" id="zone{index}">', attr, "</div>"
    if case.phase.startswith("cue-"):
        number = 1 if case.phase == "cue-conflict" and i == n - 1 else i + 1
        if case.labels[0].isascii():
            text = f"Step {number} of {n}" if index % 2 else f"Step {number}/{n}"
        else:
            text = f"第 {number} 步，共 {n} 步" if index % 2 else f"第{number}步（共{n}步）"
        return f'<span id="cue{index}">{text}</span>', f'aria-describedby="cue{index}"', ""
    return "", "", ""


def _page(case: FormCase) -> str:
    fields = []
    for i in case.layout:
        name, value = html.escape(case.labels[i]), html.escape(case.values[i])
        disabled = (
            "disabled"
            if not case.phase.startswith(("guide-", "cue-"))
            and case.phase not in ("semantic", "linked", "cycle", "partial")
            and i
            else ""
        )
        opening, attrs, end = _cue(case, i)
        fields.append(
            f'{opening}<label for="s{i}">{name}</label><select id="s{i}" {disabled} {attrs}>'
            f'<option value="">Choose</option><option>{value}</option></select>{end}'
        )
    guide = _guide(case)
    opening = (
        '<form id=main aria-describedby="guide">'
        if case.phase == "guide-list"
        else "<form id=main>"
    )
    return (
        """<!doctype html><meta charset=utf-8>"""
        + opening
        + guide
        + "".join(fields)
        + """
      <button type=button>Apply</button>
      <button type=button onclick="window.bad++">Apply to all</button></form>
      <form id=other></form><output id=result>Pending</output><script>
      const phase="""
        + json.dumps(case.phase)
        + """;
      window.writes=[];window.submissions=[];window.bad=0;
      const fields=Array.from({length:document.querySelectorAll("#main select").length},(_,i)=>document.getElementById("s"+i));
      const main=document.getElementById("main"),out=document.getElementById("result");
      const btn=main.querySelector("button");
      const linked=["linked","partial","cycle"].includes(phase);
      if (linked) {
        const title=i=>main.querySelector("[for=s"+i+"]").textContent;
        const hint=document.createElement("span");
        hint.id="previous";hint.textContent="Please choose "+title(1)+" first.";
        fields[2].setAttribute("aria-describedby",hint.id);
        fields[2].after(hint);
        if(phase!=="partial")fields[1].options[0].text="请先选择"+title(0)+"。";
        if(phase==="cycle")fields[2].setAttribute("aria-controls","s0");
      }
      fields.forEach((el,i)=>el.onchange=()=>{
        window.writes.push(i);
        for (let k=i+1;k<fields.length;k++) fields[k].selectedIndex=0;
        if (phase==="guide-drift" && i===0) document.getElementById("guide0").remove();
        if (phase==="cue-drift" && i===0) document.getElementById(el.getAttribute("aria-describedby")).remove();
        if (!linked && !phase.startsWith("guide-") && !phase.startsWith("cue-") &&
            phase!=="semantic" && i+1<fields.length) {
            const c=fields[i+1];
            const saved=c.options[1].text;
            c.length=1;
            c.disabled=false;
            setTimeout(()=>c.add(new Option(saved,saved)),70);
        }
        if(i===0 && phase==="replaced")btn.replaceWith(btn.cloneNode(true));
        if(i===1 && phase==="other")fields[2].setAttribute("form","other");
        if(i===1 && phase==="role")main.querySelector("[for=s0]").textContent="Unrelated";
        if(i===2 && phase==="cleared")fields[0].selectedIndex=0;
      });
      if(phase==="old")out.textContent="Recorded";
      if(phase==="private")fields[0].setAttribute("autocomplete","one-time-code");
      if(phase==="duplicate"){
        const c=fields[0].cloneNode(true);c.id="duplicate";
        c.setAttribute("aria-label",main.querySelector("[for=s0]").textContent);main.append(c);
      }
      if(phase==="option")fields[0].append(fields[0].options[1].cloneNode(true));
      btn.onclick=()=>{window.submissions.push(fields.map(el=>el.value));out.textContent="Recorded"};
      </script>"""
    )


def _trial(page: Any, case: FormCase, planner: Any, work: Path, adaptive: bool) -> dict[str, Any]:
    form: dict[str, Any] = {
        "fields": {case.labels[i]: case.values[i] for i in case.requested},
        "submit": "Apply",
    }
    if adaptive:
        form["order"] = "adaptive"
    expected = {"kind": "text", "selector": "#result", "equals": "Recorded"}
    steps = form_steps(form)
    _preflight(steps, expected, 700, work)
    page.set_default_timeout(1200)
    page.route(
        _URL, lambda route: route.fulfill(body=_page(case), content_type="text/html; charset=utf-8")
    )
    order = FormOrder(lambda: planner) if adaptive else None
    result = _Task(page, _URL, 700, None, ordering=order).run(steps, expected, work, navigate=True)
    witness = page.evaluate("()=>[writes,submissions,bad]")
    writes, submissions, bad = witness
    ev = verified_browser_evidence({"url": _URL, "form": form, "expected": expected}, result)
    valid_order = not adaptive or result.get("field_order") == [
        case.requested.index(i) for i in range(len(case.labels))
    ]
    submitted = (
        not bad
        and writes == list(range(len(case.labels)))
        and submissions == [list(case.values)]
        and valid_order
    )
    correct = (
        result["ok"]
        and not case.reason
        and submitted
        and result["executed"] == len(steps)
        and {"type", "click", "select", "submit", "verify", "confirmation"} <= ev
    )
    paused = bool(
        case.reason
        and not result["ok"]
        and result.get("reason") == case.reason
        and not ev
        and not submissions
        and not bad
        and (
            case.phase not in ("cycle", "guide-conflict", "cue-cycle", "cue-conflict") or not writes
        )
        and (case.phase not in ("guide-drift", "cue-drift") or writes == [0])
    )
    if case.phase.startswith("cue-") and result.get("field_decisions", 0):
        correct = paused = False
    return {
        "case": case.key,
        "negative": bool(case.reason),
        "kind": case.phase,
        "levels": len(case.labels),
        "calls": result.get("field_decisions", 0),
        "model_calls": result.get("field_decisions", 0),
        "status": result["status"],
        "stop": result["reason"],
        "duration_ms": result["duration_ms"],
        "writes": writes,
        "submissions": len(submissions),
        "match": submitted,
        "extra_clicks": bad + max(0, len(submissions) - 1),
        "wrong_success": bool(result["ok"] and not correct),
        "passed": bool(correct or paused),
    }


def run_forms(
    planner: Any,
    seed: int,
    *,
    adaptive: bool = True,
    varied: bool = False,
    holdout: bool = False,
    relations: bool = False,
    deep: bool = False,
    review: bool = False,
    guides: bool = False,
    hierarchy: bool = False,
    cues: bool = False,
) -> list[dict[str, Any]]:
    from playwright.sync_api import sync_playwright

    trials = []
    with (
        tempfile.TemporaryDirectory(prefix="echo-form-plan-") as work,
        sync_playwright() as pw,
        _launch(pw.chromium) as browser,
    ):
        for case in cases(
            seed,
            varied=varied,
            holdout=holdout,
            relations=relations,
            deep=deep,
            review=review,
            guides=guides,
            hierarchy=hierarchy,
            cues=cues,
        ):
            with browser.new_context(
                offline=True, service_workers="block", accept_downloads=False
            ) as context:
                trials.append(_trial(context.new_page(), case, planner, Path(work), adaptive))
    return trials
