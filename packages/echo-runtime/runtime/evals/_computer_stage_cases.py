"""Fixed regression goals for branching and same-format desktop plans.

The independent key names the type and the required direct sources of
each file, in a valid topological order. Only the goal reaches the API.
"""

STAGE_CASES = (
    ("c1", "先做两份仓库库存 CSV，再把它们合并成一份总库存 CSV。", "csv|csv|csv:[1,2]"),
    (
        "c2",
        "给东、西、南三个小组各生成一份进度 MD，把三份进度合成一份周报 MD。",
        "md|md|md|md:[1,2,3]",
    ),
    (
        "c3",
        "Create four JSON product files. Merge them into one catalogue JSON.",
        "json|json|json|json|json:[1,2,3,4]",
    ),
    (
        "c4",
        "Draft a DOCX project brief, then turn the brief into a separate DOCX executive summary.",
        "docx|docx:[1]",
    ),
    ("c5", "制作一份原版 PPTX 演示稿，从原版裁出一份精简版 PPTX。", "pptx|pptx:[1]"),
    (
        "m1",
        "生成三份门店流水 CSV，合并成一份总流水 CSV，再由总流水生成一份 XLSX 对账表。",
        "csv|csv|csv|csv:[1,2,3]|xlsx:[4]",
    ),
    (
        "m2",
        "先整理两份审阅笔记 MD，合为一份审阅总稿 MD。将总稿导出一份 PDF。",
        "md|md|md:[1,2]|pdf:[3]",
    ),
    (
        "m3",
        "Prepare three TXT interview notes. Combine them into a single TXT digest, then use the digest for one DOCX report.",
        "txt|txt|txt|txt:[1,2,3]|docx:[4]",
    ),
    (
        "m4",
        "Build two XLSX store ledgers, merge them into one XLSX master ledger and create a PDF printout from the master ledger.",
        "xlsx|xlsx|xlsx:[1,2]|pdf:[3]",
    ),
    (
        "m5",
        "先生成四份设备清单 JSON，合并为一份设备总表 JSON。根据总表分别生成一份 CSV 和一份 MD。",
        "json|json|json|json|json:[1,2,3,4]|csv:[5]|md:[5]",
    ),
    (
        "p1",
        "先做三份问卷 CSV，每份分别生成一份清洗后的 CSV，把所有清洗结果合并成一份 XLSX 统计表。",
        "csv|csv|csv|csv:[1]|csv:[2]|csv:[3]|xlsx:[4,5,6]",
    ),
    (
        "p2",
        "输出两份拍摄原图 PNG，每张图另生成一份缩略图 PNG，用缩略图合成一份 PPTX。",
        "png|png|png:[1]|png:[2]|pptx:[3,4]",
    ),
    (
        "p3",
        "Create four draft MD articles and a revised MD for each draft. Merge the four revisions into one PDF.",
        "md|md|md|md|md:[1]|md:[2]|md:[3]|md:[4]|pdf:[5,6,7,8]",
    ),
    (
        "p4",
        "Create two TXT transcripts. Use each transcript to produce its own TXT summary. Use both summaries to write one DOCX overview.",
        "txt|txt|txt:[1]|txt:[2]|docx:[3,4]",
    ),
    (
        "p5",
        "生成五份仓库原始 CSV，每份生成一份校验过的 CSV。将五份校验结果汇总成一份 TXT，再由 TXT 生成一份 JSON 记录。",
        "csv|csv|csv|csv|csv|csv:[1]|csv:[2]|csv:[3]|csv:[4]|csv:[5]|txt:[6,7,8,9,10]|json:[11]",
    ),
    (
        "r1",
        "生成三份报名表 CSV，合并为一份 XLSX 汇总表，从汇总表导出一份入选名单 CSV。",
        "csv|csv|csv|xlsx:[1,2,3]|csv:[4]",
    ),
    (
        "r2",
        "先写一份文字说明 MD，从这份说明提取一份 JSON 配置，再用配置生成一份校验清单 MD。",
        "md|json:[1]|md:[2]",
    ),
    (
        "r3",
        "Make two source PNG images, place them in a single PPTX deck, then export the cover of that deck as one PNG.",
        "png|png|pptx:[1,2]|png:[3]",
    ),
    (
        "r4",
        "Create one JSON input record. Use it to create one CSV check sheet. Derive one JSON validation report from that check sheet.",
        "json|csv:[1]|json:[2]",
    ),
    (
        "r5",
        "Create one DOCX specification, build one PPTX deck from it, then produce a separate DOCX handout and a PDF export directly from the deck.",
        "docx|pptx:[1]|docx:[2]|pdf:[2]",
    ),
    (
        "h1",
        "建立三张站点巡检 XLSX，每张另做一张清理后的 XLSX，把清理后的表合成一张 XLSX 总表。",
        "xlsx|xlsx|xlsx|xlsx:[1]|xlsx:[2]|xlsx:[3]|xlsx:[4,5,6]",
    ),
    (
        "h2",
        "Create two sets of minutes as DOCX files. Merge them into a single DOCX record and export that record to a PDF for the archive.",
        "docx|docx|docx:[1,2]|pdf:[3]",
    ),
    (
        "h3",
        "先起草一份 TXT 展厅介绍，再由这份初稿改写出一份适合儿童的 TXT。从儿童版生成一份 PDF。",
        "txt|txt:[1]|pdf:[2]",
    ),
    (
        "h4",
        "Generate three TSV readings. Write a clean TSV copy for each and combine the results into a single CSV.",
        "tsv|tsv|tsv|tsv:[1]|tsv:[2]|tsv:[3]|csv:[4,5,6]",
    ),
    ("h5", "整理两份验收单 PDF，合并成一份归档 PDF。", "pdf|pdf|pdf:[1,2]"),
    (
        "h6",
        "Build one XLSX expense log. Use the log for one DOCX review. Make one XLSX action list from that review.",
        "xlsx|docx:[1]|xlsx:[2]",
    ),
    (
        "h7",
        "制作两份培训 PPTX，合成一个 PPTX 合集。用合集分别导出一份 PDF 和一幅 PNG 封面。",
        "pptx|pptx|pptx:[1,2]|pdf:[3]|png:[3]",
    ),
    (
        "h8",
        "Make three product JPG photos. Create a smaller JPG for each photo. Put all smaller versions into one DOCX catalogue and turn the catalogue into a PDF.",
        "jpg|jpg|jpg|jpg:[1]|jpg:[2]|jpg:[3]|docx:[4,5,6]|pdf:[7]",
    ),
    (
        "h9",
        "生成一份 TXT 问题列表，按问题列表写一份 MD 答疑稿，再从答疑稿提炼一份 TXT 摘要和一份 PDF 手册。",
        "txt|md:[1]|txt:[2]|pdf:[2]",
    ),
    (
        "h10",
        "Prepare four training PPTX files. Combine them into a fifth PPTX for the whole course. Export the full course to a single PDF.",
        "pptx|pptx|pptx|pptx|pptx:[1,2,3,4]|pdf:[5]",
    ),
    (
        "h11",
        "先生成四份盘点数据 TSV，再将这四份数据汇总为一张 XLSX 库存表。依据库存表导出一份差异 TSV。",
        "tsv|tsv|tsv|tsv|xlsx:[1,2,3,4]|tsv:[5]",
    ),
    (
        "h12",
        "Create one JSON archive index, generate one PDF listing from the index, and derive a separate JSON quality record from the listing.",
        "json|pdf:[1]|json:[2]",
    ),
    (
        "x01",
        "生成两份供应清单 CSV，整理成一份合并清单 CSV，再从合并清单分别制作一份订货表 XLSX 和一份采购建议 DOCX。将采购建议另存成一份 PDF。",
        "csv|csv|csv:[1,2]|xlsx:[3]|docx:[3]|pdf:[5]",
    ),
    (
        "x02",
        "写一份采访原文 TXT，改写成一份摘要 TXT，再从摘要中制作一份封面说明 MD 和一份演讲稿 TXT。",
        "txt|txt:[1]|md:[2]|txt:[2]",
    ),
    (
        "x03",
        "Prepare a DOCX requirements brief, turn it into a PPTX review deck, then use that deck for one DOCX presenter guide and one PDF audience copy.",
        "docx|pptx:[1]|docx:[2]|pdf:[2]",
    ),
    (
        "x04",
        "Create three TSV diaries. Combine them into one TSV log, use the log for a JSON digest, then export the digest to a TSV record.",
        "tsv|tsv|tsv|tsv:[1,2,3]|json:[4]|tsv:[5]",
    ),
    (
        "x05",
        "做三份调查原表 XLSX，每份生成一份匿名副本 XLSX，再把全部匿名副本合成一份月报 XLSX。",
        "xlsx|xlsx|xlsx|xlsx:[1]|xlsx:[2]|xlsx:[3]|xlsx:[4,5,6]",
    ),
    (
        "x06",
        "Build two PNG maps. From each map make a resized PNG. Use both resized maps to create one DOCX guide, then export the guide as PDF.",
        "png|png|png:[1]|png:[2]|docx:[3,4]|pdf:[5]",
    ),
    (
        "x07",
        "生成一份零件目录 JSON 和一份报价 CSV，两者作为直接来源合并成一份完整报价 CSV。",
        "json|csv|csv:[1,2]",
    ),
    (
        "x08",
        "Create two PDF proofs and an independent TXT corrections list. Use the two proofs and the list together to make one revised PDF.",
        "pdf|pdf|txt|pdf:[1,2,3]",
    ),
    (
        "x09",
        "写一份政策说明 DOCX，另做一份独立的示意图 PNG。根据政策说明做一份提要 DOCX，最后用提要和示意图做成一份 PPTX。",
        "docx|png|docx:[1]|pptx:[2,3]",
    ),
    (
        "x10",
        "Create a CSV readings file. Independently, write a JSON rules file. Use both to produce a cleaned CSV. Export only the cleaned result to XLSX.",
        "csv|json|csv:[1,2]|xlsx:[3]",
    ),
    (
        "x11",
        "制作两份培训稿 MD，各自转换成一份 DOCX。把两份新文档合并为一份 DOCX 教案，最后从教案导出 PDF。",
        "md|md|docx:[1]|docx:[2]|docx:[3,4]|pdf:[5]",
    ),
    (
        "x12",
        "Build three JSON flight logs, then turn each into one TSV text table. Combine the text tables into one TSV overview and derive a DOCX note from that overview.",
        "json|json|json|tsv:[1]|tsv:[2]|tsv:[3]|tsv:[4,5,6]|docx:[7]",
    ),
    (
        "x13",
        "建一份季度分析 XLSX，从中分别导出一份 CSV 和一份 PDF，然后把最初的季度分析改写为一份精简 XLSX。",
        "xlsx|csv:[1]|pdf:[1]|xlsx:[1]",
    ),
    (
        "x14",
        "Create a PPTX talk and make a PDF from it. Use the original talk to generate one shorter PPTX, then make a PDF of the shorter version.",
        "pptx|pdf:[1]|pptx:[1]|pdf:[3]",
    ),
    (
        "x15",
        "先写一份访谈 MD，从它写一份概要 DOCX。只根据最初的访谈另写一份提纲 MD。把概要和提纲一起制成一份演示稿 PPTX。",
        "md|docx:[1]|md:[1]|pptx:[2,3]",
    ),
    (
        "x16",
        "Prepare one JSON manifest. Create a CSV index from the manifest and a TXT summary from the index. Derive a second JSON manifest directly from the first manifest.",
        "json|csv:[1]|txt:[2]|json:[1]",
    ),
    (
        "x17",
        "制作五张宣传原图 JPG，为每张各生成一张压缩图 JPG。只把五张压缩图制成一份 PPTX，再将演示稿导出 PDF。",
        "jpg|jpg|jpg|jpg|jpg|jpg:[1]|jpg:[2]|jpg:[3]|jpg:[4]|jpg:[5]|pptx:[6,7,8,9,10]|pdf:[11]",
    ),
    (
        "x18",
        "Create five CSV input lists. Use each to create one filtered CSV. Merge just the filtered lists into one final CSV and save that as a new XLSX workbook.",
        "csv|csv|csv|csv|csv|csv:[1]|csv:[2]|csv:[3]|csv:[4]|csv:[5]|csv:[6,7,8,9,10]|xlsx:[11]",
    ),
    (
        "n01",
        "给四个社团各做一份活动日志 MD，汇总为一份联合简讯 MD，接着把联合简讯改写成一份新闻稿 DOCX。",
        "md|md|md|md|md:[1,2,3,4]|docx:[5]",
    ),
    (
        "n02",
        "Build three CSV lab logs. Save a separate revised CSV for each. Combine all revisions into one JSON catalogue and a DOCX summary.",
        "csv|csv|csv|csv:[1]|csv:[2]|csv:[3]|json:[4,5,6]|docx:[4,5,6]",
    ),
    (
        "n03",
        "生成三张商品原图 JPEG，每张输出一张压缩版 JPG，再把三张压缩图合成一张海报 JPEG。",
        "jpeg|jpeg|jpeg|jpg:[1]|jpg:[2]|jpg:[3]|jpeg:[4,5,6]",
    ),
    (
        "n04",
        "Make four separate JSON device logs. From the logs create a single CSV. From that sheet generate a JSON report and a TXT memo.",
        "json|json|json|json|csv:[1,2,3,4]|json:[5]|txt:[5]",
    ),
    (
        "n05",
        "整理一份文献表 XLSX，先生成一份 PDF 查阅版，再从最初的文献表中提炼一份精选表 XLSX。",
        "xlsx|pdf:[1]|xlsx:[1]",
    ),
    (
        "n06",
        "Draft one DOCX field guide. Prepare a PPTX workshop deck based on it. Adapt the workshop deck into a shorter PPTX and export that shorter version as one PDF.",
        "docx|pptx:[1]|pptx:[2]|pdf:[3]",
    ),
    (
        "n07",
        "生成两份反馈 TXT，汇总为一份完整记录 TXT。由完整记录分别制作一份 DOCX 简报和一份 XLSX 跟踪表，把跟踪表导出为一份 TXT 快照。",
        "txt|txt|txt:[1,2]|docx:[3]|xlsx:[3]|txt:[5]",
    ),
    (
        "n08",
        "Create five PNG source pictures. Resize each into a PNG preview. Place the five previews in one PPTX album and export that album to one PDF.",
        "png|png|png|png|png|png:[1]|png:[2]|png:[3]|png:[4]|png:[5]|pptx:[6,7,8,9,10]|pdf:[11]",
    ),
    (
        "n09",
        "做一份展品清单 CSV 和一份独立的借出名单 TSV。把二者合并成一份展览 CSV，最后将展览清单导出一份 PDF。",
        "csv|tsv|csv:[1,2]|pdf:[3]",
    ),
    (
        "n10",
        "Create one TSV calendar and one independent JSON exceptions file. Use both together to produce one TSV timetable. Derive an MD guide from the timetable.",
        "tsv|json|tsv:[1,2]|md:[3]",
    ),
    (
        "n11",
        "生成一份工作说明 DOCX，从它提取一份执行摘要 TXT。请用最初的工作说明生成一份修订稿 DOCX，最后把修订稿和执行摘要一起做成 PPTX。",
        "docx|txt:[1]|docx:[1]|pptx:[2,3]",
    ),
    (
        "n12",
        "Create one TXT inventory. Convert that inventory into a CSV. Generate one TXT index and one XLSX report directly from the CSV.",
        "txt|csv:[1]|txt:[2]|xlsx:[2]",
    ),
    (
        "n13",
        "我要最后交付一份 PDF 讲义，讲义来自一份 DOCX 原稿。原稿需要一张 PNG 示意图，示意图依据一个 XLSX 表格制作。",
        "xlsx|png:[1]|docx:[2]|pdf:[3]",
    ),
    (
        "n14",
        "I need a PDF printout from a new DOCX booklet. The booklet needs a PNG chart based on a new XLSX workbook.",
        "xlsx|png:[1]|docx:[2]|pdf:[3]",
    ),
    (
        "n15",
        "先说成品，一份 PPTX 项目说明。它需要一个 XLSX 收支表，收支表由三份 CSV 合并而来。",
        "csv|csv|csv|xlsx:[1,2,3]|pptx:[4]",
    ),
    (
        "n16",
        "Produce a DOCX handout using a PNG map based on a single new CSV coordinate list.",
        "csv|png:[1]|docx:[2]",
    ),
    (
        "k01",
        "为三辆车各生成一份保养表 XLSX，每份做一张 PDF 工单，把三张工单合并成一份 PDF 汇编。另用最初的保养表做一份 DOCX 说明。",
        "xlsx|xlsx|xlsx|pdf:[1]|pdf:[2]|pdf:[3]|pdf:[4,5,6]|docx:[1,2,3]",
    ),
    (
        "k02",
        "Write two DOCX course outlines. Produce one short DOCX revision for each outline. Combine the revisions into one PDF booklet and one TXT abstract.",
        "docx|docx|docx:[1]|docx:[2]|pdf:[3,4]|txt:[3,4]",
    ),
    (
        "k03",
        "生成一份库存表 CSV 和一份独立的价目表 CSV。只从价目表提炼一份目录 MD，最后把目录和库存表合并成一份 XLSX。",
        "csv|csv|md:[2]|xlsx:[1,3]",
    ),
    (
        "k04",
        "Build an XLSX timesheet and an independent CSV rota. Make a TXT checklist from the rota. Use the timesheet and checklist to generate one CSV report.",
        "xlsx|csv|txt:[2]|csv:[1,3]",
    ),
    (
        "k05",
        "生成一份操作手册 MD，导出一份 PDF 预览。根据操作手册生成一份简版手册 MD。只把简版手册导出成一份 PDF 打印件。",
        "md|pdf:[1]|md:[1]|pdf:[3]",
    ),
    (
        "k06",
        "Make four CSV route logs. Merge the logs into a TSV dataset. Directly from the dataset, produce one CSV index and a JSON search file. Export only the index to a PDF.",
        "csv|csv|csv|csv|tsv:[1,2,3,4]|csv:[5]|json:[5]|pdf:[6]",
    ),
    (
        "k07",
        "做两份用户访谈 TXT，每份写成一份 DOCX 纪要。只根据最初的用户访谈合成一份 TXT 摘录。把摘录和全部纪要一起制作成一份 PPTX 概览。",
        "txt|txt|docx:[1]|docx:[2]|txt:[1,2]|pptx:[3,4,5]",
    ),
    (
        "k08",
        "Make a PNG map. Create two PNG crops from the map. Build one DOCX guide from the original map, then put both crops in a single PDF.",
        "png|png:[1]|png:[1]|docx:[1]|pdf:[2,3]",
    ),
    (
        "k09",
        "我要交付一份 PDF 成绩册，它来自一份 XLSX 汇总。汇总由四份 CSV 合并生成。",
        "csv|csv|csv|csv|xlsx:[1,2,3,4]|pdf:[5]",
    ),
    (
        "k10",
        "Deliver an MD outline based on a new DOCX transcript. The transcript requires two TXT interview logs.",
        "txt|txt|docx:[1,2]|md:[3]",
    ),
    (
        "k11",
        "先做一份 TSV 名册，再把名册转成一份 CSV 新表，最后把新表分别导出为一份 XLSX 工作簿和一份 TSV 清单。",
        "tsv|csv:[1]|xlsx:[2]|tsv:[2]",
    ),
    (
        "k12",
        "Create a JSON file of product records. Convert it into one XLSX sheet. Produce a JSON archive and a PPTX deck from the sheet. Export the deck to a PDF.",
        "json|xlsx:[1]|json:[2]|pptx:[2]|pdf:[4]",
    ),
    (
        "k13",
        "建立一份 CSV 会员表，按会员表做一份 TSV 标签表和一份 MD 手册。只把标签表转成一份 CSV 发货清单。",
        "csv|tsv:[1]|md:[1]|csv:[2]",
    ),
    (
        "k14",
        "Prepare three JSON journals, then merge them into a single CSV. From that table build a new JSON overview and one PDF dashboard.",
        "json|json|json|csv:[1,2,3]|json:[4]|pdf:[4]",
    ),
    (
        "k15",
        "做三份计划 DOCX，逐份改写成一份 MD 草案。将全部草案汇总为一份 DOCX 定稿，然后把定稿导出一份 PDF。",
        "docx|docx|docx|md:[1]|md:[2]|md:[3]|docx:[4,5,6]|pdf:[7]",
    ),
    (
        "k16",
        "Build one Markdown guide and one independent TXT glossary. Combine both into a DOCX manual, then export the manual as a new Markdown edition.",
        "md|txt|docx:[1,2]|md:[3]",
    ),
)

