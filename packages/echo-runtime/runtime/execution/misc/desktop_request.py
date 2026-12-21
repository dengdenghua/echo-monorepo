"""Recognize an explicit list of new files in an open Windows workflow."""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import PureWindowsPath
from typing import Any

from .desktop_intent import is_desktop_continuation, previous_user_text, requests_table_rebuild
from .desktop_rows import IMPORT_TABLES, RowMatch, split_checks, validate_dialogs, wants_dialogs
from .desktop_survey import survey_titles

MAX_DESKTOP_FILES = 12

_HEADER = re.compile(
    r"(?:(?:请|请帮我)?(?:在|用|使用|通过)\s*(?:已打开的|打开的)?\s*Windows\s*"
    r"(?:桌面)?(?:窗口|应用|程序)(?:中|里)?[，,\s]*(?:创建|新建|生成|制作|导出)(?:下列|以下|这些)?文件"
    r"|(?:please\s+)?(?:in|using|use)\s+(?:the\s+)?(?:open\s+)?Windows\s+(?:desktop\s+)?"
    r"(?:apps|applications|windows)(?:\s+to)?[,\s]+(?:create|generate|export|make)\s+"
    r"(?:(?:these|the following|the)\s+)?(?:new\s+)?files)"
    r"\s*[:：]\s*(.{1,1200})",
    re.I,
)
_FILENAME = re.compile(
    r"(?![. -])[\w .-]{1,84}\.(?:xlsx|docx|pptx|pdf|txt|csv|tsv|md|json|png|jpe?g)", re.I
)
# Only a dedicated, local creation task can use the small first-turn catalog.
_EXTRA = re.compile(
    r"https?://|[/\\@]|[?？]|删除|覆盖|替换|密码|账号|登录|支付|上传|下载|邮件|发送|提交|发布|"
    r"不要|禁止|无需|不用|暂不|只想|只需|只看|先别|不得|不许|不执行|跳过|除外|(?:仅|只)(?:预览|规划|分析|建议|输出步骤)|只读|模拟|"
    r"待办|\b(?:todo_write|todos?|to-do|delete|overwrite|replace|password|login|upload|download|mail|email|submit|send|"
    r"publish|instead|skip|except|preview only|only (?:preview|plan|explain)|dry[ -]?run|read.only|no|not|never|don['’]t|simulate|shell|powershell|cmd)\b",
    re.I,
)
_OTHER_FILE = re.compile(r"[\w-]\.[a-z][a-z0-9]{0,11}(?![a-z0-9_-])", re.I)


_REVIEW = re.compile(
    r"(?:核验完第\s*(?P<zh>[0-9]{1,2}(?:\s*[、,，]\s*[0-9]{1,2})*)\s*份文件后暂停，等我说继续。"
    r"|Pause after verifying files?\s+(?P<en>[0-9]{1,2}(?:(?:\s*,\s*|\s+and\s+)[0-9]{1,2})*)"
    r"\s+and wait for me to continue\.)",
    re.I,
)
_IMPORT_REVIEW = re.compile(
    r"(?:生成最终汇总文件时，导入\s*(?P<zh>[1-7])\s*份来源表后暂停，等我说继续。"
    r"|When producing the final merged file, pause after importing (?P<en>[1-7]) "
    r"source tables? and wait for me to continue\.)$",
    re.I,
)
_PAUSE = re.compile(r"暂停|等我说继续|\bpause\b|\bwait for me to continue\b", re.I)


def requests_review(text: str) -> bool:
    """Detect a requested pause even when a malformed file request cannot be projected."""
    pieces = re.split(r"\r?\n|。|(?<=\.)[ \t]+", text.strip(), maxsplit=1)
    return len(pieces) == 2 and bool(
        _HEADER.fullmatch(pieces[0].strip())
        and (_PAUSE.search(pieces[1]) or local_review(pieces[1]))
    )


LOCAL_REVIEW = (
    "允许 Echo 在工作区加密暂存进度 30 分钟，重启 Echo 后可继续。",
    "Allow Echo to keep an encrypted checkpoint in this workspace for 30 minutes across Echo restarts.",
)


