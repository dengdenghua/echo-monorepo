"""Paired draft checks for item identity through conversion and consolidation.

Within a pair, change the named sources but keep the requested graph fixed.
All names are ordinary task text. Only the reviewer sees the expected cues.
"""

from __future__ import annotations

from typing import Any

# Different names on the same graph. Each item needs its own matching
# derivative. A final summary consumes every derivative, never the originals.
_Scenario = tuple[str, str, str, str, str, tuple[str, ...], tuple[str, ...]]
SCENARIOS: tuple[_Scenario, ...] = (
    (
        "csv",
        "xlsx",
        "docx",
        "分别制作{names}两份 CSV。每份各转成一份 XLSX，沿用对应名称。最后用两份工作簿写成一份 DOCX 简报。",
        "简报",
        ("销量", "库存"),
        ("支出", "收入"),
    ),
    (
        "png",
        "jpg",
        "pptx",
        "先分别生成{names}两张 PNG。把每张图各转成同名 JPG，把两张照片插入同一份 PPTX 图集。",
        "图集",
        ("海面", "天空"),
        ("草甸", "高原"),
    ),
    (
        "txt",
        "md",
        "docx",
        "写两份 TXT，分别是{names}。把每份单独转成同名 Markdown 文件，再将两份笔记整理成一份 DOCX 手册。",
        "手册",
        ("导读", "索引"),
        ("序言", "附录"),
    ),
    (
        "tsv",
        "csv",
        "xlsx",
        "需要两份 TSV，分别为{names}。每份转为同名 CSV，再把两份 CSV 合成一份 XLSX 总表。",
        "总表",
        ("公路", "铁路"),
        ("西区", "南区"),
    ),
    (
        "csv",
        "xlsx",
        "pptx",
        "为{names}各做一份 CSV。每份分别做成一份同名 XLSX 工作簿。根据全部工作簿生成一份 PPTX 周报。",
        "周报",
        ("码头", "车站", "机场"),
        ("制造", "采购", "物流"),
    ),
    (
        "txt",
        "md",
        "docx",
        "请分别写{names}三份 TXT。将每一份转成同名 Markdown 文稿，再把三份文稿做成一份 DOCX 文集。",
        "文集",
        ("序曲", "间奏", "终章"),
        ("春耕", "夏种", "秋收"),
    ),
    (
        "xlsx",
        "pdf",
        "txt",
        "先准备三份 XLSX，分别是{names}。每个工作簿单独导出成同名 PDF，最后列出这三份打印件，生成一份 TXT 目录。",
        "目录",
        ("预算", "结算", "清单"),
        ("运输", "仓储", "包装"),
    ),
    (
        "md",
        "docx",
        "pdf",
        "先写两份 MD，一份{a}，一份{b}。每份单独转为同名 DOCX，再将两份文稿合并为一份 PDF 年鉴。",
        "年鉴",
        ("前言", "年表"),
        ("活动", "赛事"),
    ),
    (
        "txt",
        "md",
        "docx",
        "Create two TXT files, a {a} and a {b}. Convert each to its own Markdown file with the same name. Merge the two into a DOCX handbook.",
        "handbook",
        ("schedule", "brochure"),
        ("review", "transcript"),
    ),
    (
        "csv",
        "xlsx",
        "pptx",
        "Make two CSV files, an {a} and an {b}. Turn each into a separate XLSX workbook with the same stem. Use both workbooks for a PPTX overview.",
        "overview",
        ("estimate", "invoice"),
        ("audit", "inventory"),
    ),
    (
        "tsv",
        "csv",
        "xlsx",
        "Create separate TSV files for {names}. Convert each to its own CSV under the same name. Combine both CSV files into one XLSX ledger.",
        "ledger",
        ("Oslo", "Dublin"),
        ("Madrid", "Stockholm"),
    ),
    (
        "png",
        "jpg",
        "pptx",
        "Create one PNG each for {names}. Convert each to a separate JPG with the original name. Put the two photos in one PPTX album.",
        "album",
        ("Cairo", "Lima"),
        ("Vienna", "Lisbon"),
    ),
    (
        "txt",
        "md",
        "docx",
        "Write three TXT files, a {a}, a {b}, and a {c}. Convert each to Markdown using the original name. Make a DOCX manual from all three notes.",
        "manual",
        ("guide", "glossary", "tutorial"),
        ("preface", "summary", "checklist"),
    ),
    (
        "csv",
        "xlsx",
        "docx",
        "Create separate CSV files for {names}. Convert each one into its own XLSX with the same name. Use all the workbooks to write one DOCX review.",
        "review",
        ("Venice", "Bristol", "Riga"),
        ("Kyoto", "Seoul", "Manila"),
    ),
    (
        "md",
        "docx",
        "pdf",
        "Create two MD files named {names}. Turn each into a separate DOCX retaining its name. Combine the documents into a single PDF catalogue.",
        "catalogue",
        ("Rivers", "Forests"),
        ("Lakes", "Hills"),
    ),
    (
        "xlsx",
        "pdf",
        "txt",
        "Make three XLSX workbooks named {names}. Export each as a PDF with a matching name. Create one TXT index of the three PDFs.",
        "index",
        ("Fare", "Lodging", "Meals"),
        ("Ports", "Trains", "Hotels"),
    ),
)