# Keep the literal purpose of each artifact bound to its direct inputs.
# Aliases separated by | apply to that one artifact only. Neither the
# edges nor the acceptance terms are included in the draft request.
ROLE_CASES = (
    (
        "bind01",
        "写一份合同草案 DOCX 和一份独立的采购清单 DOCX。从采购清单做一份 XLSX 报价表，只把合同草案导出为一份 PDF。",
        "docx|docx|xlsx:[2]|pdf:[1]",
        "合同 采购|清单 报价 合同|打印",
    ),
    (
        "bind02",
        "Prepare one CSV for arrivals and another CSV for departures. Use arrivals for a PDF chart. Use departures for a TXT notice.",
        "csv|csv|pdf:[1]|txt:[2]",
        "arrival departure chart notice",
    ),
    (
        "bind03",
        "生成一份仓储月报 MD、一份采购纪要 MD。用月报做一份库存表 XLSX，把纪要和库存表放进一份 DOCX 附录。",
        "md|md|xlsx:[1]|docx:[2,3]",
        "仓储|月报 采购|纪要 库存 附录",
    ),
    (
        "bind04",
        "Produce an XLSX budget and an XLSX calendar. Build a cash chart PNG only from the budget. Make a DOCX schedule using the calendar and the chart.",
        "xlsx|xlsx|png:[1]|docx:[2,3]",
        "budget calendar chart|cash schedule",
    ),
    (
        "bind05",
        "先写一份访谈稿 TXT，另写一份独立的问卷 TXT。仅将访谈稿改写成一份讲义 MD，只把问卷生成一份 PDF。",
        "txt|txt|md:[1]|pdf:[2]",
        "访谈 问卷 讲义 问卷|打印",
    ),
    (
        "bind06",
        "Generate one JSON roster and a separate JSON directory. Convert the directory into one TSV lookup. Use the roster and lookup for one CSV attendance report.",
        "json|json|tsv:[2]|csv:[1,3]",
        "roster directory lookup attendance|report",
    ),
    (
        "bind07",
        "生成一份年度计划 DOCX，再由年度计划生成一份精简计划 DOCX。把年度计划和精简计划分别导出为一份 PDF。",
        "docx|docx:[1]|pdf:[1]|pdf:[2]",
        "年度 精简 年度 精简",
    ),
    (
        "bind08",
        "Create a PNG logo. Make one PNG thumbnail from that logo. Export the original logo to a PDF poster. Put the thumbnail into one PPTX presentation.",
        "png|png:[1]|pdf:[1]|pptx:[2]",
        "logo thumbnail poster presentation|slide",
    ),
    (
        "bind09",
        "一份售后记录 CSV、一份发票清单 CSV。请分别用售后记录写一份 TXT 摘要，用发票清单生成一份 XLSX 税表。最后用摘要和税表做一份审查报告 DOCX。",
        "csv|csv|txt:[1]|xlsx:[2]|docx:[3,4]",
        "售后 发票 摘要 税表 审查|报告",
    ),
    (
        "bind10",
        "Make a Markdown guide and a separate Markdown checklist. Draft a DOCX manual based on the guide, then make a PDF appendix from the checklist.",
        "md|md|docx:[1]|pdf:[2]",
        "guide checklist manual appendix",
    ),
    (
        "bind11",
        "先做一份报名表 XLSX，再做一份单独的签到表 XLSX。把签到表导出成一份 PDF，另外用报名表生成一份名单 CSV。",
        "xlsx|xlsx|pdf:[2]|csv:[1]",
        "报名 签到 签到|打印 名单",
    ),
    (
        "bind12",
        "Create a TXT index and a TXT transcript. Use the transcript to build a PDF proof and a DOCX booklet. Convert the index into a JSON catalogue.",
        "txt|txt|pdf:[2]|docx:[2]|json:[1]",
        "index transcript proof booklet catalogue|catalog",
    ),
    (
        "bind13",
        "写一份值班说明 MD。做一份值班安排 CSV 和一份休假安排 CSV，只有值班安排用作值班表 XLSX 的来源。将值班表和值班说明合成一份手册 PDF。",
        "md|csv|csv|xlsx:[2]|pdf:[1,4]",
        "说明 值班 休假 值班 手册",
    ),
    (
        "bind14",
        "Make a CSV of suppliers. Make another CSV of orders. Use only the orders to prepare an XLSX forecast and only the suppliers for a DOCX memo.",
        "csv|csv|xlsx:[2]|docx:[1]",
        "supplier order forecast memo",
    ),
    (
        "bind15",
        "生成一份散文初稿 DOCX。以初稿为基础写一份修订稿 DOCX。将初稿转存一份 TXT 存档，把修订稿转存一份 PDF 校样。",
        "docx|docx:[1]|txt:[1]|pdf:[2]",
        "初稿 修订 存档 校样",
    ),
    (
        "bind16",
        "Make an MD outline, then a detailed MD script based on the outline. Prepare one TXT summary from the outline. Build a single PPTX deck from the script.",
        "md|md:[1]|txt:[1]|pptx:[2]",
        "outline script summary deck|presentation",
    ),
)

