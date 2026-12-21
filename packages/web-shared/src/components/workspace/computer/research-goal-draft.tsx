import { useRef, useState } from "react";
import { REPORT_RECOVERY_ZH, REPORT_REVIEW_ZH } from "@/core/messages/report-retry";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  ChevronDownIcon,
  GlobeIcon,
  ListChecksIcon,
  LoaderCircleIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { CopyButton } from "@/components/workspace/copy-button";
import {
  previewResearchDraft,
  type ResearchBounds,
  type ResearchDraftPreview,
} from "@/core/computer/api";
import { cn } from "@/lib/utils";

export const siteFilterGuidance =
  "最多跟随 4 个站内链接找表。只比较一张表中符合条件的记录，无法确认表格完整时暂停。";

export function pageRangeGuidance(pages: number, site: boolean) {
  const start = site ? "最多跟随 4 个站内链接找表。" : "从给定网址开始。";
  return `${start}逐页核对前 ${pages} 页的页码和表头，合并后统一排名。缺页、重复或表头变化时暂停。`;
}

export const researchExamples = {
  按列找表:
    "https://softwaresolutions.net/reference/ 帮我在站内找带“Width x height (in)”这一列的表，按原顺序给我前五行，所有列都保留。",
  双列找表:
    "https://cosmoszoom.com/ 在站内找同时包含“Planet”和“Diameter (miles)”两列的数据表，按原顺序给我前三行，保留所有列。",
  跨目录找表:
    "https://sahahesap.com/en/tables/ 在本站跨目录找到一张同时包含“T temperature °C”和“μ dynamic viscosity mPa·s”两列的数据表，取前 3 行，保留全部列。",
  单页排名:
    "https://datadriftcharts.com/tallest-mountains/ 地理课上想用一个榜单，按海拔从高到低给我前4座山峰，附出处。",
  口语推荐:
    "https://www.geonames.org/countries/ 我想让宣传覆盖更多居民，你推荐哪 4 个国家？",
  带条件推荐:
    "https://www.geonames.org/countries/ 只看大洲为“EU”的记录，我想让宣传覆盖更多居民，你推荐哪 4 个国家？",
  站内筛选:
    "https://telescopesetup.com/ 在站内，只看类型为“Schmidt-Cassegrain”的记录，我希望携带时更轻，你推荐哪 3 款望远镜？",
  跨页推荐:
    "https://www.scrapethissite.com/pages/ 在站内，比较前 3 页，只看年份为“1992”且负场少于 35 的记录，我更看重赢球次数，你推荐哪 3 支球队？",
  卡片推荐:
    "https://www.ferryscanner.com/en/ferry-vessels 只比较本页显示的卡片，我想搭载更多乘客，你推荐哪 3 艘渡轮？",
  多表选型:
    "https://www.ricoh-imaging.com.cn/china/products/binoculars/s-series/spec.html 合并本页全部型号对照表，我希望实际视场更大，帮我选 3 款型号，指标你来定。",
  按用途挑选:
    "https://www.geonames.org/countries/ 我想让宣传覆盖更多居民，帮我选 4 个国家，指标你来定。",
  站内自主挑选:
    "https://viewourplanet.com/ 在站内，想找需要勘察的陆地范围更小的地方，帮我选 3 个岛屿，指标你来定。",
  筛选后排名:
    "https://www.geonames.org/countries/ 在本页只看大洲为“EU”的记录，找出人口最多的 4 个国家。",
  跨页比价:
    "https://books.toscrape.com/ 想从“Fiction”的前 3 页挑 5 本最便宜的书，附上“UPC”、“Availability”和“Number of reviews”。",
  逐项查详情:
    "https://www.geonames.org/countries/ 想知道人口最多的 3 个国家，逐一打开详情页，核对“Currency”和“ISO code”，保留来源。",
  两站口语推荐:
    "https://visittokyoguide.com/best-time-to-visit/ https://visitlisbonguide.com/best-time-to-visit/ 比较这两个页面，我想少碰到雨天，每站推荐 3 个月份。",
  两站找表:
    "https://visittokyoguide.com/ https://visitlisbonguide.com/ 在两个站内分别找表对比，想尽量少碰到雨天，每站推荐 3 个月份。",
  两站自主选指标:
    "https://visittokyoguide.com/best-time-to-visit/ https://visitlisbonguide.com/best-time-to-visit/ 分别在两个页面，想尽量少碰到雨天，帮我选 3 个月份，指标你来定。按名称对照排名，保留原值和来源。",
  两站对照:
    "https://viewourplanet.com/islands https://cv.cm/en/rankings/largest-islands/ 想对照两份榜单，各取面积最大的六个岛屿，看看同名的名次差最大的是哪个。",
  读手册:
    "https://manual.audacityteam.org/ 想学音频处理。从手册里查“噪声消除”、“录音”、“导出音频”，每篇列出前两个小节标题和链接。",
  核对数值:
    "https://www.python-httpx.org/ 在本站查证“网络无活动的默认超时时间”和“最大连接数的默认值”，逐项给出数值、原文依据和来源。",
  自选参数:
    "https://www.python-httpx.org/ 我想评估连接池容量和保活，帮我挑 3 个关键参数，核对默认值，附原文依据和来源。",
  学习路线:
    "https://docs.astral.sh/uv/ 我想学用 uv 管理 Python 项目，帮我规划一条入门路线。",
  重点小节:
    "https://docs.getpelican.com/en/latest/ 我想学安装 Pelican 并撰写博客上线，帮我规划 3 步学习路线，每步选一个重点小节。",
  标题与来源:
    "https://inkscape-manuals.readthedocs.io/en/latest/ 从手册中查“钢笔工具”、“对齐和分布”、“创建渐变”，只核对标题和来源。",
};
const tips: Record<string, string> = {
  column_rows_required:
    "请用引号标出一到两列，写明取前几行、保留全部列。「在本页」只看当前页，「在站内」从入口目录往下找。需要查同站其他目录时，请写「在本站跨目录」。",
  public_sources_required:
    "需要一到两个公开的 HTTPS 网址。请去掉私人参数和登录链接。",
  two_distinct_sources_required: "请换用不同网站的两个公开入口。",
  separate_delivery_required:
    "请先只写调研目标。计划生成后可选 WPS、演示稿、VS Code 校对和目标文件夹。",
  separate_sources_required:
    "比较两榜时，需给出两个网址，说明如何按同名项对照。",
  one_count_required:
    "排名取 1 到 10 项，手册每篇读 1 到 3 个小节。也可明确写“只核对标题和来源”。",
  detail_fields_required:
    "请只用一个网站，排名最多取 6 项。用引号写出详情页上的 1 到 3 个字段名。",
  one_recommendation_required:
    "请写明用途、对象和数量（1 到 10 项）。在一张表中可设一到两个筛选条件。需要到站内找表时，请以「在站内」开头。两站比较时要写明每站数量。",
  explicit_direction_required:
    "请说明排序方向和数量。也可以只说用途，勾选「让 Echo 选指标」。",
  unsupported_conditions:
    "先写筛选条件，再写排名。可指定一到两个字段，例如「只看大洲为“EU”的记录，找出人口最多的 4 个国家」。",
  public_brief_required:
    "请用简短的公开信息描述调研目标，去掉私人信息和网页操作。",
  manual_required: "请写明手册、主题和小节数量，或注明只核对标题和来源。",
  no_verified_plan:
    "没能从原文确认所有字段。请分开写出比较对象和指标，或给手册主题加上引号。",
};

