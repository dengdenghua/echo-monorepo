"""Bilingual batch regressions where switching the source changes the expected graph.

Each pair differs only in the two source names in the per-file clauses.
Filenames, link numbers and the reference graph are not in the model prompt.
"""

from __future__ import annotations

from collections.abc import Iterator

# Role, formats, source / per-file / summary / optional final titles.
_SCENES = (
    (
        "purchase",
        ("CSV", "TSV", "MD", "PDF"),
        ("order", "invoice", "item", "detail", "journal", "ledger", "folio"),
    ),
    (
        "printing",
        ("MD", "TXT", "DOCX", "PDF"),
        ("contract", "brief", "comment", "annotation", "guide", "booklet", "package"),
    ),
    (
        "field",
        ("JSON", "CSV", "XLSX", ""),
        ("station", "sample", "observation", "reading", "index", "summary", ""),
    ),
    (
        "studio",
        ("PNG", "JPG", "PDF", ""),
        ("design", "drawing", "thumbnail", "proof", "catalogue", "collection", ""),
    ),
    (
        "archive",
        ("TXT", "MD", "DOCX", "PDF"),
        ("report", "letter", "note", "abstract", "register", "dossier", "record"),
    ),
    (
        "logistics",
        ("XLSX", "CSV", "TSV", "MD"),
        ("shipment", "return", "line", "row", "register", "manifest", "review"),
    ),
    (
        "seminar",
        ("MD", "MD", "DOCX", ""),
        ("lesson", "project", "outline", "comment", "handout", "workbook", ""),
    ),
    (
        "meeting",
        ("TXT", "MD", "PDF", ""),
        ("plan", "record", "outline", "memo", "booklet", "report", ""),
    ),
    (
        "采编",
        ("TXT", "MD", "DOCX", "PDF"),
        ("访谈", "证词", "摘记", "附注", "选集", "索引", "专刊"),
    ),
    (
        "入库",
        ("CSV", "TSV", "XLSX", "MD"),
        ("收货单", "发货单", "明细", "凭证", "总账", "登记簿", "月报"),
    ),
    ("测绘", ("JSON", "CSV", "XLSX", ""), ("测点", "地块", "坐标表", "记录", "总表", "汇编", "")),
    ("画册", ("PNG", "JPG", "PDF", ""), ("插画", "海报", "缩略图", "样张", "图集", "手册", "")),
    (
        "档案",
        ("MD", "TXT", "DOCX", "PDF"),
        ("调令", "函件", "摘录", "批注", "汇编", "目录", "年鉴"),
    ),
    (
        "物料",
        ("XLSX", "CSV", "TSV", "MD"),
        ("存货", "耗材", "报价", "成本", "台账", "清册", "简报"),
    ),
    ("讲义", ("MD", "MD", "DOCX", ""), ("教案", "题库", "提要", "讲评", "教材", "练习册", "")),
    ("法律", ("DOCX", "TXT", "PDF", ""), ("条文", "判例", "简述", "点评", "注释本", "文集", "")),
)


def _each(zh: bool, style: int, source: str, target: str, kind: str) -> str:
    if zh:
        return (
            f"给每份{source}单独写一份{target} {kind}。",
            f"每份{source}转成一份{target} {kind}。",
            f"为每份{source}制作一份{target} {kind}。",
            f"将每份{source}导出成一份{target} {kind}。",
        )[style]
    return (
        f"Write one {kind} {target} for each {source}.",
        f"For each {source}, generate one {kind} {target}.",
        f"Turn each {source} into one {kind} {target}.",
        f"Export each {source} as one {kind} {target}.",
    )[style]


def _cases() -> Iterator[tuple[str, str, str, str]]:
    for i, (name, formats, titles) in enumerate(_SCENES):
        base, step, report, final = formats
        left, right, a, b, first, second, end = titles
        zh = not name.isascii()
        if final:
            n, m = 2, 2
        else:
            n, m = (3, 2) if i % 2 == 0 else (2, 3)
        numbers = {2: "2", 3: "3"}
        if not i % 2:
            numbers = {2: "两", 3: "三"} if zh else {2: "two", 3: "three"}
        if zh:
            intro = f"先制作{numbers[n]}份{left} {base} 和{numbers[m]}份{right} {base}。"
            merge_a = f"合并所有{a}生成一份{first} {report}。"
            merge_b = f"把全部{b}合并成一份{second} {report}。"
            finish = f"用{second}和{first}生成一份{end} {final}。"
        else:
            intro = f"Prepare {numbers[n]} {base} {left}s and {numbers[m]} {base} {right}s."
            merge_a = f"Combine all {a}s into one {report} {first}."
            merge_b = f"Merge all {b}s into one {report} {second}."
            finish = f"Use {second} and {first} to make one {final} {end}."
        joins = [merge_b, merge_a] if i % 3 else [merge_a, merge_b]
        for swap in (False, True):
            x, y = (right, left) if swap else (left, right)
            parts = [intro, _each(zh, i % 4, x, a, step), _each(zh, i % 4, y, b, step), *joins]
            if final:
                parts.append(finish)
            goal = ("" if zh else " ").join(parts)

            # Build a reference graph using only positions in the two input
            # ranges. No runtime feature extraction or title matching here.
            labels = [left] * n + [right] * m
            keys = [base.lower()] * (n + m)
            sources = [range(1, n + 1), range(n + 1, n + m + 1)]
            if swap:
                sources.reverse()
            totals = []
            for title, aggregate, refs in zip((a, b), (first, second), sources, strict=True):
                positions = []
                for index in refs:
                    labels.append(title)
                    keys.append(f"{step.lower()}:[{index}]")
                    positions.append(str(len(keys)))
                totals.append((aggregate, ",".join(positions)))
            if i % 3:
                totals.reverse()
            for title, positions_text in totals:
                labels.append(title)
                keys.append(f"{report.lower()}:[{positions_text}]")
            if final:
                labels.append(end)
                keys.append(f"{final.lower()}:[{len(keys) - 1},{len(keys)}]")
            yield name + ("-b" if swap else "-a"), goal, "|".join(keys), " ".join(labels)


EXCHANGE_CASES = tuple(_cases())