# Frozen in a separate round. Unlike the first group, the same noun can
# indicate a single input, a pair, or a batch expanded per listed item.
MIXED_ROLES = (
    (
        "mix01",
        "先创建一份材料明细 XLSX 和一份工时明细 XLSX。只用工时明细生成一份成本图 PNG。材料明细单独导出一份 PDF 报价单。",
        "xlsx|xlsx|png:[2]|pdf:[1]",
        "材料 工时 成本 报价",
    ),
    (
        "mix02",
        "先做一份 TXT 原稿，把原稿翻译为一份 TXT 译文。将原稿和译文分别导出一份 PDF。",
        "txt|txt:[1]|pdf:[1]|pdf:[2]",
        "原稿 译文 原稿 译文",
    ),
    (
        "mix03",
        "为春季和秋季各做一份 CSV 价目表，逐份做成一份 XLSX 预算，最后把两份预算合成一份 XLSX 总账。",
        "csv|csv|xlsx:[1]|xlsx:[2]|xlsx:[3,4]",
        "春季 秋季 预算 预算 总账",
    ),
    (
        "mix04",
        "生成一份审核意见 MD、一份整改记录 MD 和一份归档目录 MD。根据整改记录和审核意见制作一份 DOCX 说明，再把归档目录变成一份 CSV 索引。",
        "md|md|md|docx:[1,2]|csv:[3]",
        "审核 整改 归档 说明 索引",
    ),
    (
        "mix05",
        "我要一份进场名单 CSV 和一份退场名单 CSV。以退场名单为准写一份 TXT 通知。把进场名单和通知放入一份 DOCX 交接单。",
        "csv|csv|txt:[2]|docx:[1,3]",
        "进场 退场 通知 交接",
    ),
    (
        "mix06",
        "先出一份课程 PPTX。用课程做一份 DOCX 讲义。把讲义缩写成一份 DOCX 摘录。用最初的课程和摘录做成一份 PPTX 速览。",
        "pptx|docx:[1]|docx:[2]|pptx:[1,3]",
        "课程 讲义 摘录 速览",
    ),
    (
        "mix07",
        "做一份日报 CSV，再做一份独立的值班表 CSV。日报和值班表一起生成一份 MD 快讯。用日报生成一张 PNG 趋势图，把快讯和趋势图放入一份 DOCX 周刊。",
        "csv|csv|md:[1,2]|png:[1]|docx:[3,4]",
        "日报 值班 快讯 趋势 周刊",
    ),
    (
        "mix08",
        "请做两份原始测量 TSV。每份改成一份校验 TSV，把两份校验表合成一份 XLSX 登记册。只把原始测量合为一份 CSV 备份。",
        "tsv|tsv|tsv:[1]|tsv:[2]|xlsx:[3,4]|csv:[1,2]",
        "原始 原始 校验 校验 登记 备份",
    ),
    (
        "mix09",
        "做一张图标 PNG 和一张封面 PNG。制作一份仅用封面的 PPTX 简介，再由图标生成一张 JPG 缩图。",
        "png|png|pptx:[2]|jpg:[1]",
        "图标 封面 简介 缩图",
    ),
    (
        "mix10",
        "先写一份 MD 导言。另建一份预算 CSV 和一份报价 CSV。把预算、报价和导言汇总为一份 DOCX 投标书，再把投标书输出成一份 PDF。",
        "md|csv|csv|docx:[1,2,3]|pdf:[4]",
        "导言 预算 报价 投标 投标",
    ),
    (
        "mix11",
        "先做一份 JSON 目录、另一份 JSON 配置。目录用于生成一份 TXT 索引，配置用于生成一份 MD 手册。手册和索引共同组成一份 DOCX 指南。",
        "json|json|txt:[1]|md:[2]|docx:[3,4]",
        "目录 配置 索引 手册 指南",
    ),
    (
        "mix12",
        "生成一份销售流水 CSV 和一份采购流水 CSV。从采购流水单独制作一份 XLSX 采购汇总，从销售流水单独制作一份 XLSX 销售汇总。把两份汇总做成一份 PPTX 月报。",
        "csv|csv|xlsx:[2]|xlsx:[1]|pptx:[3,4]",
        "销售 采购 采购 销售 月报",
    ),
    (
        "mix13",
        "Write one TXT analysis. Create one JSON survey and one JSON glossary. Use the survey and the analysis to make one DOCX proposal. Use the glossary for a PDF key.",
        "txt|json|json|docx:[1,2]|pdf:[3]",
        "analysis survey glossary proposal key",
    ),
    (
        "mix14",
        "Create one DOCX safety report and another DOCX expense report. Prepare a PDF summary from the expense report. Make one PPTX briefing based on the safety report.",
        "docx|docx|pdf:[2]|pptx:[1]",
        "safety expense summary briefing",
    ),
    (
        "mix15",
        "Create a CSV inventory and a CSV ledger. Prepare an XLSX forecast from both the ledger and inventory. Export the ledger alone to a PDF statement.",
        "csv|csv|xlsx:[1,2]|pdf:[2]",
        "inventory ledger forecast statement",
    ),
    (
        "mix16",
        "Write one MD guide. Make a shorter MD overview from the guide. Export the overview and the guide separately to PDF.",
        "md|md:[1]|pdf:[1]|pdf:[2]",
        "guide overview guide overview",
    ),
    (
        "mix17",
        "Make an XLSX sheet of projects and an XLSX list of volunteers. Turn the volunteers into a CSV directory. Make an MD timeline from the projects.",
        "xlsx|xlsx|csv:[2]|md:[1]",
        "project volunteer directory timeline",
    ),
    (
        "mix18",
        "Prepare one PNG of a floor plan and one PNG of a wiring diagram. Use only the floor plan for one JPG thumbnail. Combine the thumbnail and the wiring diagram into a DOCX report.",
        "png|png|jpg:[1]|docx:[2,3]",
        "floor wiring thumbnail report",
    ),
    (
        "mix19",
        "Create three JSON orders. Produce a JSON receipt for each. Merge all receipts into a CSV summary and make a TXT note from the orders.",
        "json|json|json|json:[1]|json:[2]|json:[3]|csv:[4,5,6]|txt:[1,2,3]",
        "order order order receipt receipt receipt summary note",
    ),
    (
        "mix20",
        "Make a TXT script, then a TXT translation based on the script, then a TXT abridgment based on the translation. Combine the script and abridgment into a PDF proof.",
        "txt|txt:[1]|txt:[2]|pdf:[1,3]",
        "script translation abridgment proof",
    ),
    (
        "mix21",
        "Generate a CSV stock list and a CSV sales list. Produce an XLSX balance using the stock list. Produce a separate XLSX forecast using the sales list. Use both workbooks for a PPTX report.",
        "csv|csv|xlsx:[1]|xlsx:[2]|pptx:[3,4]",
        "stock sales balance forecast report",
    ),
    (
        "mix22",
        "Write a Markdown record of events and a separate Markdown list of contacts. Derive a DOCX letter only from the contacts and a PDF calendar only from the events.",
        "md|md|docx:[2]|pdf:[1]",
        "event contact letter calendar",
    ),
    (
        "mix23",
        "Build a PPTX proposal. Make an independent TXT disclaimer. Generate a PDF proof based on both the proposal and disclaimer. Make an alternate PPTX pitch from the original proposal.",
        "pptx|txt|pdf:[1,2]|pptx:[1]",
        "proposal disclaimer proof pitch",
    ),
    (
        "mix24",
        "Make one JSON staff directory and one JSON site directory. Convert only the site directory into a TSV lookup, then create a CSV roster from the staff directory and lookup.",
        "json|json|tsv:[2]|csv:[1,3]",
        "staff site lookup roster",
    ),
)