const deliveries = [
  { label: "只读结果", files: "", info: "在对话里查看结果和来源。" },
  {
    label: "WPS 三份",
    files: "表格、简报和 PDF",
    info: "工作簿、可编辑简报和 PDF",
  },
  {
    label: "含演示稿",
    files: "表格、简报、PDF 和 PPTX 演示文稿",
    info: "再生成可编辑的 WPS 演示稿",
  },
  {
    label: "含 VS Code 校对",
    files: "表格、简报、PDF 和 PPTX 演示文稿",
    info: "共五份，含演示稿和经 VS Code 预览的 Markdown 核对清单",
  },
] as const;

function describeBounds(bounds?: ResearchBounds) {
  if (!bounds?.length) return [];
  const rules = bounds.map(([field, op, raw]) =>
    op === "=" ? field + "为“" + raw + "”" : field + " " + op + " " + raw,
  );
  return ["只保留" + rules.join(" 且 ") + "的记录。"];
}

function describe(plan: ResearchDraftPreview) {
  if (plan.scope === "table_rows") {
    const area = plan.across_sections ? "在同一网站跨目录" : "在入口目录内";
    const fields = plan.other_heading
      ? `同时含「${plan.heading}」和「${plan.other_heading}」两列`
      : `含「${plan.heading}」列`;
    return [
      plan.area === "site"
        ? `${area}找${fields}的表格，最多跟随 4 个链接。`
        : `只在当前页找${fields}的表格。`,
      `按网页原顺序取前 ${plan.count} 行，保留全部列和来源。`,
      "逐列核对表头。在同一页找到多张符合条件的表时暂停。",
    ];
  }
  if (plan.scope === "shortlist" && plan.area === "pair") {
    const order = plan.order === "highest" ? "从高到低" : "从低到高";
    return [
      `围绕「${plan.objective}」，从${plan.explore_sites ? "两站" : "两页"}分别选出 ${plan.count} 项。建议比较「${plan.entity}」的 ${plan.measure}，${order}排列。`,
      ...plan.hosts.map(
        (host, i) =>
          `${i === 0 ? "A" : "B"} · ${host}${plan.sections?.[i] ? " · " + plan.sections[i] : ""}`,
      ),
      plan.explore_sites
        ? "从两个入口分别出发，每站最多跟随 4 个站内链接。只比较实际核对的两张表，范围或口径不清时暂停。"
        : "两站分别选取并核对指标。遇到多张候选表时，会请你分站选表。口径或排序方向不同会暂停。",
      plan.rank_gap
        ? "按完全同名项对照名次，保留最大差值的所有并列项。"
        : "对照完全同名的入选项，保留两站原值和来源。",
      ...(plan.peer_lookup
        ? ["逐项核对另一张完整表，补上未入选的同名记录的名次和原值。"]
        : []),
    ];
  }
  if (plan.scope === "shortlist")
    return [
      "围绕「" +
        plan.objective +
        "」，" +
        (plan.section
          ? "从本页「" + plan.section + "」部分挑选 "
          : plan.area === "site"
            ? "在站内挑选 "
            : plan.area === "cards"
              ? "只从本页已显示的卡片中挑选 "
              : plan.area === "model_tables"
                ? "合并本页全部型号对照表，挑选 "
                : (plan.pages ?? 1) > 1
                  ? "合并分页数据，挑选 "
                  : "从本页挑选 ") +
        plan.count +
        " 项。",
      ...describeBounds(plan.bounds),
      "初步建议比较「" +
        plan.entity +
        "」的 " +
        plan.measure +
        "，" +
        (plan.order === "highest" ? "从高到低" : "从低到高") +
        "排列。",
      plan.pages && plan.pages > 1
        ? pageRangeGuidance(plan.pages, plan.area === "site")
        : plan.area === "cards"
          ? "按卡片标题识别条目，再核对各项标签和数值。不会打开卡片、翻页或加载更多。"
          : plan.area === "model_tables"
            ? "逐表核对型号与参数。表格不连续、参数顺序不同或型号重复时暂停。"
            : plan.area === "site" && plan.bounds?.length
              ? siteFilterGuidance
              : plan.area === "page" && !plan.section
                ? "发送后按原目标重新选指标。只看当前页，先检查表格，没有表格或页签时尝试识别成组卡片。依据不足时暂停。"
                : "发送后按原目标重新选指标，并与可见表头核对。只采用一项指标，依据不足时暂停。",
    ];
  if (plan.scope === "parameters")
    return [
      "围绕「" + plan.objective + "」，建议先查这些方向",
      "发送后，从同站文档里选出 " +
        plan.count +
        " 个相关参数。名称以原文为准。",
      "逐项核对默认值，附原句和来源。证据不足时暂停。",
    ];
  if (plan.scope === "numbers")
    return [
      "逐项在这个网站查找原文",
      "如果正文没有直接给出数值，继续查看相关页面。最多查阅 8 页。",
      "保留数值、原句和来源。依据不足或数值冲突时暂停。",
    ];
  if (plan.scope === "study")
    return [
      "围绕「" + plan.objective + "」拟了这些学习方向，还没访问网站。",
      "发送后，从目录选择 " +
        (plan.count || "3–5") +
        " 篇文档，按学习顺序排列。",
      plan.focus_section
        ? "每步选一个重点小节，保留原名和页面链接。找不到合适的小节时暂停。"
        : "逐页核对标题和来源，复查顺序。证据不足时暂停。",
    ];
  if (plan.scope === "reading")
    return [
      "从目录为每个主题找到一篇文章",
      plan.count === 0
        ? "逐页核对标题和来源，不提取小节。"
        : "核对页面标题和前 " + plan.count + " 个小节标题，保留来源。",
    ];
  if (plan.scope === "catalog") {
    const pages = plan.pages ?? 1;
    return [
      "找到「" +
        plan.entity +
        "」栏目，" +
        (pages > 1 ? "合并前 " + pages + " 页的商品。" : "读取当前页的商品。"),
      "按标价" +
        (plan.order === "highest" ? "从高到低" : "从低到高") +
        "选出 " +
        plan.count +
        " 件，保留名称、价格和来源。",
      "只打开入选商品的同站详情页，逐项核对以下字段。不会加购或下单。",
    ];
  }
  const value =
    plan.measure +
    (plan.reduction === "sum"
      ? "合计"
      : plan.reduction === "mean"
        ? "平均值"
        : "");
  return [
    plan.scope === "site"
      ? "在站内寻找含所需字段的表格"
      : plan.scope === "pair"
        ? "分开读取两个入口的榜单"
        : plan.detail_fields?.length
          ? "先在当前页确定用于排名的表格"
          : "只读取当前页的表格",
    ...describeBounds(plan.bounds),
    (plan.reduction
      ? "按" + plan.entity + "分组，计算" + value + "。"
      : "比较" + plan.entity + "的" + value + "。") +
      (plan.order === "highest" ? "从高到低" : "从低到高") +
      (plan.scope === "pair" ? "各取" : "取") +
      "前 " +
      plan.count +
      " 项。",
    ...(plan.detail_fields?.length
      ? ["逐一打开入选项的同站详情页，核对标题和字段。缺少依据时暂停。"]
      : []),
    ...(plan.scope === "pair"
      ? [
          plan.rank_gap
            ? "按同名项对照，列出名次差最大的所有并列项。"
            : "按同名项对照排名，列出双方原值和来源。",
        ]
      : []),
  ];
}