def _cases() -> tuple[tuple[str, str, str, str], ...]:
    result = []
    for i, (source, middle, output, prompt, aggregate, *variants) in enumerate(SCENARIOS):
        for j, labels in enumerate(variants):
            n = len(labels)
            steps = [source] * n + [f"{middle}:{k + 1}" for k in range(n)]
            steps.append(output + ":" + "".join(str(k) for k in range(n + 1, 2 * n + 1)))
            names = (
                "、".join(labels[:-1]) + "和" + labels[-1]
                if not prompt.isascii()
                else ", ".join(labels[:-1]) + (", and " if n > 2 else " and ") + labels[-1]
            )
            goal = prompt.format(a=labels[0], b=labels[1], c=labels[-1], names=names)
            terms = " ".join((*labels, *labels, aggregate))
            result.append((f"identity{i + 1:02}{j}", goal, "|".join(steps), terms))
    return tuple(result)


IDENTITY_CASES = _cases()


# Only the source of the final report changes within a pair. Each
# intermediate is still a requested deliverable even if it has no consumer.
_LINEAGE = (
    (
        "制作两份 TXT，分别是景物和解说。每份转成同名 MD。",
        "txt",
        "md",
        "docx",
        "景物 解说 导览",
        "将{what}合并成一份 DOCX 导览。",
    ),
    (
        "先分别生成支流、湖泊和水库三份 CSV。每份各转为同名 XLSX。",
        "csv",
        "xlsx",
        "pptx",
        "支流 湖泊 水库 流域",
        "根据{what}制作一份 PPTX 流域分析。",
    ),
    (
        "先写两份 MD，一份舞台，一份灯光。每份单独转为同名 DOCX。",
        "md",
        "docx",
        "pdf",
        "舞台 灯光 策划书",
        "最后用{what}合并成一份 PDF 策划书。",
    ),
    (
        "需要两份 TSV，分别为城区和郊区。每份分别转成同名 CSV。",
        "tsv",
        "csv",
        "xlsx",
        "城区 郊区 分布",
        "把{what}汇总到一份 XLSX 分布表。",
    ),
    (
        "Create two TXT files, a syllabus and a timetable. Turn each into a separate MD file with the same name.",
        "txt",
        "md",
        "docx",
        "syllabus timetable curriculum",
        "Combine {what} into a DOCX curriculum.",
    ),
    (
        "Make three CSV files named Cedar, Walnut, and Oak. Convert each into its own XLSX workbook with the same name.",
        "csv",
        "xlsx",
        "docx",
        "Cedar Walnut Oak costs",
        "Use {what} to write a DOCX costs report.",
    ),
    (
        "Create separate PNG files for Milan and Turin. Convert each to a JPG with the same name.",
        "png",
        "jpg",
        "pptx",
        "Milan Turin tour",
        "Put {what} in a PPTX tour.",
    ),
    (
        "Write three Markdown files named North, South, and West. Export each as a DOCX retaining its name.",
        "md",
        "docx",
        "pdf",
        "North South West journal",
        "Create one PDF journal from {what}.",
    ),
)


def _lineage() -> tuple[tuple[str, str, str, str], ...]:
    result = []
    for i, (first, a, b, c, names, ending) in enumerate(_LINEAGE):
        *labels, role = names.split()
        n = len(labels)
        terms = " ".join([*labels, *labels, role])
        for j, source in enumerate((a, b)):
            if first.isascii():
                what = (
                    ("both" if n == 2 else "all three")
                    + " "
                    + ("converted" if j else "original")
                    + " "
                    + source.upper()
                    + " files"
                )
            else:
                what = (
                    ("转换后的" if j else "原始的")
                    + ("两" if n == 2 else "三")
                    + "份 "
                    + source.upper()
                    + " 文件"
                )
            goal = first + (" " if first.isascii() else "") + ending.format(what=what)
            refs = "".join(str(k + n * j + 1) for k in range(n))
            key = "|".join([a] * n + [f"{b}:{x + 1}" for x in range(n)] + [c + ":" + refs])
            result.append((f"lineage{i + 1:02}{j}", goal, key, terms))
    return tuple(result)


LINEAGE_CASES = _lineage()


def check_identity(steps: list[dict[str, Any]], cues: str, *, originals: bool = False) -> bool:
    """Reject a list of alternatives in every file and crossed derivations.

    The order of the task branches is immaterial. Each intermediate must
    consume just its own source. The single aggregate must use them all.
    """
    labels = cues.casefold().split()
    if not labels or len(labels) != len(steps) or len(labels) % 2 != 1:
        return False
    n = len(steps) // 2
    wanted = set(labels[:n])
    if n < 2 or len(wanted) != n or labels[:n] != labels[n : 2 * n] or labels[-1] in wanted:
        return False
    sources: dict[int, str] = {}
    converted: dict[int, str] = {}
    for i, step in enumerate(steps, 1):
        stem = step["file"].rsplit(".", 1)[0].casefold()
        deps = step["requires"]
        if i == len(steps):
            return (
                labels[-1] in stem
                and len(deps) == n
                and set(deps) == (sources if originals else converted).keys()
                and set(converted.values()) == set(sources.values()) == wanted
            )
        hits = {s for s in wanted if s in stem}
        if len(hits) != 1:
            return False
        label = hits.pop()
        if not deps:
            sources[i] = label
        elif len(deps) == 1 and sources.get(deps[0]) == label:
            converted[i] = label
        else:
            return False
    return False