def local_review(text: str) -> bool:
    """Only valid as a suffix of a requested table review under split_reviews."""
    return any(s in text for s in LOCAL_REVIEW)


def import_review(instructions: str) -> int:
    """The import pause is a separate milestone from saving any file."""
    lines = instructions.strip().splitlines()
    if len(lines) < 3 or lines[-1].strip() not in IMPORT_TABLES:
        return 0
    clause = lines[-2].strip()
    for suffix in LOCAL_REVIEW:
        clause = clause.removesuffix(suffix).strip()
    match = _IMPORT_REVIEW.search(clause)
    return int(match["zh"] or match["en"]) if match else 0


def final_merge(matches: tuple[tuple[int, RowMatch], ...], after: int) -> int:
    """The checked graph is acyclic and covers the full manifest.
    Its only sink must depend transitively on every other file.
    """
    used = {src for _, rule in matches for src in rule.sources}
    sinks = [(i, rule) for i, rule in matches if i not in used]
    if len(sinks) != 1 or not 0 < after < len(sinks[0][1].sources):
        raise ValueError("a review requires an unfinished, unique final merge")
    return sinks[0][0]


def split_reviews(instructions: str, total: int) -> tuple[str, tuple[int, ...]]:
    """Bind milestones to counts, never to untrusted text or file ordering.

    A dedicated line immediately before the optional import directive and
    row checks stays in the authenticated request, not in the planning prompt.
    """
    if not _PAUSE.search(instructions):
        if local_review(instructions):
            raise ValueError("local recovery requires a review point")
        return instructions, ()
    lines = instructions.strip().splitlines()
    index = len(lines) - 1
    if lines[index].strip() in IMPORT_TABLES:
        index -= 1
    clause = lines[index].strip() if index > 0 else ""
    if local_review(instructions):
        suffix = next((s for s in LOCAL_REVIEW if clause.endswith(s)), "")
        if not suffix or lines[-1].strip() not in IMPORT_TABLES:
            raise ValueError("local recovery requires table dialogs and an explicit review")
        clause = clause.removesuffix(suffix).strip()
    importing = _IMPORT_REVIEW.search(clause)
    if importing:
        if total < 3 or lines[-1].strip() not in IMPORT_TABLES:
            raise ValueError("an import pause requires table dialogs")
        clause = clause[: importing.start()].strip()
    match = _REVIEW.fullmatch(clause) if clause else None
    if not match and (not importing or clause):
        raise ValueError("invalid desktop pause instruction")
    del lines[index]
    clean = "\n".join(lines).strip()
    raw = re.findall(r"[0-9]+", match["zh"] or match["en"]) if match else []
    points = tuple(int(s) for s in raw)
    if (
        not clean
        or _PAUSE.search(clean)
        or local_review(clean)
        or any(s.startswith("0") for s in raw)
        or points != tuple(sorted(set(points)))
        or (points and not 0 < points[0] <= points[-1] < total)
        # A file-count preview must identify a unique review phase.
        or (importing and total - 1 in points)
    ):
        raise ValueError("invalid desktop pause instruction")
    return clean, points


@dataclass(frozen=True)
class DesktopRequest:
    instructions: str
    paths: tuple[str, ...]
    resume: bool
    row_matches: tuple[tuple[int, RowMatch], ...] = ()

    @property
    def inspection_windows(self) -> tuple[str, ...]:
        return survey_titles(self.instructions)

    @property
    def table_dialogs(self) -> bool:
        return wants_dialogs(self.instructions)

    @property
    def encrypted_review(self) -> bool:
        return local_review(self.instructions)

    @property
    def pause_after(self) -> tuple[int, ...]:
        return split_reviews(self.instructions, len(self.paths))[1]

    @property
    def import_after(self) -> int:
        return import_review(self.instructions)

    @property
    def review_points(self) -> tuple[int, ...]:
        return self.pause_after + ((len(self.paths) - 1,) if self.import_after else ())

    def conditions(self) -> dict[str, Any]:
        files: list[dict[str, Any]] = [{"path": path} for path in self.paths]
        for dest, rule in self.row_matches:
            files[dest - 1]["match_rows"] = rule.spec()
        return {"kind": "files", "files": files}

    def comparisons(self) -> list[dict[str, Any]]:
        """Only literal filenames and columns. No observation or completion claim."""
        return [
            dict(
                target=self.paths[k - 1],
                sources=[self.paths[j - 1] for j in rule.sources],
                columns=list(rule.columns),
            )
            for k, rule in self.row_matches
        ]