export function ResearchGoalDraft({
  initial,
  close,
  composer = false,
}: {
  initial?: string;
  close: (template?: string) => void;
  composer?: boolean;
}) {
  const [goal, setGoal] = useState(
    () => initial?.trim() || (composer ? "" : researchExamples.单页排名),
  );
  const [inferPurpose, setInferPurpose] = useState(false);
  const [examplesOpen, setExamplesOpen] = useState(
    () => !composer || !initial?.trim(),
  );
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [plan, setPlan] = useState<ResearchDraftPreview | null>(null);
  const [delivery, setDelivery] = useState(0);
  const [confirmData, setConfirmData] = useState(false);
  const [checkPeers, setCheckPeers] = useState(false);
  const canCheck =
    plan?.scope === "shortlist" &&
    plan.area === "pair" &&
    plan.can_peer_lookup === true &&
    !plan.peer_lookup;
  const peerInstruction =
    canCheck && checkPeers
      ? /[\u3400-\u9fff]/u.test(plan.entity)
        ? "补查入选项在另一张完整表中的名次和原值。"
        : " Check each pick's rank and value in the other full table."
      : "";
  const [recoverFiles, setRecoverFiles] = useState(false);
  const [folder, setFolder] = useState("research_notes");
  const revision = useRef(0);
  const option = deliveries[delivery]!;
  const validFolder =
    /^[\p{L}\p{N}_][\p{L}\p{N}_ -]{0,55}$/u.test(folder) &&
    folder.trim() === folder &&
    !/^(?:con|prn|aux|nul|com\d|lpt\d)$/i.test(folder);
  const instruction = plan
    ? plan.task +
      peerInstruction +
      (option.files && plan.can_report
        ? " 用 WPS 生成" +
          option.files +
          "，放进新建的「" +
          folder +
          "」文件夹。" +
          (delivery === 3
            ? "生成 Markdown 核对清单，并用 VS Code 预览核对。"
            : "") +
          (confirmData
            ? REPORT_REVIEW_ZH + (recoverFiles ? REPORT_RECOVERY_ZH : "")
            : "")
        : "")
    : "";
  const tooLong = Array.from(goal.trim()).length > 1500;
  const invalid =
    (delivery > 0 && !validFolder) || Array.from(instruction).length > 1500;

  function edit(value: string) {
    revision.current++;
    setGoal(value);
    setError("");
    setPending(false);
    setCheckPeers(false);
    setPlan(null);
    setDelivery(0);
    setConfirmData(false);
    setRecoverFiles(false);
  }
  async function draft() {
    if (pending || !goal.trim() || tooLong) return;
    const id = ++revision.current;
    setPlan(null);
    setError("");
    setPending(true);
    setCheckPeers(false);
    setDelivery(0);
    setConfirmData(false);
    setRecoverFiles(false);
    try {
      const result = inferPurpose
        ? await previewResearchDraft(goal.trim(), true)
        : await previewResearchDraft(goal.trim());
      if (revision.current !== id) return;
      if (!result.ok) {
        setError(
          tips[result.reason] ?? "未能形成可核对的计划。请补充目标和公开入口。",
        );
        return;
      }
      if (
        inferPurpose &&
        (result.scope !== "shortlist" || !result.inferred_purpose)
      ) {
        setError("没有收到可核对的推荐计划，请检查目标和当前服务版本。");
        return;
      }
      setPlan(result);
      if (composer) setExamplesOpen(false);
    } catch {
      if (revision.current === id)
        setError("暂时无法拟定计划。请确认浏览器插件、当前模型和隐私设置。");
    } finally {
      if (revision.current === id) setPending(false);
    }
  }
  return (
    <section
      aria-label="网页调研计划"
      className={cn(
        "flex min-w-0 flex-col gap-2 text-xs leading-relaxed text-muted-foreground",
        !composer && "border-t border-border-subtle pt-3",
      )}
    >
      {!composer && (
        <div className="flex flex-wrap items-center gap-2">
          <GlobeIcon aria-hidden className="size-3.5" />
          <span className="mr-auto font-medium text-foreground">
            网页调研计划
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => close()}
          >
            <ArrowLeftIcon aria-hidden />
            返回预览
          </Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-sm font-medium text-foreground">调研目标</span>
        <label className="mr-auto inline-flex min-h-7 cursor-pointer items-center gap-1.5 text-muted-foreground hover:text-foreground has-checked:text-teal-800 dark:has-checked:text-teal-200">
          <input
            type="checkbox"
            className="size-3.5 shrink-0 accent-teal-700 dark:accent-teal-300"
            checked={inferPurpose}
            onChange={(event) => {
              setInferPurpose(event.target.checked);
              edit(goal);
            }}
          />
          让 Echo 选指标
        </label>
        <button
          type="button"
          className="inline-flex min-h-7 items-center gap-1 rounded-md px-1.5 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-ring"
          aria-expanded={examplesOpen}
          onClick={() => setExamplesOpen((v) => !v)}
        >
          {examplesOpen ? "收起示例" : "查看示例"}
          <ChevronDownIcon
            className={cn(
              "size-3.5 motion-safe:transition-transform",
              examplesOpen && "rotate-180",
            )}
            aria-hidden
          />
        </button>
      </div>
      {examplesOpen && (
        <div
          className="flex flex-wrap gap-x-1.5 gap-y-1.5"
          role="group"
          aria-label="调研目标示例"
        >
          {Object.entries(researchExamples).map(([name, text]) => (
            <button
              type="button"
              className="min-h-7 rounded-md border border-border/50 bg-muted/30 px-2 text-foreground/80 hover:bg-muted focus-visible:outline-ring aria-pressed:border-teal-600/35 aria-pressed:bg-teal-500/10 aria-pressed:font-medium aria-pressed:text-teal-800 dark:aria-pressed:text-teal-200"
              key={name}
              onClick={() => {
                setInferPurpose(
                  name === "口语推荐" ||
                    name === "带条件推荐" ||
                    name === "站内筛选" ||
                    name === "跨页推荐" ||
                    name === "卡片推荐" ||
                    name === "两站口语推荐" ||
                    name === "两站找表",
                );
                edit(text);
              }}
              aria-pressed={text === goal}
            >
              {name}
            </button>
          ))}
        </div>
      )}
      <Textarea
        aria-label="调研目标"
        className="min-h-16 resize-y bg-background text-[13px] leading-relaxed md:text-[13px]"
        rows={3}
        value={goal}
        placeholder={
          inferPurpose
            ? "贴上公开网址，写下用途、候选对象和数量"
            : "贴上公开网址，写下用途或指标、比较对象和数量"
        }
        onChange={(e) => edit(e.target.value)}
      />
      {inferPurpose && !plan && (
        <p>
          可贴一个公开网址，或贴两个网址后写「比较这两个页面，我想少碰到雨天，每站推荐
          3 个月份」。
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-40 flex-1">
          {tooLong
            ? "请将目标精简到 1500 字以内。"
            : "只向模型提供去掉网址的目标，最多调用 3 次。拟定时不访问网站或写文件。"}
        </p>
        <Button
          type="button"
          disabled={pending || tooLong || !goal.trim()}
          size="sm"
          variant="outline"
          onClick={() => void draft()}
        >
          {pending ? (
            <LoaderCircleIcon
              aria-hidden
              className="size-3.5 animate-spin motion-reduce:animate-none"
            />
          ) : (
            <ListChecksIcon aria-hidden className="size-3.5" />
          )}
          {pending ? "正在拟定…" : "拟定调研计划"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {plan && (
        <div className="space-y-3 rounded-xl border border-border/70 bg-muted/20 p-3 sm:p-3.5">
          <div role="status" className="flex flex-wrap justify-between gap-x-2">
            <span className="inline-flex items-center gap-1.5 font-medium text-teal-800 dark:text-teal-200">
              <ListChecksIcon aria-hidden className="size-4" />
              调研草稿 · 未执行
            </span>
            <span className="tabular-nums">
              {plan.model_calls} 次模型调用 ·{" "}
              {(plan.duration_ms / 1000).toFixed(1)} 秒
            </span>
          </div>
          <div className="flex flex-wrap gap-1">
            {plan.hosts.map((host) => (
              <span
                className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md bg-muted px-2 py-1 font-mono text-micro break-all text-foreground"
                key={host}
              >
                <GlobeIcon
                  className="size-3 shrink-0 text-muted-foreground"
                  aria-hidden
                />
                <bdi>{host}</bdi>
              </span>
            ))}
          </div>
          <ol aria-label="拟定步骤" className="space-y-2 text-foreground">
            {describe(plan).map((step, i) => (
              <li key={i} className="flex items-start gap-2">
                <span
                  aria-hidden
                  className="flex size-5 shrink-0 items-center justify-center rounded-full bg-teal-600/10 font-medium tabular-nums text-teal-800 dark:bg-teal-400/15 dark:text-teal-200"
                >
                  {i + 1}
                </span>
                <div className="min-w-0 flex-1 break-words">
                  {step}
                  {i === 2 &&
                  "detail_fields" in plan &&
                  plan.detail_fields?.length ? (
                    <ul
                      aria-label="待核对字段"
                      className="mt-1 flex flex-wrap gap-1"
                    >
                      {plan.detail_fields.map((field) => (
                        <li
                          className="min-w-0 max-w-full rounded-md border border-border/60 px-1.5 text-muted-foreground"
                          key={field}
                        >
                          <bdi className="break-words">{field}</bdi>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {i === 0 &&
                    (plan.scope === "reading" ||
                      plan.scope === "study" ||
                      plan.scope === "parameters" ||
                      plan.scope === "numbers") && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {plan.topics.map((t) => (
                          <span
                            className="rounded-md border border-border/60 px-1.5 text-muted-foreground"
                            key={t}
                          >
                            {t}
                          </span>
                        ))}
                      </div>
                    )}
                </div>
              </li>
            ))}
          </ol>
          {canCheck && (
            <label className="flex min-h-10 cursor-pointer items-start gap-2 rounded-lg border border-border/60 bg-background/50 p-2.5">
              <input
                type="checkbox"
                className="mt-0.5 size-4 shrink-0 accent-teal-700"
                checked={checkPeers}
                onChange={(event) => setCheckPeers(event.currentTarget.checked)}
                aria-label="补查另一表的完整排名"
              />
              <span className="min-w-0">
                <span className="block font-medium text-foreground">
                  补查另一表的完整排名
                </span>
                <span className="mt-0.5 block">
                  只查这批入选项。即使没进另一榜前 {plan.count}{" "}
                  名，也会核对它在该表的名次和原值。
                </span>
              </span>
            </label>
          )}
          {plan.can_report && (
            <fieldset className="min-w-0 space-y-1.5 border-t border-border/60 pt-2">
              <legend className="pr-2 font-medium text-foreground">
                交付方式
              </legend>
              <div className="flex flex-wrap gap-1">
                {deliveries.map(({ label }, i) => (
                  <button
                    type="button"
                    key={label}
                    aria-pressed={i === delivery}
                    className={cn(
                      "inline-flex min-h-8 items-center gap-1 rounded-md px-2 motion-safe:transition-colors focus-visible:outline-ring",
                      i === delivery
                        ? "bg-teal-600/10 font-medium text-teal-800 ring-1 ring-inset ring-teal-600/25 dark:bg-teal-400/15 dark:text-teal-200 dark:ring-teal-300/30"
                        : "hover:bg-muted",
                    )}
                    onClick={() => {
                      if (i !== delivery) setRecoverFiles(false);
                      setDelivery(i);
                      if (!i) setConfirmData(false);
                    }}
                  >
                    {i === delivery && (
                      <CheckIcon aria-hidden className="size-3" />
                    )}
                    {label}
                  </button>
                ))}
              </div>
              <p>{option.info}</p>
              {delivery > 0 && (
                <label className="flex flex-wrap items-center gap-2">
                  新文件夹
                  <input
                    className="h-8 min-w-32 flex-1 rounded-md border border-input bg-background px-2 text-foreground focus-visible:outline-ring"
                    value={folder}
                    aria-invalid={!validFolder}
                    onChange={(e) => {
                      setFolder(e.target.value);
                      setRecoverFiles(false);
                    }}
                  />
                </label>
              )}
              {delivery > 0 && (
                <label className="flex cursor-pointer items-start gap-2 rounded-md bg-muted/60 px-2.5 py-2 has-checked:bg-teal-600/10">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 shrink-0 accent-teal-700 dark:accent-teal-300"
                    aria-label="确认后再生成文件"
                    checked={confirmData}
                    onChange={(event) => {
                      setConfirmData(event.target.checked);
                      setRecoverFiles(false);
                    }}
                  />
                  <span className="min-w-0">
                    <span className="block font-medium text-foreground">
                      确认后再生成文件
                    </span>
                    先看数据和来源。在同一对话回复「确认生成文件」，复查通过后再写入。
                  </span>
                </label>
              )}
              {delivery > 0 && confirmData && (
                <label className="ml-3 flex cursor-pointer items-start gap-2 rounded-md border-l-2 border-teal-600/35 px-2.5 py-1.5 has-checked:bg-teal-600/10">
                  <input
                    type="checkbox"
                    className="mt-0.5 size-4 shrink-0 accent-teal-700 dark:accent-teal-300"
                    aria-label="加密暂存已核验文件"
                    checked={recoverFiles}
                    onChange={(event) => setRecoverFiles(event.target.checked)}
                  />
                  <span className="min-w-0">
                    <span className="block font-medium text-foreground">
                      加密暂存已核验文件
                    </span>
                    Windows 本地工作区可恢复 30
                    分钟。服务重启后，在原对话重发同一任务，核对新预览并重新确认。
                  </span>
                </label>
              )}
            </fieldset>
          )}
          {invalid ? (
            <p role="alert" className="text-destructive">
              {!validFolder
                ? "用 1 到 56 个字母、汉字、数字、空格、下划线或连字符命名。请勿使用路径或系统保留名。"
                : "请精简任务至 1500 字以内。"}
            </p>
          ) : (
            <p className="select-text rounded-lg bg-background/80 p-2 break-words text-foreground">
              {instruction}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <span className="min-w-32 flex-1">
              {plan.scope === "shortlist" && plan.inferred_purpose
                ? plan.bounds?.length
                  ? "请核对筛选条件、用途和数量再发送。"
                  : "已改写为推荐请求，请核对用途和数量再发送。"
                : "对照原目标核对范围，编辑后再发送。"}
            </span>
            <CopyButton
              key={instruction}
              aria-label="复制调研任务"
              disabled={invalid}
              clipboardData={invalid ? "" : instruction}
            />
            <Button
              type="button"
              size="sm"
              disabled={invalid}
              onClick={() => close(instruction)}
            >
              {composer
                ? initial
                  ? "替换输入框原文"
                  : "填入输入框"
                : "编辑并预览"}
              <ArrowRightIcon aria-hidden />
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