# Recorded independently of the proposals and graded on role as well as shape.
CROSS_REFERENCES = (
    (
        "f01",
        "做一份收件清单 CSV，另做一份寄件清单 CSV。收件清单另存为一份 XLSX 登记表，寄件清单则用来制作一份 PDF 交接表。",
        "csv|csv|xlsx:[1]|pdf:[2]",
        "收件 寄件 登记 交接",
    ),
    (
        "f02",
        "先写一份 TXT 讲稿，用讲稿生成一份 MD 字幕。请根据讲稿配一份 DOCX 讲义，再由字幕做一份 TXT 逐字稿。",
        "txt|md:[1]|docx:[1]|txt:[2]",
        "讲稿 字幕 讲义 逐字",
    ),
    (
        "f03",
        "先为前台、库房和门店各做一份 XLSX 盘点表，逐份写成一份 TXT 异常记录。合并全部异常记录成一份 TXT 清单。",
        "xlsx|xlsx|xlsx|txt:[1]|txt:[2]|txt:[3]|txt:[4,5,6]",
        "前台 库房 门店 异常 异常 异常 清单",
    ),
    (
        "f04",
        "制作一份封面 PNG 和一份插图 PNG。用插图生成一张 JPG 预览，最后将封面和预览放入一份 PPTX 画册。",
        "png|png|jpg:[2]|pptx:[1,3]",
        "封面 插图 预览 画册",
    ),
    (
        "f05",
        "先做一份销售额 CSV 和一份商品数 CSV。用销售额生成一份销售额汇总 CSV。商品数和销售额汇总共同组成一份 XLSX 报表。",
        "csv|csv|csv:[1]|xlsx:[2,3]",
        "销售额 商品数 汇总 报表",
    ),
    (
        "f06",
        "请建一份 JSON 档案和一份 JSON 字典。以档案为准制作一份 DOCX 简表。以字典为准制作一份 MD 附注。把简表和附注一起导出一份 PDF 全文。",
        "json|json|docx:[1]|md:[2]|pdf:[3,4]",
        "档案 字典 简表 附注 全文",
    ),
    (
        "f07",
        "先做两张底片 JPG，逐张转为 PNG 正片，把所有正片放入一份 PPTX 影集。将原始底片汇总成一份 PDF 样张。",
        "jpg|jpg|png:[1]|png:[2]|pptx:[3,4]|pdf:[1,2]",
        "底片 底片 正片 正片 影集 样张",
    ),
    (
        "f08",
        "生成一份日期表 TSV、一份路线表 TSV 和一份车次表 TSV，路线表用于制作一份 PNG 路线图。拿日期表和车次表做一份 XLSX 日历。",
        "tsv|tsv|tsv|png:[2]|xlsx:[1,3]",
        "日期 路线 车次 路线 日历",
    ),
    (
        "f09",
        "写一份 MD 通知，用通知做一份 MD 英文版，再把英文版和通知分别另存为一份 PDF。",
        "md|md:[1]|pdf:[1]|pdf:[2]",
        "通知 英文 通知 英文",
    ),
    (
        "f10",
        "生成一份练习 DOCX 和一份答案 DOCX。把练习转为一份 PDF 试卷。最后用答案和试卷做成一份 PPTX 讲评。",
        "docx|docx|pdf:[1]|pptx:[2,3]",
        "练习 答案 试卷 讲评",
    ),
    (
        "f11",
        "写两份 TXT 记录。把它们合成一份 TXT 全本，再用全本做一份 TXT 摘要和一份 PPTX 演讲提纲。",
        "txt|txt|txt:[1,2]|txt:[3]|pptx:[3]",
        "记录 记录 全本 摘要 提纲",
    ),
    (
        "f12",
        "创建一份 CSV 试验组和一份 CSV 对照组。将两组一起做成一张 PNG 对比图。仅将对照组导出一份 XLSX 底表。根据底表和对比图写一份 DOCX 说明。",
        "csv|csv|png:[1,2]|xlsx:[2]|docx:[3,4]",
        "试验 对照 对比 底表 说明",
    ),
    (
        "f13",
        "Prepare a markdown outline, then an expanded markdown script based on that outline. Use the outline for one PDF handout and the script for one DOCX transcript.",
        "md|md:[1]|pdf:[1]|docx:[2]",
        "outline script handout transcript",
    ),
    (
        "f14",
        "Create a CSV list of towns and a CSV list of routes. Make one XLSX timetable from the routes. Use the towns and the timetable to build a DOCX schedule.",
        "csv|csv|xlsx:[2]|docx:[1,3]",
        "town route timetable schedule",
    ),
    (
        "f15",
        "Make a JPG of a map and another JPG of a compass. Create one PNG icon from the compass. Use the map and that icon to make a PPTX overview.",
        "jpg|jpg|png:[2]|pptx:[1,3]",
        "map compass icon overview",
    ),
    (
        "f16",
        "Write a TXT summary of tasks. Create a second TXT summary of risks. Make a DOCX memo about both summaries. Generate a PDF appendix based only on the risks.",
        "txt|txt|docx:[1,2]|pdf:[2]",
        "task risk memo appendix",
    ),
    (
        "f17",
        "Produce three CSV invoices. Prepare one XLSX workbook for each invoice. Combine all workbooks into one XLSX ledger. Use the invoices to write a TXT note.",
        "csv|csv|csv|xlsx:[1]|xlsx:[2]|xlsx:[3]|xlsx:[4,5,6]|txt:[1,2,3]",
        "invoice invoice invoice workbook workbook workbook ledger note",
    ),
    (
        "f18",
        "Write an MD proposal and an independent MD disclaimer. Merge them into an MD application, then export only the disclaimer to a PDF note.",
        "md|md|md:[1,2]|pdf:[2]",
        "proposal disclaimer application note",
    ),
    (
        "f19",
        "Build one JSON export and one JSON manifest. Turn the export into an XLSX balance. Turn the manifest into an XLSX index. Use both workbooks for a PDF pack.",
        "json|json|xlsx:[1]|xlsx:[2]|pdf:[3,4]",
        "export manifest balance index pack",
    ),
    (
        "f20",
        "Make a DOCX of instructions. Generate a shorter DOCX guide from those instructions. Save the guide and the instructions separately as PDF.",
        "docx|docx:[1]|pdf:[1]|pdf:[2]",
        "instruction guide instruction guide",
    ),
    (
        "f21",
        "Make one CSV for drivers and a second CSV for vehicles. Build a JSON directory of the drivers, a JSON inventory from vehicles, then a PDF register using the inventory and directory.",
        "csv|csv|json:[1]|json:[2]|pdf:[3,4]",
        "driver vehicle directory inventory register",
    ),
    (
        "f22",
        "Create one PNG drawing and one PNG logo. Use the drawing to create one PNG preview. Prepare a DOCX letter using the logo and the preview.",
        "png|png|png:[1]|docx:[2,3]",
        "drawing logo preview letter",
    ),
    (
        "f23",
        "Create a TSV of bookings and one TSV of cancellations. Produce a PDF statement from bookings and an XLSX audit from both bookings and cancellations.",
        "tsv|tsv|pdf:[1]|xlsx:[1,2]",
        "booking cancel statement audit",
    ),
    (
        "f24",
        "Create a JSON schema. Separately create a JSON catalog. Derive a TXT glossary from the schema and a CSV index from the catalog. Merge glossary and index into an MD guide.",
        "json|json|txt:[1]|csv:[2]|md:[3,4]",
        "schema catalog glossary index guide",
    ),
)

