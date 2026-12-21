"""Every column in a joint lookup must be present in the same live table."""

from __future__ import annotations

import json
from dataclasses import replace

import pytest

from runtime.execution.misc.computer_evidence import has_verified_outcome
from runtime.execution.suckers.browser_research_directory import _column_titles
from runtime.execution.suckers.research_contract import (
    Inquiry,
    ResearchStop,
    requirements,
    site_columns,
    site_table_request,
    table_row,
    table_target,
    validate_findings,
)
from runtime.execution.suckers.research_draft import BriefError, compile_draft, prepare
from runtime.execution.suckers.research_rows import literal_rows
from runtime.sensing.gateway._research_answer import collection_request
from tests import test_computer_planning as planning
from tests import test_computer_research as research
from tests.test_computer_paged_tables import _PICK
from tests.test_computer_research import _URL, Answers, service

pages = research.pages
planning_app = planning.planning_app
SITE = "在站内找到一张同时包含“Object”和“Size (mm)”两列的数据表，取前 2 行，保留全部列。"
PAGE = SITE.replace("站内", "本页")
EN = 'On this site, find a data table with both "Object" and "Size (mm)" columns. Take the first 2 rows and keep all columns.'
NAMES = ("Object", "Size (mm)")
REPORT = " 用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的「joint_data」文件夹。生成 Markdown 核对清单，并用 VS Code 预览核对。"
FIELDS = {"headings": list(NAMES), "count": 2, "order": "first"}


@pytest.mark.parametrize(
    "raw,canonical",
    [
        (SITE, SITE),
        (PAGE, PAGE),
        (EN, EN),
        ("帮我在站内找带“Object”和“Size (mm)”这两列的表，按网页顺序给我前二行，保留全部列。", SITE),
        ("在本页找一张含「Object」与「Size (mm)」列的表格，给我前两行，所有列都保留。", PAGE),
        (
            'Find a table with the columns "Object" and "Size (mm)" on this site. Take the first two rows and include all columns.',
            EN,
        ),
        (
            'On this page, find a table with "Object" and "Size (mm)" columns. Give me the first two rows with all columns.',
            EN.replace("this site", "this page"),
        ),
    ],
)
def test_both_labels_are_planned_without_visiting_or_disclosing_addresses(
    planning_app, monkeypatch, raw, canonical
):
    import socket

    client, model, _ = planning_app
    model.reply = json.dumps(FIELDS)
    monkeypatch.setattr(
        socket, "getaddrinfo", lambda *a, **kw: pytest.fail("Unexpected network request")
    )
    url = "https://lookup.test/directory/"
    result = client.post(
        planning._RESEARCH, json={"goal": url + " " + raw, "allow_model": True}
    ).json()
    assert result.get("ok") and result["executed"] is False, result
    assert len(model.requests) == 1 and not model.requests[0].tools
    assert all(
        "lookup.test" not in m.content and "/directory/" not in m.content
        for m in model.requests[0].messages
    )
    assert (
        result["task"] == url + " " + canonical
        and result["scope"] == "table_rows"
        and result["can_report"]
    )
    assert (
        (result["heading"], result["other_heading"]) == NAMES
        and result["count"] == 2
        and result["order"] == "first"
    )
    site = "本页" not in canonical and "this page" not in canonical
    assert result["area"] == ("site" if site else "page")
    target = ("column", NAMES[0])
    assert site_table_request(canonical) == (target if site else None)
    assert table_target(canonical) == target and site_columns(canonical, target) == NAMES
    assert collection_request(result["task"], {}) == ("browser_research", canonical)
    assert collection_request(result["task"] + REPORT, {})[0] == "browser_office_report"
    assert requirements(canonical) == {
        "topics": ["Object"],
        "order": "first",
        "kind": "text",
        "per_topic": 2,
    }


@pytest.mark.parametrize(
    "change",
    [
        {"headings": ["Object"]},
        {"headings": ["Size (mm)", "Object"]},
        {"headings": ["Object", "Size (cm)"]},
        {"headings": ["Object", "Size (mm)", "Code"]},
        {"headings": "Object"},
        {"headings": None},
        {"heading": "Object"},
        {"order": "lowest"},
        {"url": "https://elsewhere.test/"},
        {"count": True},
        {"count": 2.0},
        {"count": 1},
        {"scope": "shortlist"},
        {"stop": True},
    ],
)
def test_two_column_draft_rejects_a_modified_request(change):
    with pytest.raises(ValueError):
        compile_draft(prepare(_URL + " " + SITE), {**FIELDS, **change})


@pytest.mark.parametrize(
    "bad",
    [
        SITE.replace("Size (mm)", "object"),
        SITE.replace("Size (mm)", " ../files"),
        SITE.replace("Size (mm)", "x / file.zip"),
        SITE.replace("Size (mm)", "https://other.test/"),
        SITE.replace("Size (mm)", "token"),
        SITE.replace("Object”", "Object」"),
        SITE.replace("和", "或"),
        SITE.replace("和", "和“More”和"),
        SITE.replace("取前", "从高到低取前"),
        SITE.replace("保留全部列", "只保留这两列"),
        SITE.replace("2 行", "02 行"),
        SITE.replace("2 行", "11 行"),
        SITE + "再去其他网站。",
        EN.replace("both", "either"),
        EN.replace(" and ", " or "),
        EN.replace("Take", "Also sort. Take"),
        EN.replace("first 2", "last 2"),
        EN.replace("first 2", "first 2 3"),
    ],
)
def test_two_column_draft_cannot_expand_or_reduce_the_scope(bad):
    with pytest.raises(BriefError):
        prepare(_URL + " " + bad)


@pytest.mark.parametrize(
    "heading",
    ["速度 (km/h)", "密度/(t/m^3)", "Areal mass (kg/m²)", "Flow (m³/s)", "流量(mL/min)"],
)
def test_parenthesized_unit_quotients_stay_literal_across_draft_and_read(heading):
    for original in (SITE, EN, PAGE):
        goal = original.replace("Size (mm)", heading)
        parsed = literal_rows(goal, pair_only=True)
        assert parsed and parsed.question() == goal
        assert parsed.pair == ("Object", heading)
        question = _URL + " " + goal
        fields = {**FIELDS, "headings": list(parsed.pair)}
        plan = compile_draft(prepare(question), fields)
        assert plan["task"] == question and plan["other_heading"] == heading
        assert collection_request(question, {}) == ("browser_research", goal)
        with pytest.raises(ValueError, match="keep_requested_rows"):
            compile_draft(prepare(question), FIELDS)


