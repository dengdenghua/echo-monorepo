"""Independent bilingual check for file roles in the editable draft path.

Each cue is a set of alternatives separated by '|'. A filename stem needs
one of those anchors, matched without case. This is a strict surface test,
not a judgement of writing quality or semantic equivalence. The mapping
of repeated formats must still agree with the dependency edges.
"""

TITLE_CASES = (
    (
        "用一份 XLSX 库存台账生成一张 PNG 趋势图，再把图放进一份 DOCX 补货说明。",
        "xlsx|png:1|docx:2",
        "库存|台账 趋势|图 补货|说明",
    ),
    (
        "Create a sales ledger in XLSX. Use it to draw a PNG chart. Place that chart in a restocking memo in DOCX.",
        "xlsx|png:1|docx:2",
        "sales|ledger chart|plot restock|memo",
    ),
    (
        "先拟一份 TXT 采访提纲，再据此写一篇 MD 专访，最后将专访排成 DOCX 刊稿。",
        "txt|md:1|docx:2",
        "采访|提纲 专访 刊稿|稿件",
    ),
    (
        "Start with a TXT outline, draft a Markdown interview from it and then turn the interview into a DOCX article.",
        "txt|md:1|docx:2",
        "outline interview article",
    ),
    (
        "请为南区和北区各生成一份 CSV，把两份一起汇成一份 XLSX 季报，依据季报做一份 PPTX 汇报。",
        "csv|csv|xlsx:12|pptx:3",
        "南 北 季报|季度 汇报|演示",
    ),
    (
        "Prepare one CSV each for London and Paris. Combine the two into an XLSX forecast. Turn that forecast into a PPTX briefing.",
        "csv|csv|xlsx:12|pptx:3",
        "london paris forecast briefing|brief",
    ),
    (
        "为读书会制作一套幻灯片。素材来自一份电子表格和一份文字报告，两份素材分别制作。",
        "xlsx|docx|pptx:12",
        "表|工作簿 文字|报告 幻灯|演示",
    ),
    (
        "Make a presentation for the board from two inputs, a new spreadsheet and a new written report prepared independently.",
        "xlsx|docx|pptx:12",
        "sheet|workbook report|document presentation|slides|deck",
    ),
    (
        "最后做一份 PDF 定稿。它来自 DOCX 采购建议。建议中要插入一张 PNG 单价图，图片根据一份新建的 XLSX 询价表制作。",
        "xlsx|png:1|docx:2|pdf:3",
        "询价|价表 单价|图 采购|建议 定稿|采购|建议",
    ),
    (
        "Produce a PDF handout from a DOCX purchasing proposal. The proposal needs a PNG diagram made from an XLSX quotation workbook.",
        "xlsx|png:1|docx:2|pdf:3",
        "quotation|quote diagram|chart purchas|proposal handout|proposal",
    ),
    (
        "整理一份 JSON 设备清单，从清单生成一份 CSV 台账和一份 MD 安装指南。",
        "json|csv:1|md:1",
        "设备|清单 台账 安装|指南",
    ),
    (
        "Create a JSON inventory. From it independently generate a CSV ledger and a Markdown installation guide.",
        "json|csv:1|md:1",
        "inventory ledger install|guide",
    ),
    (
        "写一份 DOCX 培训手册，根据手册分别做 PPTX 课件和 PDF 打印版。",
        "docx|pptx:1|pdf:1",
        "培训|手册 课件|课程 打印|手册",
    ),
    (
        "Create a DOCX training manual. Use that manual for a PPTX lesson and an independent PDF printout of the manual.",
        "docx|pptx:1|pdf:1",
        "training|manual lesson|course print|manual",
    ),
    (
        "请把一张新制作的 JPG 海报转成 PNG 缩略图，再将缩略图放入 DOCX 邀请函。",
        "jpg|png:1|docx:2",
        "海报 缩略|预览 邀请",
    ),
    (
        "Convert a new JPG poster into a PNG thumbnail and place the thumbnail in a DOCX invitation.",
        "jpg|png:1|docx:2",
        "poster thumb|preview invit",
    ),
    (
        "整理一份 XLSX 排班表，从它导出一个 CSV 名单，再把名单转为 JSON 索引。",
        "xlsx|csv:1|json:2",
        "排班 名单 索引",
    ),
    (
        "Prepare a staffing schedule as an XLSX. Export a CSV roster from the workbook and convert the roster to a JSON index.",
        "xlsx|csv:1|json:2",
        "staff|schedule roster index",
    ),
    (
        "先用纯文本写一份会议纪要，用纪要起草一份书面报告，最后依据报告整理一套幻灯片。",
        "txt|docx:1|pptx:2",
        "会议|纪要 报告 幻灯|演示",
    ),
    (
        "Write plain text minutes. Base a written report on the minutes, then use the report to make a slide deck.",
        "txt|docx:1|pptx:2",
        "minute report deck|slide|presentation",
    ),
    (
        "给春季和秋季各做一份 TSV，分别转成各自的 XLSX 工作簿，基于两份工作簿合成一份 DOCX 年报。",
        "tsv|tsv|xlsx:1|xlsx:2|docx:34",
        "春 秋 春 秋 年报|年度",
    ),
    (
        "Write one TSV each for Monday and Tuesday, convert each to a separate XLSX workbook, then summarize both in a single DOCX bulletin.",
        "tsv|tsv|xlsx:1|xlsx:2|docx:34",
        "monday tuesday monday tuesday bulletin",
    ),
    (
        "我要一份 PPTX 路演稿。它用到一张 PNG 架构图和一份 DOCX 项目方案。架构图和项目方案都依据同一份新写的 MD 需求书。",
        "md|png:1|docx:1|pptx:23",
        "需求 架构|图 项目|方案 路演",
    ),
    (
        "Produce a PPTX pitch using a DOCX proposal and a PNG diagram. Create the proposal and diagram independently from the same new Markdown specification.",
        "md|docx:1|png:1|pptx:23",
        "spec proposal diagram pitch",
    ),
)
