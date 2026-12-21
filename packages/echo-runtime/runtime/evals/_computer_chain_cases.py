"""Paired bilingual tasks that toggle one dependency between a fork and a chain."""

from __future__ import annotations

from collections.abc import Iterator

# Each topic has one source, two intermediate sets, two summaries, and a final.
# The key uses file positions directly. No planner helpers supply expected edges.
_TOPICS = (
    ("editing", "TXT MD DOCX PDF", "interview note outline digest appendix journal"),
    ("accounting", "CSV TSV XLSX MD", "invoice line voucher balance register overview"),
    ("courses", "DOCX MD TXT PDF", "lesson exercise answer manual guide compendium"),
    ("prints", "PNG JPG PDF PPTX", "drawing thumbnail preview catalogue album presentation"),
    ("revision", "TXT TXT MD DOCX", "chapter draft abstract collection booklet report"),
    ("workshop", "CSV CSV XLSX PDF", "order item ticket inventory schedule summary"),
    ("events", "MD TXT PDF DOCX", "session page memo index handout archive"),
    ("catalogue", "JSON CSV XLSX PDF", "sensor reading alert chart record dossier"),
    ("校订", "MD TXT DOCX PDF", "原稿 校样 提要 文集 索引 专刊"),
    ("物资", "CSV TSV XLSX MD", "申领单 清册 凭据 台账 清单 月报"),
    ("实习", "TXT MD PDF DOCX", "日记 摘要 心得 汇编 选集 总结"),
    ("图录", "PNG JPG PDF PPTX", "原画 小图 样片 名录 图鉴 演示稿"),
    ("会议", "MD MD DOCX PDF", "发言 提纲 纪要 手册 附录 会刊"),
    ("检测", "CSV CSV XLSX MD", "样本 读数 结论 明细 总账 报告"),
    ("剧院", "DOCX TXT MD PDF", "台本 唱段 注释 目录 合集 剧册"),
    ("海岛", "JSON CSV XLSX PDF", "站点 记录 批注 清单 报表 周报"),
)


def _cases() -> Iterator[tuple[str, str, str, str]]:
    for i, (name, kinds, names) in enumerate(_TOPICS):
        src, step, total, dest = kinds.split()
        first, middle, last, book, other, final = names.split()
        count = 2 + (i // 2) % 2
        reverse = i % 2 == 1
        technical = src in {"CSV", "PNG", "JSON"}
        for chain in (False, True):
            source = middle if chain else first
            if first.isascii():
                n = ("two", "three")[count - 2]
                verb = "create" if technical else "write"
                parts = [
                    f"Create {n} {src} {first}s.",
                    f"For each {first}, {verb} one {step} {middle}.",
                    f"Turn each {source} into one {step} {last}.",
                    f"Merge all {middle}s into one {total} {book}.",
                    f"Combine all {last}s into one {total} {other}.",
                    f"Use {book} and {other} to make one {dest} {final}.",
                ]
            else:
                n = ("两", "三")[count - 2]
                verb = "生成" if technical else "写"
                parts = [
                    f"制作{n}份{first} {src}。",
                    f"给每份{first}单独{verb}一份{middle} {step}。",
                    f"把每份{source}转成一份{last} {step}。",
                    f"合并所有{middle}生成一份{book} {total}。",
                    f"把全部{last}合并成一份{other} {total}。",
                    f"用{book}和{other}生成一份{final} {dest}。",
                ]
            if reverse:
                parts[3], parts[4] = parts[4], parts[3]
            goal = (" " if first.isascii() else "").join(parts)
            labels = [first] * count + [middle] * count + [last] * count
            graph = [src.lower()] * count
            for offset in (0, count if chain else 0):
                graph.extend(f"{step.lower()}:[{offset + j + 1}]" for j in range(count))
            aggregates = [(book, count), (other, 2 * count)]
            if reverse:
                aggregates.reverse()
            for title, offset in aggregates:
                labels.append(title)
                refs = ",".join(str(offset + j + 1) for j in range(count))
                graph.append(f"{total.lower()}:[{refs}]")
            labels.append(final)
            graph.append(f"{dest.lower()}:[{len(graph) - 1},{len(graph)}]")
            yield name + ("-chain" if chain else "-fork"), goal, "|".join(graph), " ".join(labels)


CHAIN_CASES = tuple(_cases())
