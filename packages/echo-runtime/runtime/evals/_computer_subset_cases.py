"""Independent keys for partial file selection after a named conversion.

Three pairs per business case. Change the labels, the version, or the binding
between labels and versions while keeping the deliverable list identical.
"""

from __future__ import annotations

from typing import Any

_PROJECTS = (
    (
        "先准备三份 CSV，分别是华东、华南和华北。每份单独转为同名 XLSX。",
        "华东 华南 华北",
        "csv xlsx docx",
        "最后只用{what} 写一份 DOCX 季报。",
        "季报",
    ),
    (
        "请制作湖泊、湿地和林地三份 TXT。将每份转成同名 Markdown。",
        "湖泊 湿地 林地",
        "txt md pptx",
        "把{what} 合成一份 PPTX 图册。",
        "图册",
    ),
    (
        "准备三份 MD，分别为立项、实施和验收。把每份分别转为同名 DOCX。",
        "立项 实施 验收",
        "md docx pdf",
        "根据{what} 制作一份 PDF 简介。",
        "简介",
    ),
    (
        "先写三份 TSV，分别是零售、批发和代理。每份各转为同名 CSV。",
        "零售 批发 代理",
        "tsv csv xlsx",
        "用{what} 生成一份 XLSX 对比表。",
        "对比表",
    ),
    (
        "Make three CSV files named Turin, Lisbon, and Osaka. Turn each into its own XLSX workbook with the same name.",
        "Turin Lisbon Osaka",
        "csv xlsx docx",
        "Use only {what} to write a DOCX budget.",
        "budget",
    ),
    (
        "Create three PNG files named Grove, River, and Canyon. Convert each to a separate JPG with the original name.",
        "Grove River Canyon",
        "png jpg pptx",
        "Put {what} in a PPTX portfolio.",
        "portfolio",
    ),
    (
        "Write three TXT files named Training, Support, and Planning. Convert each to Markdown using the original name.",
        "Training Support Planning",
        "txt md docx",
        "Combine {what} into a DOCX handbook.",
        "handbook",
    ),
    (
        "Prepare three Markdown files named Draft, Review, and Launch. Export each as a DOCX retaining its name.",
        "Draft Review Launch",
        "md docx pdf",
        "Create one PDF brochure from {what}.",
        "brochure",
    ),
)


def _cases() -> tuple[tuple[str, str, str, str], ...]:
    result = []
    for i, (opening, names, formats, closing, role) in enumerate(_PROJECTS):
        labels = names.split()
        a, b, c = formats.split()
        # IDs 1-3 are the originals in creation order, 4-6 their derivatives.
        # Vary positions so neither the first nor the last item is privileged.
        x, y, z = 1 + i % 3, 1 + (i + 1) % 3, 1 + (i + 2) % 3
        v = 3 * (i % 2)
        for j, indices in enumerate(
            ((x + v, z + v), (y + v, z + v), (z,), (z + 3,), (y, x + 3), (x, y + 3))
        ):
            parts = []
            for idx in indices:
                name = labels[(idx - 1) % 3]
                ext = (a if idx <= 3 else b).upper()
                if opening.isascii():
                    adjective = "original" if idx <= 3 else "converted"
                    parts.append(f"the {adjective} {name} {ext}")
                else:
                    parts.append(f"{name}的原始 {ext}" if idx <= 3 else f"{name}转换后的 {ext}")
            what = (" and " if opening.isascii() else " 和 ").join(parts)
            goal = opening + (" " if opening.isascii() else "") + closing.format(what=what)
            last = c + ":" + "".join(map(str, sorted(indices)))
            key = "|".join([a] * 3 + [f"{b}:{k}" for k in range(1, 4)] + [last])
            result.append((f"subset{i + 1:02}{j}", goal, key, f"{names} {names} {role}"))
    return tuple(result)


SUBSET_CASES = _cases()


def distinct_labels(rows: list[dict[str, Any]], key: str, cues: str) -> bool:
    """A filename containing several subjects cannot match all of them."""
    labels = cues.casefold().split()
    if len(labels) != len(rows) or len(labels) != 7:
        return False
    wanted = set(labels[:3])
    final_format = key.split("|")[-1].partition(":")[0]
    return len(wanted) == 3 and all(
        sum(term in step["file"].rsplit(".", 1)[0].casefold() for term in wanted) == 1
        for step in rows
        if step["file"].rsplit(".", 1)[-1].casefold() != final_format
    )