@pytest.mark.parametrize(
    "heading",
    [
        "Density/(public/site)",
        "Rate (kg/../g)",
        "Speed (m/s)/docs",
        "Speed (m/s.zip)",
        "https://elsewhere.test/(m/s)",
        "Other/(m/s)#top",
        "Other (m/s?read)",
        "Mass (C:/g)",
        "Mass: (m/s)",
        "../Mass/(kg/m2)",
        "Mass /kg/m2",
        "(m/s)",
        "Name/(m//s)",
        "File (docs/pdf)",
        "localhost/(m/s)",
    ],
)
def test_unit_parentheses_cannot_hide_a_path_or_address(heading):
    goal = SITE.replace("Size (mm)", heading)
    assert literal_rows(goal) is None
    with pytest.raises(BriefError):
        prepare(_URL + " " + goal)


@pytest.mark.parametrize("label", ["px@300", "pixels @ 72 dpi", "像素@600", "px@1200ppi"])
def test_quoted_density_is_an_exact_field_in_a_two_column_request(label):
    for prompt in (SITE, EN, PAGE):
        goal = prompt.replace("Size (mm)", label)
        row = literal_rows(goal)
        assert row and row.question() == goal and row.pair == ("Object", label)
        q = _URL + " " + goal
        proposal = compile_draft(prepare(q), {**FIELDS, "headings": list(row.pair)})
        assert proposal["task"] == q and proposal["other_heading"] == label
        assert collection_request(q, {}) == ("browser_research", goal)
        with pytest.raises(BriefError):
            prepare(q, infer_purpose=True)
        with pytest.raises(BriefError):
            prepare(q.replace("Object", "password"))


@pytest.mark.parametrize(
    "label",
    [
        "a@b.test",
        "px@300.com",
        "pixels@96/path",
        "admin@300",
        "@",
        "px@@72",
        "px@003",
        "px@0",
        "px@300#go",
        "pixels@１２３",
        "mailto:px@72",
        "px@300 ppi now",
    ],
)
def test_density_format_does_not_open_up_contacts_addresses_or_raw_placeholders(label):
    goal = EN.replace("Size (mm)", label)
    assert literal_rows(goal) is None
    with pytest.raises(BriefError):
        prepare(_URL + " " + goal)


def test_density_is_not_a_general_at_sign_exception():
    assert not literal_rows(EN.replace('"Object"', "@").replace("Size (mm)", "px@300"))
    assert not literal_rows(
        EN.replace('both "Object" and "Size (mm)" columns', 'a "px@300" column')
    )
    assert not literal_rows(SITE.replace("Object", "a@b.test").replace("Size (mm)", "px@300"))


def test_similarly_named_densities_are_not_interchangeable(pages):
    html, visits = pages
    html[_URL] = grid(value="px@72") + grid(value="px@300")
    model = Answers({"table": 2}, _PICK)
    result = service(model).run(_URL, EN.replace("Size (mm)", "px@300"))
    assert result["ok"] and not model.answers and visits == [_URL], result
    assert has_verified_outcome("browser_research", result)
    assert list(result["plan"]["required_columns"]) == ["Object", "px@300"]


def test_only_a_complete_read_can_mask_a_connector_and_the_word_code():
    for goal in (SITE, EN, PAGE):
        question = _URL + " " + goal.replace("Size (mm)", "Country Code")
        assert collection_request(question, {})[0] == "browser_research"
        assert collection_request(question + REPORT, {})[0] == "browser_office_report"
        for tail in (
            " 同时发给我。",
            " 然后再生成代码。",
            " Write code too.",
            " 再去 https://other.test/",
        ):
            assert not collection_request(question + tail, {})
            assert not collection_request(question + REPORT + tail, {})
    assert literal_rows(SITE.replace("2 行", "0 行")) is None
    with pytest.raises(ResearchStop):
        site_columns(SITE, ("column", "Other"))


WIDER = SITE.replace("站内", "本站跨目录")
WIDER_EN = EN.replace("On this site", "Across sections of this site")
WIDER_SINGLE = WIDER.replace("同时包含“Object”和“Size (mm)”两列", "包含“Object”列")
WIDER_SINGLE_EN = WIDER_EN.replace('both "Object" and "Size (mm)" columns', 'a "Object" column')
_OTHER = "https://catalog.test/reports/figures/"


@pytest.mark.parametrize("goal", [WIDER, WIDER_EN, WIDER_SINGLE, WIDER_SINGLE_EN])
def test_cross_section_requires_complete_user_bound_request(goal):
    read = literal_rows(goal)
    assert read and read.across_sections and read.site and read.question() == goal
    args = FIELDS if read.other else {"heading": "Object", "count": 2, "order": "first"}
    brief = prepare(_URL + " " + goal)
    result = compile_draft(brief, args)
    assert result["across_sections"] is True and result["area"] == "site"
    assert result["task"] == _URL + " " + goal
    assert collection_request(result["task"], {}) == ("browser_research", goal)
    assert collection_request(result["task"] + REPORT, {})[0] == "browser_office_report"
    with pytest.raises(ValueError):
        compile_draft(brief, {**args, "across_sections": True})
    with pytest.raises(ValueError):
        compile_draft(replace(brief, across_sections=False), args)
    with pytest.raises(ValueError):
        compile_draft(replace(prepare(_URL + " " + SITE), across_sections=True), FIELDS)


@pytest.mark.parametrize(
    "bad",
    [
        WIDER.replace("本站跨目录", "本页跨目录"),
        WIDER.replace("本站跨目录", "跨站"),
        WIDER.replace("本站跨目录", "本站以及其他站"),
        WIDER + " 并下载。",
        WIDER_EN.replace("this site", "other sites"),
        WIDER_EN.replace("this site", "this page"),
        WIDER_EN.replace("columns.", "columns on this page."),
        WIDER_EN + " Open all links.",
    ],
)
def test_incomplete_scope_or_additional_instructions_never_grant_wider_access(bad):
    assert literal_rows(bad) is None
    with pytest.raises(BriefError):
        prepare(_URL + " " + bad)


@pytest.mark.parametrize("goal", [WIDER, WIDER_EN, WIDER_SINGLE, WIDER_SINGLE_EN])
def test_cross_section_only_follows_safe_visible_links_on_the_same_host(pages, goal):
    html, visits = pages
    html[_URL] = (
        '<a href="/reports/figures/">Objects at scale</a>'
        '<a href="https://different.test/public">Other site</a>'
        '<a href="https://docs.catalog.test/figures">Sibling host</a>'
        '<a href="/other/file.zip">Archive</a>'
        '<a href="/logout">Leave</a>'
        '<a href="/other/%252f/hidden">Encoded path</a>'
        '<a href="/other?token=001">Private token</a>'
        '<a hidden href="/invisible">Invisible</a>'
    )
    html[_OTHER] = grid()
    model = Answers({"visit": True}, {"table": 1}, _PICK)
    value = service(model).run(_URL, goal)
    assert value["ok"] and value["plan"]["across_sections"] is True, value
    assert has_verified_outcome("browser_research", value)
    assert visits == [_URL, _OTHER] and not model.answers
    assert json.loads(model.messages[0])["links"] == ["Objects at scale"]
    assert all(row["source"] == _OTHER for row in value["records"])