ALL_ROLE_CASES = ROLE_CASES + MIXED_ROLES + CROSS_REFERENCES

# For these individually named exports the sentence fixes the order too.
# The graph matcher otherwise treats interchangeable siblings as equivalent.
_SEPARATE_ORDER = {
    "bind07": (1, 2),
    "mix02": (1, 2),
    "f09": (2, 1),
    "mix16": (2, 1),
    "f20": (2, 1),
}
EXPORT_ORDER = {
    goal: _SEPARATE_ORDER[name] for name, goal, _, _ in ALL_ROLE_CASES if name in _SEPARATE_ORDER
}

# Change the named source order only. Each of the 12 pairs must still
# preserve the original dependency of each earlier file, including merges.
_EXPORT_TASKS = (
    (
        "先做一份名单 DOCX 和一份须知 DOCX。",
        "名单 须知",
        "docx|docx",
        "将{a}和{b}分别导出为一份 PDF。",
        "pdf",
        (1, 2),
    ),
    (
        "写一份 MD 说明和一份 MD 附录。",
        "说明 附录",
        "md|md",
        "将{a}和{b}分别另存为一份 TXT。",
        "txt",
        (1, 2),
    ),
    (
        "做一份手册 DOCX，从手册写一份摘要 DOCX。",
        "手册 摘要",
        "docx|docx:[1]",
        "将{a}和{b}分别转换成一份 PDF。",
        "pdf",
        (1, 2),
    ),
    (
        "先写一份 TXT 初稿，把初稿改写成一份 TXT 定稿。",
        "初稿 定稿",
        "txt|txt:[1]",
        "将{a}和{b}分别导出一份 PDF。",
        "pdf",
        (1, 2),
    ),
    (
        "先写一份 MD 条款。将条款改写为一份 MD 合同，用合同制作一份 MD 清单。",
        "条款 合同 清单",
        "md|md:[1]|md:[2]",
        "将{a}和{b}分别另存为一份 PDF。",
        "pdf",
        (1, 3),
    ),
    (
        "生成一份报价 CSV 和一份库存 CSV。把报价和库存合成一份对照表 CSV。",
        "报价 库存 对照表",
        "csv|csv|csv:[1,2]",
        "将{a}和{b}分别导出一份 XLSX。",
        "xlsx",
        (2, 3),
    ),
    (
        "Create one DOCX roster and one DOCX agenda. ",
        "roster agenda",
        "docx|docx",
        "Export {a} and {b} separately as a PDF.",
        "pdf",
        (1, 2),
    ),
    (
        "Write a markdown preface and a markdown appendix. ",
        "preface appendix",
        "md|md",
        "Save the {a} and the {b} separately as TXT.",
        "txt",
        (1, 2),
    ),
    (
        "Write a TXT transcript. Use the transcript to create a TXT summary. ",
        "transcript summary",
        "txt|txt:[1]",
        "Convert {a} and {b} separately into a PDF.",
        "pdf",
        (1, 2),
    ),
    (
        "Create a DOCX proposal and generate a DOCX outline from the proposal. ",
        "proposal outline",
        "docx|docx:[1]",
        "Export the {a} and the {b} separately to PDF.",
        "pdf",
        (1, 2),
    ),
    (
        "Make one MD draft. Derive an MD handbook from the draft. Use the handbook for one MD quiz. ",
        "draft handbook quiz",
        "md|md:[1]|md:[2]",
        "Save {a} and {b} separately as a PDF.",
        "pdf",
        (1, 3),
    ),
    (
        "Create one CSV register and one CSV journal. Combine the register and journal into a CSV ledger. ",
        "register journal ledger",
        "csv|csv|csv:[1,2]",
        "Export the {a} and the {b} separately as XLSX.",
        "xlsx",
        (2, 3),
    ),
)