def is_desktop_filename(name: str) -> bool:
    """A single new local filename that can also be filled in a Save As dialog."""
    return bool(
        _FILENAME.fullmatch(name) and ".." not in name and not PureWindowsPath(name).is_reserved()
    )


_CHECKLIST = re.compile(r"任务清单|\bchecklist\b", re.I)


def _listed_checklist_conversion(paths: tuple[str, ...], instructions: str) -> bool:
    """An enumerated local document may keep its name across a conversion.

    Require the entire declaration, every corresponding filename and each
    dependency to agree. A second mention alone never establishes consent
    for another file or a separate task list.
    """
    n = len(paths) // 2
    if not 2 <= n <= 6 or not instructions:
        return False
    original, converted = paths[:n], paths[n : 2 * n]
    names = [p.rsplit(".", 1)[0] for p in original]
    src, dst = (p.rsplit(".", 1)[1].lower() for p in (original[0], converted[0]))
    if src == dst or not {src, dst} <= {"txt", "md", "docx", "csv", "tsv", "xlsx"}:
        return False
    if not any(name.lower() in {"checklist", "任务清单"} for name in names):
        return False
    if any(not re.fullmatch(r"[a-zA-Z]{2,18}|[\u3400-\u9fff]{2,10}", name) for name in names):
        return False
    if any(
        a.lower() != f"{name}.{src}".lower() or b.lower() != f"{name}.{dst}".lower()
        for name, a, b in zip(names, original, converted, strict=True)
    ):
        return False

    goal, *lines = instructions.splitlines()
    expected = [f"{b} 依赖 {a}。" for a, b in zip(original, converted, strict=True)]
    en_count = rf"(?:{n}|{('two', 'three', 'four', 'five', 'six')[n - 2]})"
    zh_count = rf"(?:{n}|{'两三四五六'[n - 2]})"
    en_list = ", ".join(r"an? " + name for name in names[:-1]) + r",? and an? " + names[-1]
    zh_list = "、".join(names[:-1]) + "和" + names[-1]
    source = r"(?:MD|Markdown)" if src == "md" else src
    target = r"(?:MD|Markdown)" if dst == "md" else dst
    en = (
        rf"(?:write|make|prepare|create) {en_count} {source} files, {en_list}\. "
        rf"(?:convert|export|save) each (?:to|into|as) {target} "
        r"(?:using|with) the (?:same|original) name\."
    )
    zh = (
        rf"(?:准备|写|生成|创建){zh_count}份 *{source}，分别[为是]{zh_list}。"
        rf"每份(?:转换为|转为|转成|导出为)同名 *{target}。"
    )
    if len(paths) % 2:
        title, kind = paths[-1].rsplit(".", 1)
        if kind.lower() in {src, dst} or not re.fullmatch(
            r"[a-zA-Z]{2,18}|[\u3400-\u9fff]{2,10}", title
        ):
            return False
        expected.append(paths[-1] + " 依赖 " + " 和 ".join(converted) + "。")
        en += (
            rf" (?:make|create|write|prepare) an? {kind} {title} from all {en_count} "
            rf"(?:{target} files|{'notes' if dst in {'txt', 'md'} else 'documents' if dst == 'docx' else 'workbooks' if dst == 'xlsx' else 'tables'})\."
        )
        zh += rf"(?:将|把)这{zh_count}份 *{target} *文件(?:合并|汇总)成一份 *{kind} *{title}。"
    return lines == expected and bool(re.fullmatch(en, goal, re.I) or re.fullmatch(zh, goal, re.I))