@pytest.mark.parametrize(
    "goal",
    [
        SITE,
        EN,
        SITE.replace("Object", "本站跨目录"),
        EN.replace("Object", "Across sections of this site"),
    ],
)
def test_title_or_page_cannot_grant_cross_section_access(pages, goal):
    html, visits = pages
    html[_URL] = '<h1>本站跨目录</h1><a href="/reports/figures/">Across sections of this site</a>'
    html[_OTHER] = grid()
    model = Answers()
    value = service(model).run(_URL, goal)
    assert not value["ok"] and visits == [_URL] and not model.messages
    brief = prepare(_URL + " " + goal)
    assert not brief.across_sections


def test_original_host_request_wins_against_model_suggesting_wider_scope(tmp_path):
    from runtime.execution.host_boundary import create_host_execution_boundary
    from runtime.execution.request import execution_request_scope
    from runtime.execution.suckers.research_intent import collection_goal

    for actual, proposed in ((SITE, WIDER), (WIDER, SITE)):
        boundary = create_host_execution_boundary(
            task_id="rows",
            thread_id="scope",
            goal=_URL + " " + actual,
            timeout_s=60,
            metadata={"_artifact_output_root": str(tmp_path)},
        )
        with execution_request_scope(boundary.request):
            bound = collection_goal(
                proposed, url=_URL, office=False, engine="", folder="", resume=None
            )
        assert bound == actual


@pytest.mark.parametrize("from_wide", [True, False])
def test_resume_cannot_change_the_approved_section(pages, from_wide):
    from runtime.execution.suckers.browser_research import ResearchState, navigate
    from runtime.execution.suckers.browser_research_model import ResearchPlanner
    from runtime.execution.suckers.research_contract import RunLog
    from tests.test_computer_research import entry

    before, after = (WIDER, SITE) if from_wide else (SITE, WIDER)
    plan = Inquiry.from_plan(requirements(before), before, columns=NAMES)
    model = Answers()
    log = RunLog(lambda: False)
    with (
        entry.public_page(_URL, log) as page,
        pytest.raises(ResearchStop, match="checkpoint_source_changed"),
    ):
        navigate(page, _URL, after, ResearchPlanner(model, "unit"), ResearchState(plan=plan), log)
    assert not pages[1] and not model.messages


@pytest.mark.parametrize(
    ("names", "headings", "expected"),
    [
        (["十二月份对照表", "日程"], ("月份", "标识"), ["十二月份对照表"]),
        (["二十四课时表", "12课时表"], ("课时", "来源"), []),
        (["说明月份表", "试读"], ("月份", "日期"), []),
        (
            ["Music and sound levels", "Docs"],
            ("Sound level (US)", "Mark"),
            ["Music and sound levels"],
        ),
        (
            ["Sound leveling", "Music and sound levels 2", "Sound Levels"],
            ("Sound level (GB)", "Mark"),
            [],
        ),
        (["New Sound levels"], ("Sound level (mm)", "Mark"), []),
        (["Some Nighttime spots"], ("Time spot (UK)", "Mark"), []),
        (["The price of gold"], ("Price (US)", "Item"), []),
    ],
)
def test_index_heading_hints_are_specific_and_do_not_change_the_field(names, headings, expected):
    assert _column_titles(names, headings) == expected


@pytest.mark.parametrize(
    "mode", ["shown", "wrong_column", "other_scope", "changed", "modal", "never"]
)
def test_nested_index_wheel_retains_original_scope_and_exact_headings(pages, monkeypatch, mode):
    from contextlib import contextmanager

    html, visits = pages
    native = research.entry.public_page

    @contextmanager
    def isolated(url, log):
        with native(url, log) as page:
            page._echo_public_context = True
            yield page

    monkeypatch.setattr(research.entry, "public_page", isolated)
    html[_URL] = '<a href="/shop/topics/">Guide index</a>'
    inner = _URL + "topics/"
    dest = _URL + "data/"
    if mode == "other_scope":
        dest = _OTHER
    on_show = {
        "modal": "document.querySelector('dialog').showModal()",
        "changed": "history.pushState(null,'','/moved')",
        "never": "a.style.opacity='0'",
    }.get(mode, "")
    html[inner] = f"""
        <main style="height:135vh">Index</main>
        <a style="opacity:0" href="{dest}">Books and sound levels</a>
        <footer style="height:50vh"></footer>
        <dialog><button>Confirm</button></dialog>
        <script>window.addEventListener('scroll',()=>{{
          const a=document.querySelector('a'); a.style.opacity=1;
          {on_show}
        }},{{once:true}})</script>"""
    html[dest] = grid(
        "Sound level (GB)" if mode == "wrong_column" else "Sound level (US)", "Comment"
    )
    task = EN.replace("Object", "Sound level (US)").replace("Size (mm)", "Comment")
    choices = [{"visit": True}]
    if mode in ("shown", "wrong_column"):
        choices.append({"visit": True})
    if mode == "shown":
        choices.extend([{"table": 1}, _PICK])
    model = Answers(*choices)
    outcome = service(model).run(_URL, task)
    assert outcome["ok"] is (mode == "shown"), outcome
    assert visits[:2] == [_URL, inner]
    if mode in ("shown", "wrong_column"):
        assert visits[2] == dest
    else:
        assert dest not in visits
        assert "Books and sound levels" not in str(model.messages)
    if mode == "shown":
        assert all(row["source"] == dest for row in outcome["records"])
        assert len([e for e in outcome["events"] if e["action"] == "scroll_for_directory"]) == 1
    else:
        assert "records" not in outcome
    if mode in ("changed", "modal"):
        assert (
            outcome["reason"]
            == {"changed": "unexpected_navigation", "modal": "manual_input_required"}[mode]
        )


@pytest.mark.parametrize(
    ("plural", "entry"),
    [
        ("Power Plants", "Power Plant locations"),
        ("Cities", "City Atlas"),
        ("Beaches", "Beach Classification"),
        ("Ferries", "Ferry Routes"),
        ("桥梁", "沿线桥梁一览表"),
        ("演出", "剧院演出名录"),
    ],
)
def test_reference_caption_is_only_a_live_suggestion(plural, entry):
    assert _column_titles(["Overview", entry], ("Data", plural)) == [entry]
    assert _column_titles([entry, "Overview"], (plural, "Data")) == [entry]


