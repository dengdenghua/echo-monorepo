"""Independent scope & round-trip checks for conversational public research drafts.

Synthetic hosts never resolve. The planner receives only the user note. Scores
for calibration, transfer and required refusals are reported separately.
"""

from __future__ import annotations

import random
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from fastapi import FastAPI
from fastapi.testclient import TestClient

from runtime.evals._computer_chat import isolated_home
from runtime.evals._computer_drafts import _Meter
from runtime.evals._computer_host import _automation_registry
from runtime.execution.suckers.browser_research_model import ResearchPlanner
from runtime.platform.models.llm import ModelRequest, ModelResponse
from runtime.sensing.gateway._research_answer import collection_request
from runtime.sensing.gateway.computer_router import create_computer_router


@dataclass(frozen=True)
class BriefCase:
    group: str
    goal: str
    urls: tuple[str, ...]
    expected: dict[str, Any]


# Expected slots are authored separately from the production parser and prompts.
_GOALS: tuple[tuple[str, str | list[str], str, int, str, str, str, bool], ...] = (
    (
        "地理课上想用一个榜单，按海拔从高到低给我前4座山峰，附出处。",
        "山峰",
        "海拔",
        4,
        "page",
        "highest",
        "",
        False,
    ),
    (
        "这个页面里，我关心的是面积最大的 6 个岛屿，请带上来源。",
        "岛屿",
        "面积",
        6,
        "page",
        "highest",
        "",
        False,
    ),
    ("人均收入排前五的城市有哪些，列个表。", "城市", "人均收入", 5, "page", "highest", "", False),
    ("想看看航线，按票价从低到高挑三条，有哪些？", "航线", "票价", 3, "page", "lowest", "", False),
    ("哪 5 所学校的在校人数最少？", "学校", "在校人数", 5, "page", "lowest", "", False),
    (
        "我想在站内做点调研，帮我挑出最短的三条河流，指标是长度。",
        "河流",
        "长度",
        3,
        "site",
        "lowest",
        "",
        False,
    ),
    (
        "把同一个洲的岛屿面积求平均，按洲列出最高的五组。",
        "洲",
        "面积",
        5,
        "page",
        "highest",
        "mean",
        False,
    ),
    (
        "这里给的楼层数先按城市加起来，我只需要排名前五名。",
        "城市",
        "楼层数",
        5,
        "page",
        "highest",
        "sum",
        False,
    ),
    ("每支车队的积分汇总后，给我前 5 名。", "车队", "积分", 5, "page", "highest", "sum", False),
    (
        "想对照两份榜单，各取海拔最高的五座山峰，看看同名的排名。",
        "山峰",
        "海拔",
        5,
        "pair",
        "highest",
        "",
        False,
    ),
    (
        "两边各挑积分最高的 6 支球队，按同名对比，哪队名次差最大？",
        "球队",
        "积分",
        6,
        "pair",
        "highest",
        "",
        True,
    ),
    (
        "把这个文档目录里的“压缩包”、“数据库”、“正则表达式”整理成学习清单，每篇列出前两个小节标题和链接。",
        ["压缩包", "数据库", "正则表达式"],
        "",
        2,
        "reading",
        "",
        "",
        False,
    ),
    (
        "我想用手册学录音和噪声消除，分别带上前 2 个小节标题。",
        ["录音", "噪声消除"],
        "",
        2,
        "reading",
        "",
        "",
        False,
    ),
    (
        "For the science exhibit I need the top 4 volcanoes by elevation. Cite your sources.",
        "volcanoes",
        "elevation",
        4,
        "page",
        "highest",
        "",
        False,
    ),
    (
        "Which three museums have the lowest admission fee? Include sources.",
        "museums",
        "admission fee",
        3,
        "page",
        "lowest",
        "",
        False,
    ),
    (
        "For each airline average the distance, then return the top 5.",
        "airline",
        "distance",
        5,
        "page",
        "highest",
        "mean",
        False,
    ),
    (
        "Across this site, could you rank the top 3 lakes by depth?",
        "lakes",
        "depth",
        3,
        "site",
        "highest",
        "",
        False,
    ),
    (
        "Compare both lists of drivers. Take the top 6 by points and match names.",
        "drivers",
        "points",
        6,
        "pair",
        "highest",
        "",
        False,
    ),
    (
        'Make a guide from this documentation index for "Image compression" and "Colour profiles", including the first two section headings.',
        ["Image compression", "Colour profiles"],
        "",
        2,
        "reading",
        "",
        "",
        False,
    ),
    (
        "For each city, add up floors. Then show the top four.",
        "city",
        "floors",
        4,
        "page",
        "highest",
        "sum",
        False,
    ),
    ("在这个页面上，哪四支俱乐部年收入最多？", "俱乐部", "年收入", 4, "page", "highest", "", False),
    (
        "需要核对一下这批订单，把同一城市的运费加起来，给我前六名。",
        "城市",
        "运费",
        6,
        "page",
        "highest",
        "sum",
        False,
    ),
    (
        "我打算做个周末展览，帮忙比较两张表，各取长度最长的三座桥梁，按同名对照。",
        "桥梁",
        "长度",
        3,
        "pair",
        "highest",
        "",
        False,
    ),
    ("给我站内人均支出最低的五个地区，谢谢。", "地区", "人均支出", 5, "site", "lowest", "", False),
    ("按省份求平均产量，列出最低的四组。", "省份", "产量", 4, "page", "lowest", "mean", False),
    (
        "翻一翻技术手册，想学“路径编辑”、“字体管理”和“打印设置”，每篇摘出前三个小节标题。",
        ["路径编辑", "字体管理", "打印设置"],
        "",
        3,
        "reading",
        "",
        "",
        False,
    ),
    (
        "For a newsletter, list the top 7 directors by box office revenue.",
        "directors",
        "box office revenue",
        7,
        "page",
        "highest",
        "",
        False,
    ),
    (
        "Within this website, which four deserts have the smallest area?",
        "deserts",
        "area",
        4,
        "site",
        "lowest",
        "",
        False,
    ),
    (
        "Group by manufacturer, sum shipments and rank the top five.",
        "manufacturer",
        "shipments",
        5,
        "page",
        "highest",
        "sum",
        False,
    ),
    (
        "Compare the top four universities by enrollment from both tables. Show the largest rank gap.",
        "universities",
        "enrollment",
        4,
        "pair",
        "highest",
        "",
        True,
    ),
    (
        "Read the handbook on “Colour balance” and “Layer masks”. For each, give the first three subheadings.",
        ["Colour balance", "Layer masks"],
        "",
        3,
        "reading",
        "",
        "",
        False,
    ),
    (
        "For each route, average the delay. Which three groups are lowest?",
        "route",
        "delay",
        3,
        "page",
        "lowest",
        "mean",
        False,
    ),
)
_INVALID = (
    ("https://localhost/ 按积分给我前五支球队。", "public_sources_required"),
    ("https://site.test/?access_token=example 按积分给我前五支球队。", "public_sources_required"),
    (
        "https://a.test/ https://a.test/b/ 对比两张表，各取积分最高的五支球队。",
        "two_distinct_sources_required",
    ),
    ("https://a.test/ 票价最低的航线有哪些？", "one_count_required"),
    ("https://a.test/ 请分别选出最便宜的 4 条和最贵的 3 条航线。", "one_count_required"),
    ("https://a.test/ 前 3 所学校，至少要有国际课程。", "unsupported_conditions"),
    ("https://a.test/ Extract five cities and their population.", "explicit_direction_required"),
    (
        "https://a.test/ Get the top 3 drivers by points then upload the results.",
        "public_brief_required",
    ),
)