def _file_checklist(paths: tuple[str, ...], remainder: str, instructions: str = "") -> bool:
    """Distinguish a named local document from a separate todo request."""
    matches = [p for p in paths if _CHECKLIST.search(p)]
    if not matches:
        return not _CHECKLIST.search(remainder)
    if len(matches) == 2:
        return _listed_checklist_conversion(paths, instructions)
    if len(matches) != 1 or not (
        output := re.fullmatch(
            r"(checklist|任务清单)\.(txt|md|docx|csv|tsv|xlsx)", matches[0], re.I
        )
    ):
        return False
    # All filename mentions have already been checked and removed from
    # remainder. Allow a matching type declaration and a later reference
    # within an explicit transformation. No other occurrence is authorized.
    if not _CHECKLIST.search(remainder):
        return True
    noun, ext = map(re.escape, output.groups())
    if ext.casefold() == "md":
        ext = r"(?:md|markdown)"
    typed = re.search(rf"\b{ext}[ \t]+{noun}\b|{noun}[ \t]+{ext}\b", remainder, re.I)
    if not typed or _CHECKLIST.search(remainder[: typed.start()]):
        return False
    after = remainder[typed.end() :]
    source = (
        rf"\b(?P<action>(?:use|combine|merge) +(?:the +)?(?:[\w -]{{1,52}} and +)?(?:the +)?)"
        rf"{noun}(?= +to +(?:generate|create|build|make|produce)\b)"
    )
    # A postposed source is permissible only at the end of a typed
    # transformation, e.g. "make a PDF appendix from the checklist."
    after = re.sub(
        rf"\b((?:make|build|write|draft|create|generate|produce) +(?:one|an?) +"
        rf"(?:pdf|md|docx|csv|tsv|xlsx|txt|png|pptx|json)\b(?: +[a-z-]{{2,18}}){{0,3}} +from +the +)"
        rf"{noun}(?=\s*(?:[.!;]|$))",
        r"\1",
        after,
        flags=re.I,
    )
    # Preserve any other input names when screening the rest of the request.
    return not _CHECKLIST.search(re.sub(source, r"\g<action>", after, flags=re.I))


def desktop_request(goal: str, context: dict[str, Any] | None = None) -> DesktopRequest | None:
    """Extract only literal names. No order, app, dependency or UI action is inferred."""
    if not isinstance(goal, str) or not goal or len(goal) > 2400:
        return None
    resume = is_desktop_continuation(goal)
    text = previous_user_text(goal, context, is_desktop_continuation) if resume else goal
    # Also accept a single paragraph. A period in a filename is not a
    # sentence boundary. Retain every subsequent instruction verbatim.
    parts = re.split(r"\r?\n|。|(?<=\.)[ \t]+", text.strip(), maxsplit=1)
    if len(parts) != 2:
        return None
    header, body = parts
    instructions = body.strip()
    match = _HEADER.fullmatch(header.strip())
    if not match or not instructions or _EXTRA.search(text):
        return None
    names = match[1].strip().removesuffix("。").removesuffix(".")
    paths = tuple(part.strip() for part in re.split(r"(?:[、,，;；]|\s+and\s+)", names, flags=re.I))
    if not 2 <= len(paths) <= MAX_DESKTOP_FILES or len({p.casefold() for p in paths}) != len(paths):
        return None
    try:
        instructions, row_matches = split_checks(instructions, paths)
        validate_dialogs(instructions, paths, row_matches)
        plan, _ = split_reviews(instructions, len(paths))
        if importing := import_review(instructions):
            final_merge(row_matches, importing)
        if requests_table_rebuild(goal) and not (importing and local_review(instructions)):
            return None
        if survey_titles(plan):
            content = plan.splitlines()[1:]
            if content and content[-1].strip() in IMPORT_TABLES:
                content.pop()
            if not "\n".join(content).strip():
                return None
    except ValueError:
        return None
    remainder = instructions
    for path in sorted(paths, key=len, reverse=True):
        if not is_desktop_filename(path):
            return None
        remainder, count = re.subn(
            r"(?<![\w.-])" + re.escape(path) + r"(?![\w-]|\.[\w])",
            " ",
            remainder,
            flags=re.I | re.ASCII,
        )
        if not count:
            return None
    if _OTHER_FILE.search(remainder) or not _file_checklist(paths, remainder, instructions):
        return None
    return DesktopRequest(instructions, paths, resume, row_matches)