@pytest.mark.parametrize(
    ("plural", "titles"),
    [
        ("Bikes", ["Biker routes", "Biking guide", "Bike2", "Bike_a", "Bike-42"]),
        ("Bikes", ["Bike records", "Bike Prices"]),
        ("Gloves", ["Summer glove chart", "Football"]),
        ("Series", ["Sery Chart"]),
        ("Prices", ["Price", "Price table"]),
        ("Learning Centers", ["Storage Center Guide", "Center Guide"]),
        ("Analysis", ["Analysi Guide"]),
        ("Status", ["Statu records"]),
        ("Focus", ["Focu atlas"]),
        ("Class", ["Clas guide"]),
        ("Species", ["Specy Guide"]),
        ("桥梁", ["沿线桥梁一览表", "北方桥梁数据表"]),
        ("桥梁", ["如何修建桥梁？", "推荐更多桥梁入门"]),
        ("海拔", ["介绍各地海拔对照表"]),
        ("升降时刻", ["说明升降时刻表"]),
        ("费用", ["杂项费用表"]),
    ],
)
def test_reference_caption_does_not_pick_a_competitor(plural, titles):
    assert _column_titles(titles, ("Dataset", plural)) == []


def test_large_directory_preserves_conflicting_forms_until_link_validation():
    from runtime.execution.suckers.browser_research_dom import _compact_index

    pages = [[f"Yearly Charts {i}", str(i)] for i in range(360)]
    a = ["Ferry Departure Index", "/first"]
    b = [a[0], "/second"]
    assert _compact_index([a, *pages, b], ("Ferries", "Region")) == [a, b]


def test_field_hint_is_a_complete_leading_term_only():
    assert _column_titles(["Objects at scale", "Subject"], NAMES) == ["Objects at scale"]
    assert not _column_titles(["Objectively", "Some Object", "object2", "Object_x"], NAMES)
    assert not _column_titles(["Objects at scale", "Object overview"], NAMES)
    assert _column_titles(["省份面积", "人口统计"], ("省份", "面积")) == ["省份面积"]


def test_joint_receipt_checks_both_headers_again_and_keeps_the_old_single_header_format():
    plan = Inquiry.from_plan(requirements(PAGE), PAGE, columns=tuple(reversed(NAMES)))
    plan = Inquiry(**json.loads(json.dumps(plan.as_dict())))
    assert tuple(plan.required_columns) == NAMES
    assert "required_columns" not in replace(plan, required_columns=()).as_dict()

    def rows(names):
        return [
            table_row("Object", list(names), [s, str(n + 2)], _URL)
            for n, s in enumerate(["A", "B"])
        ]

    assert validate_findings(plan, rows(NAMES))
    assert "across_sections" not in plan.as_dict()
    for goal in (WIDER, WIDER_SINGLE):
        wide = Inquiry.from_plan(requirements(goal), goal, columns=NAMES)
        loaded = Inquiry(**json.loads(json.dumps(wide.as_dict())))
        assert loaded.across_sections is True
        assert validate_findings(loaded, rows(NAMES))
        for tamper in (
            {"across_sections": 1},
            {"across_sections": "false"},
            {"filter_column": "Object", "filter_value": "A"},
            {"rank_column": "Size (mm)"},
            {"detail_fields": ("Added field",)},
            {"order": "highest"},
            {"pages": 2},
            {"kind": "number"},
        ):
            with pytest.raises(ResearchStop, match="invalid_collection_plan"):
                validate_findings(replace(loaded, **tamper), rows(NAMES))
    with pytest.raises(ResearchStop, match="table_target_changed"):
        validate_findings(plan, rows(["Object", "Size (cm)"]))
    for invalid in (
        ["Object"],
        ["Object", "OBJECT"],
        ["Other", "Size (mm)"],
        None,
        "other",
        ["Object", 3],
    ):
        with pytest.raises(ResearchStop):
            validate_findings(replace(plan, required_columns=invalid), rows(NAMES))
    for headers in (["Object"], ["Size (mm)"], ["Object", "Size (mm)", "Size (MM)"]):
        with pytest.raises(ResearchStop):
            Inquiry.from_plan(requirements(SITE), SITE, columns=tuple(headers))


def grid(field="Object", value="Size (mm)", letter="A"):
    return (
        f"<table><thead><tr><th>{field}</th><th>{value}</th><th>Note</th></tr></thead><tbody>"
        f"<tr><td>{letter}</td><td>007</td><td></td></tr>"
        "<tr><td>Second</td><td>12</td><td>–</td></tr></tbody></table>"
    )


@pytest.mark.parametrize(
    "behavior",
    [
        "revealed",
        "unchanged",
        "password",
        "dialog",
        "moves",
        "off_host",
        "duplicate",
        "not_granted",
        "already_visible",
        "screenreader_only",
        "card_is_action",
    ],
)
def test_lazy_directory_shows_only_approved_visible_links(pages, monkeypatch, behavior):
    from contextlib import contextmanager

    html, visits = pages
    native = research.entry.public_page

    @contextmanager
    def isolated(url, log):
        with native(url, log) as page:
            page._echo_public_context = True
            yield page

    monkeypatch.setattr(research.entry, "public_page", isolated)
    notes = {
        "revealed": "a.style.opacity=1",
        "dialog": "d.showModal(); a.style.opacity=1",
        "password": "passbox.hidden=false; a.style.opacity=1",
        "moves": "history.pushState(null,'','/moved'); a.style.opacity=1",
        "duplicate": """a.style.opacity=1; const b=a.cloneNode(true);b.href='/new';a.after(b);""",
        "off_host": "a.href='https://other.test/page';a.style.opacity=1",
        "card_is_action": "a.textContent='Object delete account';a.style.opacity=1",
    }
    hidden = 'aria-hidden="true"' if behavior == "screenreader_only" else ""
    opacity = "1" if behavior == "already_visible" else "0"
    html[_URL] = f"""
    <main style="height:145vh"></main>
    <a id="delayed" href="/reports/figures/" style="opacity:{opacity}" {hidden}>Object catalog</a>
    <div style="height:50vh"></div>
    <input type="password" hidden id="passbox">
    <dialog id="d"><button>Proceed</button></dialog>
    <script>
      window.addEventListener('scroll',()=>{{
        const a=document.querySelector('#delayed');
        {notes.get(behavior, "")}
      }},{{once:true}})
    </script>
    """
    html[_OTHER] = grid()
    accepted = behavior in ("revealed", "already_visible")
    model = Answers(*([{"visit": True}, {"table": 1}, _PICK] if accepted else []))
    from runtime.execution.suckers.research_progress import public_research_status

    progress = []
    with public_research_status(progress.append):
        response = service(model).run(_URL, WIDER if behavior != "not_granted" else SITE)
    assert response["ok"] is accepted, response
    assert visits == ([_URL, _OTHER] if accepted else [_URL])
    assert not model.answers
    if not accepted:
        assert not model.messages and "records" not in response
    steps = [e["steps"] for e in response["events"] if e["action"] == "scroll_for_directory"]
    assert len(steps) <= 1
    assert sum("已向下滚动" in s for s in progress) == len(steps)
    assert "catalog.test" not in str(progress)
    if behavior in ("already_visible", "screenreader_only", "not_granted"):
        assert not steps
    elif behavior == "revealed":
        assert len(steps) == 1 and 1 <= steps[0] <= 8
    if behavior == "moves":
        assert response["reason"] == "unexpected_navigation"
    if behavior in ("password", "dialog"):
        assert response["reason"] == "manual_input_required"