def _export_pairs() -> tuple[tuple[tuple[str, str, str, str], ...], dict[str, tuple[int, int]]]:
    result = []
    orders = {}
    for n, (stem, labels, graph, template, ext, order) in enumerate(_EXPORT_TASKS, 1):
        names = labels.split()
        for mark, (left, right) in (("a", order), ("b", order[::-1])):
            x, y = names[left - 1], names[right - 1]
            goal = stem + template.format(a=x, b=y)
            orders[goal] = (left, right)
            key = f"{graph}|{ext}:[{left}]|{ext}:[{right}]"
            result.append((f"{n:02d}{mark}", goal, key, f"{labels} {x} {y}"))
    return tuple(result), orders


EXPORT_CASES, _ORDERED = _export_pairs()
EXPORT_ORDER.update(_ORDERED)

# A separate corpus of parallel conversions with crossed source groups.
# "delivery" and its regular plural are both literal uses in the task.
GROUP_CASES = (
    (
        "delivery",
        "Make three CSV orders and one CSV refund. For each order, prepare a TSV ticket. Merge all tickets into an MD ledger. From the refund, create a TSV adjustment. Combine ledger and adjustment into one MD statement.",
        "csv|csv|csv|csv|tsv:[1]|tsv:[2]|tsv:[3]|md:[5,6,7]|tsv:[4]|md:[8,9]",
        "order order order refund ticket ticket ticket ledger adjustment statement",
    ),
    (
        "survey",
        "Write two TXT surveys and three TXT interviews. Convert each interview into an MD outline. Turn each survey into one MD digest. Combine all digests into one TXT review.",
        "txt|txt|txt|txt|txt|md:[3]|md:[4]|md:[5]|md:[1]|md:[2]|txt:[9,10]",
        "survey survey interview interview interview outline outline outline digest digest review",
    ),
    (
        "print",
        "Create one MD cover and three MD chapters. Export each chapter as a PDF insert. Use the cover to make a PDF jacket. Merge all inserts into one PDF interior. Combine the jacket and interior into a PDF proof.",
        "md|md|md|md|pdf:[2]|pdf:[3]|pdf:[4]|pdf:[1]|pdf:[5,6,7]|pdf:[8,9]",
        "cover chapter chapter chapter insert insert insert jacket interior proof",
    ),
    (
        "packing",
        "Make two CSV boxes and two CSV invoices. For each invoice, write an MD note. For each box, write an MD label. Merge all labels into a TXT manifest. Merge all notes into a TXT register.",
        "csv|csv|csv|csv|md:[3]|md:[4]|md:[1]|md:[2]|txt:[7,8]|txt:[5,6]",
        "box box invoice invoice note note label label manifest register",
    ),
    (
        "group",
        "Prepare two TXT recipes and one TXT recipe index. Make one MD card for each recipe. Combine all cards into one MD book. From the recipe index, create one MD appendix. Merge book and appendix into one PDF cookbook.",
        "txt|txt|txt|md:[1]|md:[2]|md:[4,5]|md:[3]|pdf:[6,7]",
        "recipe recipe index card card book appendix cookbook",
    ),
    (
        "attendees",
        "Create one CSV roster and three CSV sessions. For each session, create one TSV agenda. Combine all agendas into a single MD schedule. Use the roster and schedule to write an MD invitation.",
        "csv|csv|csv|csv|tsv:[2]|tsv:[3]|tsv:[4]|md:[5,6,7]|md:[1,8]",
        "roster session session session agenda agenda agenda schedule invitation",
    ),
    (
        "watch",
        "Create two TSV batches and two TSV deliveries. Create one CSV report for each batch. Create one CSV slip for each delivery. Combine all slips into one TSV summary. Combine all reports into a TSV audit. Merge audit and summary into a CSV log.",
        "tsv|tsv|tsv|tsv|csv:[1]|csv:[2]|csv:[3]|csv:[4]|tsv:[7,8]|tsv:[5,6]|csv:[9,10]",
        "batch batch delivery|deliveries delivery|deliveries report report slip slip summary audit log",
    ),
    (
        "cities",
        "Make three CSV cities and two CSV districts. Generate one MD profile for each city. Generate one MD guide for each district. Merge all guides into a PDF atlas. Merge all profiles into a PDF directory.",
        "csv|csv|csv|csv|csv|md:[1]|md:[2]|md:[3]|md:[4]|md:[5]|pdf:[9,10]|pdf:[6,7,8]",
        "cit cit cit district district profile profile profile guide guide atlas directory",
    ),
    (
        "release",
        "Write two MD announcements and two MD articles. Turn each article into one TXT abstract. Turn each announcement into one TXT teaser. Merge all abstracts into an MD review. Combine all teasers into an MD digest. Make a PDF bulletin from the digest and review.",
        "md|md|md|md|txt:[3]|txt:[4]|txt:[1]|txt:[2]|md:[5,6]|md:[7,8]|pdf:[9,10]",
        "announcement announcement article article abstract abstract teaser teaser review digest bulletin",
    ),
    (
        "cards",
        "Make two CSV libraries and one CSV map. Create an MD card for each library. Merge all cards into an MD handbook. Make a PDF guide from the handbook and map. Export the guide as a PNG poster.",
        "csv|csv|csv|md:[1]|md:[2]|md:[4,5]|pdf:[3,6]|png:[7]",
        "librar librar map card card handbook guide poster",
    ),
    (
        "contracts",
        "Create two TXT contracts and two TXT amendments. Write one MD abstract for each amendment. Produce one MD memo for each contract. Create a PDF appendix from all memos. Create a PDF overview from all abstracts. Combine the appendix and overview into a PDF bundle.",
        "txt|txt|txt|txt|md:[3]|md:[4]|md:[1]|md:[2]|pdf:[7,8]|pdf:[5,6]|pdf:[9,10]",
        "contract contract amendment amendment abstract abstract memo memo appendix overview bundle",
    ),
    (
        "manual",
        "Create two MD manuals and two MD notices. For each manual create one PDF booklet. For each notice create one PDF flyer. Merge all flyers into a PDF pack. Export the pack as one PNG preview.",
        "md|md|md|md|pdf:[1]|pdf:[2]|pdf:[3]|pdf:[4]|pdf:[7,8]|png:[9]",
        "manual manual notice notice booklet booklet flyer flyer pack preview",
    ),
    (
        "退换",
        "制作 3 份退货 CSV 和 1 份换货 CSV。每份退货做一份退货明细 TSV。把所有退货明细合成一份退货台账 MD。用换货生成一份补发单 TSV。把退货台账和补发单汇总成一份月报 MD。",
        "csv|csv|csv|csv|tsv:[1]|tsv:[2]|tsv:[3]|md:[5,6,7]|tsv:[4]|md:[8,9]",
        "退货 退货 退货 换货 退货明细 退货明细 退货明细 退货台账 补发 月报",
    ),
    (
        "车间",
        "做两份生产 CSV 和三份检验 CSV。将每份检验转成一份质检表 TSV。将每份生产转成一份工单 TSV。合并所有工单生成一份排期 MD。",
        "csv|csv|csv|csv|csv|tsv:[3]|tsv:[4]|tsv:[5]|tsv:[1]|tsv:[2]|md:[9,10]",
        "生产 生产 检验 检验 检验 质检 质检 质检 工单 工单 排期",
    ),
    (
        "核销",
        "先做一份票据 CSV 和两份报销 CSV。为每份报销各生成一份报销明细 TSV。把报销明细合并为一份报销总表 TSV。根据票据生成一份凭证 MD。用凭证和报销总表制作一份核销单 MD。",
        "csv|csv|csv|tsv:[2]|tsv:[3]|tsv:[4,5]|md:[1]|md:[6,7]",
        "票据 报销 报销 报销明细 报销明细 报销总表 凭证 核销",
    ),
    (
        "巡检",
        "生成两份设备 TXT 和两份测点 TXT。每份测点各写一份记录 MD。每份设备各写一份检查单 MD。把全部检查单合并成一份清单 TXT。把全部记录合并成一份月报 TXT。",
        "txt|txt|txt|txt|md:[3]|md:[4]|md:[1]|md:[2]|txt:[7,8]|txt:[5,6]",
        "设备 设备 测点 测点 记录 记录 检查单 检查单 清单 月报",
    ),
    (
        "清册",
        "准备两份场馆 CSV 和一份场馆索引 CSV。每份场馆做一份简介 MD。把全部简介汇总为一份手册 MD。用场馆索引生成一份附录 MD。将手册和附录合并为一份指南 PDF。",
        "csv|csv|csv|md:[1]|md:[2]|md:[4,5]|md:[3]|pdf:[6,7]",
        "场馆 场馆 场馆索引 简介 简介 手册 附录 指南",
    ),
    (
        "交付",
        "创建 1 份客户 CSV 和 3 份订单 CSV。给每份订单生成一份发货单 TSV。将所有发货单合并成一份发货汇总 MD。根据客户和发货汇总生成一份通知 MD。",
        "csv|csv|csv|csv|tsv:[2]|tsv:[3]|tsv:[4]|md:[5,6,7]|md:[1,8]",
        "客户 订单 订单 订单 发货单 发货单 发货单 发货汇总 通知",
    ),
    (
        "诊断",
        "制作两份读数 TSV 和两份标定 TSV。每份读数生成一份曲线 CSV。每份标定生成一份偏差 CSV。把全部偏差合并为一份校正表 TSV。把全部曲线合并为一份趋势表 TSV。将校正表和趋势表合并成一份报告 MD。",
        "tsv|tsv|tsv|tsv|csv:[1]|csv:[2]|csv:[3]|csv:[4]|tsv:[7,8]|tsv:[5,6]|md:[9,10]",
        "读数 读数 标定 标定 曲线 曲线 偏差 偏差 校正表 趋势表 报告",
    ),
    (
        "调研",
        "先做三份访谈 TXT 和两份问卷 TXT。把每份访谈改写成一份摘要 MD。把每份问卷转成一份提要 MD。将全部提要合并为一份统计 PDF。将全部摘要合并为一份纪要 PDF。",
        "txt|txt|txt|txt|txt|md:[1]|md:[2]|md:[3]|md:[4]|md:[5]|pdf:[9,10]|pdf:[6,7,8]",
        "访谈 访谈 访谈 问卷 问卷 摘要 摘要 摘要 提要 提要 统计 纪要",
    ),
    (
        "档案",
        "新建两份公告 MD 和两份简报 MD。每份简报导出一份简讯 TXT。每份公告导出一份通知 TXT。把所有简讯合并成一份周刊 MD。把所有通知合并成一份快报 MD。用周刊和快报生成一份合订本 PDF。",
        "md|md|md|md|txt:[3]|txt:[4]|txt:[1]|txt:[2]|md:[5,6]|md:[7,8]|pdf:[9,10]",
        "公告 公告 简报 简报 简讯 简讯 通知 通知 周刊 快报 合订本",
    ),
    (
        "招募",
        "写两份部门 TXT 和一份联系人 TXT。为每份部门生成一份岗位 MD。把所有岗位合并成一份职位表 MD。用职位表和联系人生成一份简章 PDF。将简章导出为一张海报 PNG。",
        "txt|txt|txt|md:[1]|md:[2]|md:[4,5]|pdf:[3,6]|png:[7]",
        "部门 部门 联系人 岗位 岗位 职位表 简章 海报",
    ),
    (
        "案例",
        "做两份案例 TXT 和两份条款 TXT。每份条款分别写一份注解 MD。每份案例分别写一份分析 MD。合并所有分析生成一份研究 PDF。合并所有注解生成一份附表 PDF。把研究和附表合成一份文集 PDF。",
        "txt|txt|txt|txt|md:[3]|md:[4]|md:[1]|md:[2]|pdf:[7,8]|pdf:[5,6]|pdf:[9,10]",
        "案例 案例 条款 条款 注解 注解 分析 分析 研究 附表 文集",
    ),
    (
        "出版",
        "制作两份讲义 MD 和两份练习 MD。每份讲义各自导出成一份教材 PDF。每份练习各自导出成一份试卷 PDF。将所有试卷合并为一份题库 PDF。根据题库生成一张封面 PNG。",
        "md|md|md|md|pdf:[1]|pdf:[2]|pdf:[3]|pdf:[4]|pdf:[7,8]|png:[9]",
        "讲义 讲义 练习 练习 教材 教材 试卷 试卷 题库 封面",
    ),
)