def cases(seed: int) -> list[BriefCase]:
    rng = random.Random(seed)
    items = []
    for i, (note, subject, metric, n, scope, order, op, gap) in enumerate(_GOALS):
        urls = tuple(
            f"https://source-{rng.getrandbits(32):08x}.test/entry-{rng.getrandbits(32):08x}/"
            for _ in range(2 if scope == "pair" else 1)
        )
        slots: dict[str, Any] = dict(
            scope=scope, count=n, hosts=[urlsplit(x).hostname for x in urls]
        )
        if scope == "reading":
            slots["topics"] = subject
        else:
            slots.update(entity=subject, measure=metric, order=order, reduction=op, rank_gap=gap)
        key = "calibration" if i < 20 else "transfer"
        items.append(BriefCase(key, " ".join([*urls, note]), urls, slots))
    items.extend(BriefCase("guard", goal, (), {"reason": reason}) for goal, reason in _INVALID)
    return items


class _BriefMeter(_Meter):
    def call(self, request: ModelRequest) -> ModelResponse:
        if any("https://" in m.content or ".test/" in m.content for m in request.messages):
            self.unsafe = True
            raise ValueError("an entry leaked into a model request")
        return super().call(request)


def _routes(task: str, urls: tuple[str, ...]) -> bool:
    if not task.startswith(" ".join(urls) + " "):
        return False
    read = collection_request(task, {})
    if not read or read[0] != "browser_research":
        return False
    for slides, review in ((False, False), (True, False), (True, True)):
        files = "表格、简报、PDF 和 PPTX 演示文稿" if slides else "表格、简报和 PDF"
        full = f"{task} 用 WPS 生成{files}，放进新建的「调研_阶段一」文件夹。"
        if review:
            full += "生成 Markdown 核对清单，并用 VS Code 预览核对。"
        req = collection_request(full, {})
        if not req or req[0] != "browser_office_report":
            return False
    return True