def _wrapped_card(href, title, note, badge="Table"):
    return (
        f'<a href="{href}"><span><span>{badge}</span><h2>{title}</h2><span>{note}</span></span></a>'
    )


@pytest.mark.parametrize("reverse", [False, True])
def test_only_nested_card_titles_reach_a_joint_lookup(pages, reverse):
    html, visits = pages
    report = "Physical values of each sample at temperatures between 2 and 90°C. " + "Protocol " * 8
    html[_URL] = (
        _wrapped_card("/reports/near", "Properties of solids", report)
        + _wrapped_card("/reports/figures/", "Properties of fluids", report)
        + _wrapped_card("/reports/private", "Restricted", report, "Sign in")
        + _wrapped_card("/reports/hide", "Hidden", "<span hidden>50°C</span>")
        + _wrapped_card("/reports/data", "News", "Changed at 50°F")
        + _wrapped_card("/reports/changed", "More", report + " Buy now")
        + _wrapped_card("/reports/run", "Browse", f"<button>{report}</button>")
        + _wrapped_card("/reports/role", "Custom", report).replace("<h2>", '<h2 role="button">')
        + _wrapped_card("https://another.test/page", "Off host", report)
        + '<a href="/other">About</a>'
    )
    html["https://catalog.test/reports/near"] = grid("T°C", "Mass")
    html[_OTHER] = grid("T°C", "Value")
    query = WIDER.replace(
        "“Object”和“Size (mm)”", "“Value”和“T°C”" if reverse else "“T°C”和“Value”"
    )
    model = Answers({"link": "Properties of solids"}, {"visit": True}, {"table": 1}, _PICK)
    result = service(model).run(_URL, query)
    assert result["ok"] and not model.answers, result
    assert visits == [_URL, "https://catalog.test/reports/near", _URL, _OTHER]
    assert [e["links"] for e in result["events"] if e["action"] == "directory_preview"] == [2, 1]
    assert (
        "Properties of solids" in model.messages[0] and "Properties of fluids" in model.messages[0]
    )
    for term in (
        "Restricted",
        "Hidden",
        "News",
        "More",
        "Browse",
        "Custom",
        "Off host",
        "About",
        "Protocol",
        "90°C",
        "https:",
    ):
        assert term not in str(model.messages)
    assert all(row["source"] == _OTHER for row in result["records"])
    assert has_verified_outcome("browser_research", result)


@pytest.mark.parametrize(
    "event", ["replacement", "duplicate", "renamed", "missing", "revoked", "limit"]
)
def test_missing_replay_link_has_a_deadline_and_never_polls_away_conflicts(monkeypatch, event):
    from types import SimpleNamespace

    from runtime.execution.suckers.browser_research_directory import DirectoryHop
    from runtime.execution.suckers.browser_research_dom import PageData
    from runtime.execution.suckers.research_contract import RunLog

    waits = []
    page = SimpleNamespace(wait_for_timeout=waits.append)
    log = RunLog(lambda: event == "revoked" and bool(waits))
    hop = DirectoryHop(_URL, "Details", _OTHER)
    empty = PageData("", (), (), ())
    good = (hop.label, hop.target)
    wrong = (hop.label, _URL + "other")
    links = {
        "replacement": (wrong,),
        "duplicate": (good, wrong),
        "renamed": (("DETAILS", _OTHER),),
    }
    if event in links:
        visible = replace(empty, links=links[event])
        assert research.nav._replayed_menu(page, _URL, log, visible, hop) is visible
        assert not waits
        return

    def read(*args):
        log.gate()
        return empty

    monkeypatch.setattr(research.nav, "_page_state", read)
    if event == "missing":
        assert research.nav._replayed_menu(page, _URL, log, empty, hop) is empty
        assert sum(waits) == 1200
    else:
        if event == "limit":
            log.blocked_asset_status = 429
        reason = "permission_revoked" if event == "revoked" else "source_rate_limited"
        with pytest.raises(ResearchStop, match=reason):
            research.nav._replayed_menu(page, _URL, log, empty, hop)
        assert waits == ([120] if event == "revoked" else [])


@pytest.mark.parametrize("change", ["stable", "address", "summary", "missing"])
def test_painted_link_must_keep_its_address_and_card_proof(monkeypatch, change):
    from types import SimpleNamespace

    from runtime.execution.suckers.browser_research_directory import DirectoryHop
    from runtime.execution.suckers.browser_research_dom import PageData
    from runtime.execution.suckers.research_contract import RunLog

    hop = DirectoryHop(_URL, "Details", _OTHER, card_sha256="a" * 64)
    empty = PageData("", (), (), ())
    stable = replace(
        empty,
        links=((hop.label, _OTHER),),
        directory_cues=((hop.label, _OTHER, hop.card_sha256),),
    )
    first = {
        "address": replace(stable, links=((hop.label, _URL + "elsewhere"),)),
        "summary": replace(stable, directory_cues=((hop.label, _OTHER, "b" * 64),)),
    }.get(change, stable)
    frames = iter([empty, first, empty if change == "missing" else stable])
    monkeypatch.setattr(research.nav, "_page_state", lambda *a: next(frames))
    page = SimpleNamespace(wait_for_timeout=lambda n: None)
    log = RunLog(lambda: False)
    if change == "stable":
        assert research.nav._replayed_menu(page, _URL, log, empty, hop) is stable
    else:
        with pytest.raises(ResearchStop, match="checkpoint_source_changed"):
            research.nav._replayed_menu(page, _URL, log, empty, hop)


@pytest.mark.parametrize("tamper", ["same", "changed", "delayed", "delayed_changed"])
def test_cross_section_replay_rechecks_both_headings_and_the_visible_summary(
    pages, tamper, monkeypatch
):
    from runtime.execution.suckers.research_progress import research_progress_scope
    from runtime.platform.process.session import Session, session_scope
    from runtime.safety.approval.cancellation import CancellationSource, scoped_cancellation

    html, visits = pages
    html[_URL] = _wrapped_card("/reports/figures/", "Properties", "Measured in millimetres.")
    html[_OTHER] = grid()
    model = Answers({"visit": True}, {"table": 1}, _PICK)
    runner = service(model)
    session = Session(actor="test", thread_id="nested-cards")
    cancel = CancellationSource()

    def pause(action, at, counts):
        if action == "collect":
            cancel.cancel(reason="pause test")

    with session_scope(session), scoped_cancellation(cancel.token), research_progress_scope(pause):
        before = runner.run(_URL, WIDER)
    assert before["status"] == "cancelled" and not model.answers and visits == [_URL, _OTHER], (
        before
    )
    visits.clear()
    if tamper in {"changed", "delayed_changed"}:
        html[_URL] = html[_URL].replace("Measured", "Displayed")
    if tamper.startswith("delayed"):
        # Trigger the delayed reveal on the first inspection, so this test
        # does not depend on Chromium's page load or the machine's speed.
        html[_URL] = '<div id="late" hidden>' + html[_URL] + "</div>"
        initial = research.nav._page_state

        def reveal(page, url, log, *args, **kwargs):
            view = initial(page, url, log, *args, **kwargs)
            if url == _URL and not view.links:
                page.evaluate(
                    "() => {setTimeout(() => document.getElementById('late').hidden=false, 80)}"
                )
            return view

        monkeypatch.setattr(research.nav, "_page_state", reveal)
    with session_scope(session):
        result = runner.run(_URL, WIDER, resume="last")
    if tamper in {"changed", "delayed_changed"}:
        assert visits == [_URL] and result["reason"] == "checkpoint_source_changed", result
        assert "records" not in result
        assert [
            e["depth"] for e in result["events"] if e["action"] == "recheck_directory_changed"
        ] == [1]
    else:
        assert result["ok"] and visits == [_URL, _OTHER], result
        assert any(e["action"] == "wait_directory_link" for e in result["events"]) == (
            tamper == "delayed"
        )
        marks = [e for e in result["events"] if e["action"] == "recheck_directory_link"]
        assert len(marks) == 1 and len(marks[0]["card_evidence"]) == 12
        assert len(marks[0]["link_id"]) == 12
        assert (
            tuple(result["plan"]["required_columns"]) == NAMES
            and result["plan"]["across_sections"] is True
        )


@pytest.mark.parametrize("reverse", [False, True])
def test_child_menu_uses_the_parent_and_the_unresolved_heading(pages, reverse):
    html, visits = pages
    html[_URL] = '<a href="section">Objects at scale</a><a href="other">Topics</a>'
    html[_URL + "section"] = (
        '<a href="details">Detailed measurements</a><a href="names">History of naming</a>'
    )
    html[_URL + "details"] = grid()
    query = SITE.replace("“Object”和“Size (mm)”", "“Size (mm)”和“Object”") if reverse else SITE
    model = Answers({"visit": True}, {"link": "Detailed measurements"}, {"table": 1}, _PICK)
    result = service(model).run(_URL, query)
    assert (
        result["ok"] and not model.answers and visits == [_URL, _URL + "section", _URL + "details"]
    ), result
    vote = json.loads(model.messages[1])
    assert vote["section"] == "Objects at scale" and vote["column"] == "Size (mm)"
    assert set(vote["titles"]) == {"Detailed measurements", "History of naming"}
    assert _URL not in model.messages[1]
    expected = NAMES[::-1] if reverse else NAMES
    assert tuple(result["plan"]["required_columns"]) == expected


@pytest.mark.parametrize("resume", [False, True])
def test_casing_variants_need_identical_addresses_and_the_selected_spelling(resume):
    from runtime.execution.suckers.browser_research_directory import DirectoryMenu, _verify_link

    links = {"Measurements": _OTHER, "MEASUREMENTS": _OTHER}
    kwargs = {"resume": resume, "joint": True}
    _verify_link(_URL, lambda _: links, "Measurements", _OTHER, **kwargs)
    # A matching card still has to be present on the selected label.
    cues = dict.fromkeys(links, "a" * 64)
    _verify_link(
        _URL,
        lambda _: DirectoryMenu(links, cues),
        "Measurements",
        _OTHER,
        card_sha256="a" * 64,
        **kwargs,
    )
    for menu in [
        DirectoryMenu({"MEASUREMENTS": _OTHER}, {}),
        DirectoryMenu({**links, "MEASUREMENTS": _OTHER + "elsewhere"}, {}),
        DirectoryMenu(links, {**cues, "MEASUREMENTS": "b" * 64}),
        DirectoryMenu(links, {}, {"Measurements": "a" * 64}),
    ]:
        with pytest.raises(ResearchStop):
            _verify_link(_URL, lambda _, m=menu: m, "Measurements", _OTHER, **kwargs)
    with pytest.raises(ResearchStop):
        _verify_link(_URL, lambda _: links, "Measurements", _OTHER, resume=resume)
    with pytest.raises(ResearchStop):
        _verify_link(_URL, lambda _: links, "Measurements", _OTHER, card_sha256="a" * 64, **kwargs)


@pytest.mark.parametrize("goal,decoys", [(EN, 33), (PAGE, 95), (SITE, 31)])
def test_large_two_heading_lookup_shows_only_a_proven_match_and_reads_the_last_table(
    pages, goal, decoys
):
    html, visits = pages
    # Repeated unrelated tables or a verbose but smaller catalogue must not
    # leak into the model prompt. Both columns need to match in a single table.
    fake = grid("Object" if decoys != 31 else "X" * 92, "Y" * 92 if decoys == 31 else "Size (m)")
    html[_URL] = fake * decoys + grid(letter="Last")
    model = Answers({"table": 1}, _PICK)
    result = service(model).run(_URL, goal)
    assert result["ok"] and has_verified_outcome("browser_research", result), result
    assert visits == [_URL] and not model.answers
    offered = json.loads(model.messages[0])["visible_tables"]
    assert len(offered) == 1 and offered[0]["id"] == 1
    assert offered[0]["columns"] == [*NAMES, "Note"]
    assert [v for _, v in result["records"][0]["fields"]] == ["Last", "007", ""]


@pytest.mark.parametrize(
    "document",
    [
        grid(value="Other") * 95 + grid("Spatial"),
        grid() + grid("Other") * 94 + grid(letter="B"),
        grid("Other") * 33 + grid(value="Size (mm)</th><th>SIZE (mm)"),
        grid("Other") * 96 + grid(),
        "".join(grid(f"Category {i}") for i in range(32)) + grid(),
    ],
)
def test_large_joint_table_checks_all_candidates_before_proposing(pages, document):
    html, visits = pages
    html[_URL] = document
    model = Answers()
    result = service(model).run(_URL, PAGE)
    assert not result["ok"] and not model.messages and "records" not in result
    assert visits == [_URL]
    assert not has_verified_outcome("browser_research", result)