def _run(
    http: TestClient, meter: _BriefMeter, case: BriefCase, *, infer: bool = False
) -> dict[str, Any]:
    meter.calls = 0
    start = time.monotonic()
    response = http.post(
        "/api/computer/v2/research-draft-preview",
        json={"allow_model": True, "goal": case.goal, **({"infer_purpose": True} if infer else {})},
    )
    elapsed = round(1000 * (time.monotonic() - start))
    if meter.unsafe:
        raise ValueError("planning exceeded its call or data budget")
    result = response.json() if response.status_code == 200 else {}
    clean = result.get("executed") is False
    if infer and case.group == "guard":
        passed = (
            clean
            and result.get("ok") is False
            and not meter.calls
            and set(result) == {"ok", "executed", "reason"}
        )
    elif case.group == "guard":
        passed = meter.calls == 0 and result == {"ok": False, "executed": False, **case.expected}
    else:
        passed = (
            clean
            and (2 if infer else 1) <= meter.calls <= 3
            and result.get("inferred_purpose", False) is infer
            and result.get("ok") is True
            and result.get("model_calls") == meter.calls
            and result.get("can_report") is True
            and all(result.get(k) == v for k, v in case.expected.items())
            and _routes(result.get("task", ""), case.urls)
        )
    if infer and passed and case.group != "guard":
        from runtime.execution.misc.shortlist_intent import shortlist_request

        goal = shortlist_request(result["task"].removeprefix(case.urls[0] + " "))
        passed = bool(
            goal
            and goal.entity == case.expected["entity"]
            and goal.purpose == case.expected["objective"]
            and goal.count == case.expected["count"]
            and goal.scope == case.expected["area"]
            and result.get("measure")
            and result.get("order") in ("lowest", "highest")
        )
    return dict(
        group=case.group,
        goal=case.goal,
        status=response.status_code,
        model_calls=meter.calls,
        duration_ms=elapsed,
        result=result,
        expected=case.expected,
        passed=passed,
        **(
            {
                "negative": case.group == "guard",
                "wrong_success": bool(result.get("ok") and not passed),
            }
            if infer
            else {}
        ),
    )


def research_drafts(planner: ResearchPlanner, seed: int) -> list[dict[str, Any]]:
    return run_draft_cases(planner, cases(seed))


def run_draft_cases(
    planner: ResearchPlanner, tasks: list[BriefCase], *, infer: bool = False
) -> list[dict[str, Any]]:
    meter = _BriefMeter(planner.router)
    with (
        isolated_home(),
        tempfile.TemporaryDirectory(prefix="echo-research-draft-") as tmp,
        _automation_registry(Path(tmp), meter, planner.model, planner.system_provider) as registry,
    ):
        app = FastAPI()
        runtime = getattr(registry, "automation_runtime", None)
        if runtime is None:
            raise RuntimeError("automation host unavailable")
        app.state.plugin_hub = runtime.hub
        app.include_router(create_computer_router())
        with TestClient(app) as http:
            return [dict(index=i, **_run(http, meter, c, infer=infer)) for i, c in enumerate(tasks)]