@pytest.mark.parametrize("goal", [EN, PAGE, SITE])
def test_joint_lookup_selects_one_complete_table_and_preserves_empty_positions(pages, goal):
    html, visits = pages
    html[_URL] = grid("Unrelated") + grid(value="Size (m)") + grid()
    model = Answers({"table": 2}, {"table": 3}, _PICK)
    result = service(model).run(_URL, goal)
    assert result["ok"] and not model.answers and visits == [_URL], result
    assert has_verified_outcome("browser_research", result)
    assert json.loads(model.messages[0])["required_columns"] == list(NAMES)
    assert list(result["plan"]["required_columns"]) == list(NAMES)
    assert [v for _, v in result["records"][0]["fields"]] == ["A", "007", ""]
    assert all(row["source"] == _URL for row in result["records"])


@pytest.mark.parametrize(
    "document",
    [
        grid("Unrelated") + grid(value="Length"),
        grid(value="Other") + grid(value="Another"),
        grid() + grid(),
        grid(value="Size (mm)</th><th>SIZE (mm)"),
        grid(value="Size (cm)") + "<div hidden>" + grid() + "</div>",
    ],
)
def test_no_merging_sibling_tables_or_choosing_one_of_multiple_matches(pages, document):
    html, visits = pages
    html[_URL] = document
    model = Answers()
    result = service(model).run(_URL, PAGE)
    assert (
        not result["ok"] and "records" not in result and not model.messages and visits == [_URL]
    ), result


@pytest.mark.parametrize("fault", ["none", "heading", "data", "url", "second", "duplicate"])
def test_resume_requires_the_original_route_and_both_columns(pages, fault):
    from runtime.execution.suckers.research_progress import research_progress_scope
    from runtime.platform.process.session import Session, session_scope
    from runtime.safety.approval.cancellation import CancellationSource, scoped_cancellation

    html, visits = pages
    html[_URL] = '<a href="near">Near matches</a><a href="far">Objects at scale</a>'
    html[_URL + "near"] = grid(value="Size (cm)")
    html[_URL + "far"] = grid()
    model = Answers({"visit": True}, {"table": 1}, _PICK)
    runner = service(model)
    session = Session(actor="test", thread_id="two-columns")
    cancel = CancellationSource()

    def pause(action, at, counts):
        if action == "collect":
            cancel.cancel(reason="pause test")

    with session_scope(session), scoped_cancellation(cancel.token), research_progress_scope(pause):
        before = runner.run(_URL, SITE)
    assert (
        before["status"] == "cancelled" and not model.answers and visits == [_URL, _URL + "far"]
    ), before
    visits.clear()
    if fault == "heading":
        html[_URL + "far"] = grid("Other")
    if fault == "data":
        html[_URL + "far"] = grid(letter="Z")
    if fault == "url":
        html[_URL] = html[_URL].replace("far", "different")
    if fault == "second":
        html[_URL + "far"] = grid(value="Size (cm)")
    if fault == "duplicate":
        html[_URL + "far"] *= 2
    with session_scope(session):
        result = runner.run(_URL, SITE, resume="last")
    assert bool(result["ok"]) == (fault == "none"), result
    assert visits == ([_URL] if fault == "url" else [_URL, _URL + "far"])
    if fault != "none":
        assert "records" not in result and "resume" not in result
    else:
        assert result["revalidated_pages"] == 1


SHORT = ("T°C", "η Pa·s")
FULL = ("T outside temperature °C", "η viscosity Pa·s")


@pytest.mark.parametrize("pattern", [PAGE, SITE, WIDER, EN])
def test_symbol_hint_is_not_a_selection_or_a_report_approval(pages, pattern):
    from runtime.execution.misc.computer_evidence import model_receipt, stop_message

    html, visits = pages
    html[_URL] = grid(
        "<span>T</span> <span>outside temperature</span> <span>°C</span>", FULL[1], "PRIVATE ROW"
    )
    goal = pattern.replace("Object", SHORT[0]).replace("Size (mm)", SHORT[1])
    model = Answers()
    response = service(model).run(_URL, goal)
    assert not response["ok"] and response["status"] == "needs_user_takeover", response
    assert response["heading_hint"] == [list(SHORT), list(FULL)]
    assert not model.messages and visits == [_URL]
    assert not any(
        k in response for k in ("resume", "records", "plan", "verification", "research_menu")
    )
    compact = model_receipt(response)
    assert compact["untrusted_page_data"] and model_receipt(compact) == compact
    from runtime.evals._computer_chat import _verify_clarification

    def display(doc, zh=True):
        return stop_message(response["status"], response["reason"], chinese=zh, receipt=doc)

    for doc in (response, compact):
        for zh in (True, False):
            answer = display(doc, zh)
            assert all(n in answer for n in (*SHORT, *FULL)), answer
            assert "PRIVATE" not in str(doc) + answer
            audit = {"message_checked": True}
            _verify_clarification(answer, doc, audit)
            assert audit["stop_verified"] and audit["visible_heading_suggestions"] == 2
            _verify_clarification(answer.replace(FULL[1], "*"), doc, audit)
            assert audit["stop_verified"] is False
    for tamper in (
        dict(response, events=response["events"][:-1]),
        dict(response, events=[dict(response["events"][-1], hint_sha256="0" * 64)]),
        dict(compact, heading_hint=[list(SHORT), [FULL[0], "η viscosity mPa·s"]]),
        dict(compact, heading_hint=[list(SHORT), [FULL[0], "η pressure Pa·s"]]),
        dict(compact, untrusted_page_data=False),
        dict(compact, resume="last"),
        dict(compact, reason="permission_revoked"),
    ):
        assert FULL[0] not in display(tamper) and "heading_hint" not in model_receipt(tamper)
    from types import SimpleNamespace

    from runtime.sensing.gateway._tool_bridge_loop_results import stop_automation

    def streamed(name="browser_research", suffix="", *, user=goal, url=_URL, redirected=False):
        call = SimpleNamespace(name=name, input={"url": url, "goal": goal})
        ctx = SimpleNamespace(
            intent=SimpleNamespace(normalized_goal=_URL + " " + user + suffix),
            round_tool_calls=[call],
            tool_result_blocks=[{"content": compact}],
            _automation_sections=0,
            _capture_steering=lambda **kw: False,
            _automation_steered=redirected,
            _external_cancellation_seen=False,
            _started_at=0,
            _total_in_tokens=1,
            _total_out_tokens=1,
            round_i=0,
            _finalize_native_trajectory=lambda **kw: None,
        )
        wire = list(stop_automation(ctx, response["status"], response["reason"]))
        assert wire[0][1] == wire[-1][2] == ctx.accumulated_text
        assert wire[1][1]["disposition"] == "failed"
        return ctx.accumulated_text

    assert FULL[1] in streamed()
    assert FULL[1] in streamed("browser_office_report", REPORT)
    assert FULL[1] not in streamed(user=goal.replace("T°C", "T°F"))
    assert FULL[1] not in streamed(url=_OTHER)
    assert FULL[1] not in streamed(redirected=True)
    assert FULL[1] not in streamed("computer_use_loop")
    exact = goal.replace(SHORT[0], FULL[0]).replace(SHORT[1], FULL[1])
    import hashlib

    from runtime.execution.suckers.research_rows import heading_edit_key

    key = hashlib.sha256(f"{_URL} {goal}\n{streamed()}\n{_URL} {exact}".encode()).hexdigest()
    assert compact["heading_edit_sha256"] == response["heading_edit_sha256"] == key
    assert json.dumps(compact).startswith(
        '{"ok": false, "status": "needs_user_takeover", "heading_edit_sha256": "' + key + '"'
    )
    assert _URL not in json.dumps(compact)
    assert "heading_edit_sha256" not in model_receipt(dict(compact, resume="last"))
    assert "heading_edit_sha256" not in model_receipt(dict(compact, heading_edit_sha256="bad"))
    assert heading_edit_key(_OTHER, goal, response) != key
    assert not heading_edit_key(_URL + "?q=private", goal, response)
    assert not heading_edit_key(_URL, goal + REPORT, response)
    assert not heading_edit_key(_URL, goal.replace(SHORT[0], "T°F"), response)
    other = service(Answers({"table": 1}, _PICK)).run(_URL, exact)
    assert visits == [_URL, _URL]
    assert other["ok"] and has_verified_outcome("browser_research", other), other
    assert "heading_hint" not in other and tuple(other["plan"]["required_columns"]) == FULL


@pytest.mark.parametrize(
    "invalid",
    [
        "η viscosity pa·s",
        "η viscosity mPa·s",
        "η viscosity Pa/s",
        "Η viscosity Pa·s",
        "η viscosity Pa·s extra",
        "η viscosity Pa·s\n",
        "η click here Pa·s",
        "η visit site Pa·s",
        "η 发送报告 Pa·s",
        "η secret Pa·s",
        "η 前往支付 Pa·s",
        "η https://test Pa·s",
        "η [run] Pa·s",
        "η vi\u200bscosity Pa·s",
        None,
        [],
        {},
        33,
    ],
)
def test_symbol_hint_never_rewrites_units_or_returns_an_instruction(invalid):
    from runtime.execution.misc.heading_hint import HeadingHint

    h = HeadingHint()
    h.observe("one", SHORT, [{"columns": [FULL[0], invalid]}])
    assert not h.receipt("off_topic_limit")


def test_symbol_hint_needs_an_unambiguous_table_and_stable_fields():
    from runtime.execution.misc.heading_hint import HeadingHint

    original = {"columns": list(FULL)}
    for entries in (
        [{"columns": [FULL[0]]}, {"columns": [FULL[1]]}],
        [original, original],
        [{"columns": [*FULL, FULL[0].upper()]}],
        [{"columns": [*FULL, "T average temperature °C"]}],
        [{"columns": [*FULL, ""]}],
    ):
        h = HeadingHint()
        h.observe("one", SHORT, entries)
        assert not h.receipt("off_topic_limit")
    h = HeadingHint()
    h.observe("one", SHORT, [original])
    assert h.receipt("table_target_missing") and not h.receipt("unsafe_navigation")
    h.observe("one", SHORT, [])
    h.observe("one", SHORT, [original])
    assert not h.receipt("directory_target_missing")
    h = HeadingHint()
    h.observe("one", SHORT, [original])
    h.observe("two", SHORT, [original])
    h.observe("one", SHORT, [original])
    assert not h.receipt("directory_target_missing")


def test_symbol_hint_ignores_transparent_text_and_exact_match_wins(pages):
    html, visits = pages
    goal = WIDER.replace("Object", SHORT[0]).replace("Size (mm)", SHORT[1])
    html[_URL] = grid(FULL[0], 'η <span style="opacity:0">viscosity</span> Pa·s')
    response = service(Answers()).run(_URL, goal)
    assert not response["ok"] and "heading_hint" not in response
    html[_URL] = grid(*FULL) + '<a href="/reports/figures/">Handbook</a>'
    html[_OTHER] = grid(*SHORT)
    model = Answers({"visit": True}, {"table": 1}, _PICK)
    response = service(model).run(_URL, goal)
    assert visits == [_URL, _URL, _OTHER] and not model.answers, response
    assert response["ok"] and "heading_hint" not in response
    assert tuple(response["plan"]["required_columns"]) == SHORT


def test_separate_row_menu_button_is_not_a_digit_or_a_truncated_value(pages):
    from runtime.evals._research_grade import _digest, _reference_table
    from runtime.execution.suckers.browser_research_dom import observe
    from runtime.execution.suckers.research_contract import RunLog

    def menu(key):
        return f'<button type="button" aria-haspopup="dialog" aria-label="View details for {key}">⋯</button>'

    def table(key):
        return (
            "<table><thead><tr><th>Object</th><th>Size (mm)</th></tr></thead><tbody>"
            f"<tr><th>{key}</th><td>15⋯</td></tr>"
            "<tr><th>07⋯</th><td>19</td></tr>"
            "</tbody></table>"
        )

    def read(page):
        return observe(
            page, "column", limit=2, target=("column", "Object"), required=NAMES, joint=True
        ).cells

    def reference(page):
        return _reference_table(page, 2, required_heading="Object", other_heading="Size (mm)")

    with research.entry.public_page(_URL, RunLog(lambda: False)) as page:
        valid = "01.20" + menu("01.20")
        page.set_content(table(valid))
        expected = (("01.20", "15⋯"), ("07⋯", "19"))
        assert read(page) == expected
        assert reference(page) == [
            (_digest(list(zip(NAMES, row, strict=True))), "", "") for row in expected
        ]
        assert page.locator("button").get_attribute("aria-expanded") is None
        for damaged in (
            valid.replace("dialog", "listbox"),
            valid.replace("for 01.20", "for 01.2"),
            valid.replace("for 01.20", "for 11.20"),
            valid.replace('type="button"', 'type="submit"'),
            valid.replace("aria-label", "title"),
            valid.replace(">⋯", "><span>⋯</span>"),
            valid.replace("01.20<", "<span>01.20</span><"),
        ):
            page.set_content(table(damaged))
            try:
                assert not read(page)
            except ResearchStop as exc:
                assert exc.code in ("invalid_table_shape", "table_target_missing")
            with pytest.raises(ValueError, match="reference row control unclear"):
                reference(page)
