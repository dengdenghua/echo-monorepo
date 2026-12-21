import { useEffect, useRef, useState } from "react";
import { useInRouterContext, useNavigate } from "react-router-dom";
import {
  CheckCircle2Icon,
  ChevronDownIcon,
  CircleDashedIcon,
  GlobeIcon,
  LoaderCircleIcon,
  MonitorIcon,
  MessageSquarePlusIcon,
  RefreshCwIcon,
  RouteIcon,
  ScanLineIcon,
  XCircleIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { CopyButton } from "@/components/workspace/copy-button";
import { prepareComputerComposer } from "@/core/computer/task-composer";
import {
  type ComputerDiagnosticMode,
  type ComputerModelPreviewResponse,
  type ComputerRoutePreviewResponse,
  type ComputerUseBenchmarkReport,
  type DesktopPlanPreviewResponse,
  fetchComputerUseV2Benchmark,
  previewComputerModelChoice,
  previewComputerUseRoute,
  previewDesktopFilePlan,
  runComputerUseV2Benchmark,
} from "@/core/computer/api";
import { cn } from "@/lib/utils";

import { BrowserTrialSummary } from "./computer-browser-trial-summary";
import { DesktopGoalDraft, FileOrder } from "./desktop-file-plan";
import {
  ResearchGoalDraft,
  pageRangeGuidance,
  researchExamples,
  siteFilterGuidance,
} from "@/components/workspace/computer/research-goal-draft";

const PRESETS = {
  基础操作: [
    ["命令行", "用 git status 检查项目改动"],
    ["网页", "在浏览器里把本月订单导出为 CSV"],
    ["桌面", "打开 Windows 设置窗口并切换深色模式"],
    ["画布", "点击画布右上角的无标签小图标"],
  ],
  网页调研: [
    [
      "站内搜索",
      "https://www.scrapethissite.com/pages/forms/ 在本站分别搜索“Boston”、“Chicago”和“Montreal”，每组从本页第一张数据表按“Wins”从高到低取前 3 行，保留全部列。",
    ],
    [
      "阅读清单",
      "https://numpy.org/doc/stable/reference/ 从这个文档目录为“线性代数”、“离散傅里叶变换”、“统计学”各找一页，逐页核对标题和前 2 个小节标题，保留来源。",
    ],
    [
      "跨页比价",
      "从 https://books.toscrape.com/ 进入“Fiction”，比较前两页，列出价格最低的 5 本书和来源。",
    ],
    [
      "网页表格",
      "https://www.w3.org/WAI/tutorials/tables/one-header/ 从本页的首个数据表提取前 2 行，保留全部列。",
    ],
    [
      "按名称选表",
      "https://www.w3.org/WAI/tutorials/tables/one-header/ 在本页找到包含“City”列的数据表，提取前 3 行，保留全部列。",
    ],
    [
      "切换选项卡",
      "https://design-system.service.gov.uk/components/tabs/default/ 在本页切换到“Past week”选项卡，提取该面板数据表的前 3 行，保留全部列。",
    ],
    [
      "目录找表",
      "https://www.scrapethissite.com/ 找到“Hockey Teams: Forms, Searching and Pagination”页面，合并第一张数据表的前 3 页，筛选“Year”等于“1991”的行，按“Wins”降序取前 5 行，保留所有列。",
    ],
    [
      "按表头找页面",
      "https://www.iban.com/ 在站内找到一张包含“Account Check”列的数据表，按“Length”降序取前 4 行，保留全部列。",
    ],
  ],
  排名对照: [
    [
      "按问题排名",
      "https://datadriftcharts.com/tallest-mountains/ 在本页找出高度最高的 4 座山峰。",
    ],
    [
      "两站自主选指标",
      "https://visittokyoguide.com/best-time-to-visit/ https://visitlisbonguide.com/best-time-to-visit/ 分别在两个页面，想尽量少碰到雨天，帮我选 3 个月份，指标你来定。按名称对照排名，保留原值和来源。",
    ],
    [
      "自主选指标",
      "https://www.geonames.org/countries/ 我想让宣传覆盖更多居民，帮我选 4 个国家，指标你来定。",
    ],
    ["带条件推荐", researchExamples.带条件推荐],
    ["站内筛选", researchExamples.站内筛选],
    ["跨页推荐", researchExamples.跨页推荐],
    [
      "从目录选指标",
      "https://viewourplanet.com/ 在站内，想找需要勘察的陆地范围更小的地方，帮我选 3 个岛屿，指标你来定。",
    ],
    [
      "先筛选再排名",
      "https://www.geonames.org/countries/ 在本页只看大洲为“EU”的记录，找出人口最多的 4 个国家。",
    ],
    [
      "分组排名",
      "https://businesstats.com/tallest-buildings/ 在本页的「The 20 tallest completed buildings in the world」章节，按城市汇总楼层数，取前 5 名。",
    ],
    [
      "两站对照",
      "https://viewourplanet.com/islands https://cv.cm/en/rankings/largest-islands/ 分别在两个页面找出面积最大的 6 个岛屿，按名称对照排名，保留原值和来源。指出名次差最大的同名项，保留所有并列项。",
    ],
    [
      "跨站核名",
      "https://f1pitwall.com/2024/drivers https://www.f1historian.com/seasons/2023/ 分别在两个页面找出积分最高的 8 位车手，按名称对照排名，保留原值和来源。指出名次差最大的同名项，保留所有并列项。用第一站的资料页核对全名。",
    ],
    [
      "按列排名",
      "https://www.scrapethissite.com/pages/forms/ 从本页第一个数据表按 Wins 列从高到低排序，取前 4 行，保留全部列。",
    ],
    [
      "筛选后排名",
      "https://www.scrapethissite.com/pages/forms/ 在本页找到包含“Team Name”列的数据表，筛选“Year”等于“1990”的行，按“Wins”从大到小取前 3 行，保留所有列。",
    ],
    [
      "跨页排名",
      "https://www.scrapethissite.com/pages/forms/ 合并第一张数据表的前 3 页，筛选“Year”等于“1991”的行，按“Wins”降序取前 5 行，保留所有列。",
    ],
    [
      "多条件排名",
      "https://www.scrapethissite.com/ 找到“Hockey Teams: Forms, Searching and Pagination”页面，合并第一张数据表的前 3 页，筛选“Year”等于“1991”且“Wins”不低于 30 且“Losses”至多 36 的行，按“Wins”降序取前 5 行，保留所有列。用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的 hockey_report 文件夹。",
    ],
  ],
  办公交付: [
    [
      "跨应用规划",
      "在已打开的 Windows 窗口中创建下列文件：简报.pdf、华东.csv、汇总.xlsx、简报.docx、华南.csv。\n“区域报表”负责 CSV，“销售统计”负责 XLSX，“简报编辑”负责 DOCX 和 PDF。\n将 简报.docx 导出为 简报.pdf。\n用 汇总.xlsx 生成 简报.docx。\n汇总.xlsx 依赖 华东.csv 和 华南.csv。",
    ],
    [
      "全年汇总",
      "在已打开的 Windows 窗口中创建下列文件：全年.pdf、三季度.xlsx、上半年.xlsx、一季度.csv、全年.xlsx、四季度.csv、二季度.xlsx、三季度.csv、下半年.xlsx、一季度.xlsx、二季度.csv、四季度.xlsx。\n“门店导出”负责 CSV，“数据汇总”负责 XLSX，“年度简报”负责 PDF。\n用 全年.xlsx 生成 全年.pdf。\n上半年.xlsx 依赖 一季度.xlsx 和 二季度.xlsx。\n由 三季度.csv 制作 三季度.xlsx。\n全年.xlsx 依赖 上半年.xlsx 和 下半年.xlsx。\n由 一季度.csv 制作 一季度.xlsx。\n由 四季度.csv 制作 四季度.xlsx。\n下半年.xlsx 依赖 三季度.xlsx 和 四季度.xlsx。\n由 二季度.csv 制作 二季度.xlsx。",
    ],
    [
      "WPS 简报",
      "https://books.toscrape.com/ 分别找出“Travel”和“Mystery”两个栏目当前页价格最低的 2 本书，记录各自的书名和价格。用 WPS 生成表格、调研简报和 PDF，放进新建的 reading 文件夹。",
    ],
    [
      "WPS 演示",
      "https://books.toscrape.com/ 分别比较 Fiction、Nonfiction、Sequential Art、Young Adult、Fantasy 和 Default 六个栏目的前三页，每个栏目选出价格最低的 5 本书，保留书名、价格和来源。用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的 reading_slides 文件夹。",
    ],
    [
      "VS Code 校对",
      "https://books.toscrape.com/ 分别比较 Fiction、Nonfiction、Sequential Art、Young Adult、Fantasy 和 Default 六个栏目的前三页，每个栏目选出价格最低的 5 本书，保留书名、价格和来源。用 WPS 生成表格、简报、PDF 和 PPTX 演示文稿，放进新建的 reading_review 文件夹。生成 Markdown 核对清单，并用 VS Code 预览核对。",
    ],
  ],
} as const;

function hasAdvancedFilter(goal: string) {
  return (
    /(?:只保留|仅保留|筛选出?|只取|\bwhere\b)\s*["“「《]/i.test(goal) &&
    /(?:且|同时|\band\b)\s*["“「《]|["”」》]\s*(?:[<>≥≤≠]|!=|不等于|(?:is\s+not|does\s+not\s+equal)\b|大于|小于|不?[高低]于|超过|至少|至多|(?:is\s+)?(?:at (?:least|most)|above|below|(?:greater|more|less) than)\b)/i.test(
      goal,
    )
  );
}

function MetricPreview({
  ranking,
}: {
  ranking: NonNullable<ComputerRoutePreviewResponse["metric_request"]>;
}) {
  return (
    <div className="mt-2 space-y-1.5 rounded-lg border border-border/60 bg-muted/30 px-3 py-2">
      <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 font-medium text-foreground">
        <span>{ranking.entity}</span>
        <span aria-hidden="true" className="text-muted-foreground">
          ·
        </span>
        <span>
          {ranking.measure}
          {ranking.reduction === "sum"
            ? "合计"
            : ranking.reduction === "mean"
              ? "平均值"
              : ""}
          {ranking.order === "highest" ? "从高到低" : "从低到高"}
        </span>
        <span className="ml-auto rounded-md bg-background px-1.5 py-0.5 tabular-nums">
          {ranking.scope === "pair" || ranking.scope === "search"
            ? "各取前"
            : "前"}{" "}
          {ranking.count} 名
        </span>
      </p>
      {ranking.scope === "search" ? (
        <>
          <ul aria-label="公开搜索词" className="flex flex-wrap gap-1.5">
            {ranking.terms?.map((term) => (
              <li
                key={term}
                className="max-w-full rounded-md border border-border/50 bg-background px-2 py-0.5 font-medium text-foreground"
              >
                <bdi className="break-words">{term}</bdi>
              </li>
            ))}
          </ul>
          <p>
            执行时仅向当前网站查询以上公开词。每个词
            {(ranking.pages ?? 1) > 1
              ? `合并前 ${ranking.pages} 页`
              : "只查第一页"}
            ，{ranking.criteria ? `先筛选（${ranking.criteria}），` : ""}
            分别排名。
          </p>
          <p>搜索框不明确、页面要求登录或结果行与搜索词不符时会暂停。</p>
        </>
      ) : ranking.scope === "catalog" ? (
        <p className="text-xs text-muted-foreground">
          在「{ranking.entity}」栏目
          {(ranking.pages ?? 1) > 1
            ? "合并前 " + ranking.pages + " 页"
            : "查看当前页"}
          ，按标价选择商品。只读公开页面，不会加购或下单。
        </p>
      ) : ranking.scope === "pair" ? (
        <>
          <ol className="grid gap-x-3 gap-y-1 sm:grid-cols-2">
            {ranking.hosts?.map((host, index) => (
              <li key={host} className="flex min-w-0 items-baseline gap-2">
                <span className="shrink-0">榜单 {index === 0 ? "A" : "B"}</span>
                <bdi
                  dir="ltr"
                  className="break-all font-medium text-foreground"
                >
                  {host}
                </bdi>
              </li>
            ))}
          </ol>
          {ranking.profiles ? (
            <div className="space-y-1 border-l-2 border-primary/60 pl-2">
              <p className="font-medium text-foreground">
                2 张榜单 · 最多 {ranking.count} 个资料页
              </p>
              <p>
                只跟随榜单 A 入选行中可见的同站资料链接，逐项核对全名。榜单 B
                只读当前页。
              </p>
              <p>
                仅在全名完全相同时对照名次。保留原文和链接，姓名或链接有歧义时暂停。
              </p>
            </div>
          ) : (
            <p>
              只读这两个页面，分别排名。仅按完全相同的名称对照入选项，保留各自的原值和来源。入选名称在任一页重名时会暂停。
            </p>
          )}
          {ranking.rank_gap && (
            <p>
              比较两榜名次差的绝对值，列出所有并列最大项。仅在一榜入选的名称不参与计算。
            </p>
          )}
        </>
      ) : (
        <p>
          {ranking.section ? (
            <>
              只查本页的「
              <bdi className="break-words font-medium text-foreground">
                {ranking.section}
              </bdi>
              」章节。
            </>
          ) : ranking.scope === "site" ? (
            "可跟随最多 4 个站内链接找表。"
          ) : ranking.detail_fields?.length ? (
            "先从当前页的表格中排名。"
          ) : (
            "只查当前页面，不跟随链接。"
          )}
          {ranking.criteria && (
            <span className="my-1 block break-words font-medium text-foreground">
              先筛选 · <bdi>{ranking.criteria}</bdi>
            </span>
          )}
          {ranking.reduction ? (
            <>
              按{ranking.entity}分组，先
              {ranking.reduction === "sum" ? "求和" : "求平均值"}
              再排名。保留每组的行号、原值和样本数。若同时有明细表和汇总表，将逐组核对。数据不一致时会暂停。
            </>
          ) : (
            "执行时会对照网页原列名。多张表都匹配、对象重名或单位混用时会暂停。"
          )}
        </p>
      )}
      {ranking.detail_fields?.length ? (
        <div className="space-y-1 border-l-2 border-primary/60 pl-2">
          <p>
            {ranking.scope === "catalog"
              ? "仅从入选商品打开"
              : "仅从入选行打开"}{" "}
            {ranking.count}{" "}
            个同站详情页。页面标题须与入选名称一致，每个字段都要有唯一可见的值。
          </p>
          <ul aria-label="详情页核对字段" className="flex flex-wrap gap-1">
            {ranking.detail_fields.map((field) => (
              <li
                key={field}
                className="min-w-0 max-w-full rounded-md bg-background px-2 py-0.5 font-medium text-foreground"
              >
                <bdi className="break-words">{field}</bdi>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function researchHint(goal: string) {
  if (/详情页|\bdetail pages?\b/i.test(goal)) {
    return "排名最多取 6 项。请用引号写出详情页上的字段名，最多 3 项。恢复任务时会重新核对排名、链接和原值。";
  }
  if (
    /(?:本站|该站|站内|该网站)(?:分别|依次)?(?:搜索|检索|查询)|search (?:the|this) (?:web)?site(?: separately)? for\s*["“「]/i.test(
      goal,
    )
  ) {
    return "请用引号标出 1 到 3 个公开搜索词，再说明每组的排名要求。不要输入私人信息。";
  }
  if (
    /(?:在|从)(?:站内|本站|该网站|这个网站|该站)上?\s*(?:查找|找到|找出|寻找|找)|(?:on|within)\s+this\s+(?:web)?site\s*,?\s*(?:find|locate)|search this (?:web)?site for/i.test(
      goal,
    ) &&
    /[“"「《][^"”」》]+["”」》]/.test(goal) &&
    /数据表|表格|表中|\btable\b/i.test(goal)
  ) {
    return "从网站入口查找，最多跟随 4 个站内链接。找到列名或表题匹配的表格后会重新核对。同页有多张匹配表时会暂停。";
  }
  if (
    /(?:找到|进入|打开|find|open|go to)\s*(?:the\s+|名为)?["“「《][^"”」》]+["”」》]\s*(?:的?页面|page\b)/i.test(
      goal,
    ) &&
    /(?:首|第一)[个张](?:数据)?表|first (?:data )?table/i.test(goal)
  ) {
    return "从入口选择站内链接，最多跟随 4 次。到达指定页面后才读取第一张数据表。恢复任务时会重新核对目录链接、分页和表格内容。";
  }
  if (
    /(?:首|第一)[个张](?:数据)?表|first (?:data )?table/i.test(goal) &&
    /前\s*[两二三23]\s*页|first\s+[23]\s+pages/i.test(goal) &&
    /从高到低|从低到高|从大到小|从小到大|升序|降序|最[高低大小]|\b(?:highest|lowest|largest|smallest|ascending|descending)\b/i.test(
      goal,
    )
  ) {
    return "合并前两页或前三页的同一张表，最多核对 300 行，再按条件筛选和排名。分页链接不明确、表头不一致或跨页记录重复时会暂停。";
  }
  if (
    /(?:本页|此页|这个页面|this page)/i.test(goal) &&
    !hasAdvancedFilter(goal) &&
    /(?:只保留|仅保留|筛选出?|只取|\bwhere\b)\s*["“「《][^"”」》]+["”」》]\s*(?:等于|为|=|equals|is)\s*["“「《]/i.test(
      goal,
    )
  ) {
    return "先在本页核对指定列，最多检查 300 行。只对完全匹配的行取数或排名，区分大小写并保留前导零。";
  }
  if (
    /(?:本页|此页|这个页面|this page)/i.test(goal) &&
    /["”」》]\s*(选项卡|页签|tab\b)/i.test(goal)
  ) {
    return "确认选项卡名称和选中状态，只读取对应面板的表格。如需联网加载新数据，或面板有多张表，任务会暂停。";
  }
  if (
    /(?:本页|此页|这个页面|this page)/i.test(goal) &&
    /(?:包含|含有?|带有?|设有)\s*(?:名为\s*)?["“「《]|(?:表题|标题|表名|题注)(?:为|是|叫)|\b(?:captioned|titled|with (?:an? |the )?(?:column|caption|"))/i.test(
      goal,
    )
  ) {
    return "先按列名或表题定位，再核对原表。多张表同名、列名重复或页面改变时会暂停。";
  }
  if (!/(?:首|第一)[个张](?:数据)?表|first (?:data )?table/i.test(goal)) {
    return "默认只读首个列表页，可指定每个栏目的前两页或前三页。";
  }
  if (
    /从高到低|从低到高|从大到小|从小到大|升序|降序|最[高低大小]|\b(?:highest|lowest|largest|smallest|ascending|descending)\b/i.test(
      goal,
    )
  ) {
    return "按指定列比较本页最多 300 行可见数据，保留原表的列顺序。遇到同名列、混合单位或超出范围会暂停。";
  }
  return "按原表列顺序读取，可沿用跨行的首列标签。遇到缺列或无法确定归属的合并单元格会暂停。";
}

function ModelChoicePreview({ goal }: { goal: string }) {
  const [choice, setChoice] = useState<
    ComputerModelPreviewResponse | "loading" | "failed" | null
  >(null);
  const busy = choice === "loading";

  async function choose() {
    if (busy || !goal || goal.length > 1500) return;
    setChoice("loading");
    try {
      setChoice(await previewComputerModelChoice(goal));
    } catch {
      setChoice("failed");
    }
  }

  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-lg bg-muted/50 p-2.5 text-xs leading-relaxed text-muted-foreground">
      <div className="flex items-center gap-3">
        <p className="min-w-0 flex-1">
          {goal.length > 1500
            ? "试选任务限 1500 字，请缩短后再试。"
            : "试选会把上方任务和工具说明发给已配置的模型，调用 1 至 2 次。请勿输入敏感信息。"}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy || !goal || goal.length > 1500}
          onClick={() => void choose()}
        >
          {busy ? "试选中…" : "模型试选"}
        </Button>
      </div>
      <div aria-live="polite" aria-busy={busy}>
        {choice === "failed" ? (
          <p role="alert" className="text-destructive">
            暂时无法试选，请检查插件、模型和隐私设置后重试。
          </p>
        ) : choice && choice !== "loading" ? (
          <p className="break-words">
            {choice.model_calls === 2 && choice.initial_tool && (
              <>
                首选 <code className="break-all">{choice.initial_tool}</code> ·
                已复核 ·{" "}
              </>
            )}
            {choice.tool ? (
              <>
                模型选择{" "}
                <code className="break-all text-foreground">{choice.tool}</code>
              </>
            ) : (
              "模型未选出可用工具"
            )}
            {" · "}
            {choice.candidates} 个候选 ·{" "}
            {(choice.duration_ms / 1000).toFixed(1)} 秒 · 未执行
          </p>
        ) : null}
      </div>
    </div>
  );
}

function DesktopPlanPreview({ goal, count }: { goal: string; count: number }) {
  const [plan, setPlan] = useState<
    DesktopPlanPreviewResponse | "pending" | "error" | null
  >(null);
  const busy = plan === "pending";
  const tooLong = Array.from(goal).length > 2400;

  async function preview() {
    if (busy || tooLong) return;
    setPlan("pending");
    try {
      setPlan(await previewDesktopFilePlan(goal));
    } catch {
      setPlan("error");
    }
  }

  return (
    <section className="min-w-0 rounded-lg bg-muted/50 p-2.5 text-xs leading-relaxed text-muted-foreground">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-40 flex-1">
          {tooLong
            ? "试排限 2400 字，请缩短后再试。"
            : `试排会将任务文字和文件名发给当前模型，最多调用 ${Math.max(6, count) + 4} 次。不会读取桌面或创建文件。`}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy || tooLong}
          onClick={() => void preview()}
        >
          {busy ? "试排中…" : "试排文件顺序"}
        </Button>
      </div>
      <div aria-live="polite" aria-busy={busy}>
        {plan === "error" ? (
          <p role="alert" className="mt-2 text-destructive">
            未获得可用顺序。请检查文件依赖、桌面插件和模型设置。
          </p>
        ) : plan && plan !== "pending" ? (
          <>
            <FileOrder plan={plan} />
            <p>
              {plan.reordered && "已按明确依赖调整顺序 · "}
              {plan.model_calls} 次模型调用 ·{" "}
              {(plan.duration_ms / 1000).toFixed(1)} 秒 · 未执行
            </p>
          </>
        ) : null}
      </div>
    </section>
  );
}

function OpenTaskInChat({ goal }: { goal: string }) {
  const navigate = useNavigate();
  const [failed, setFailed] = useState(false);
  const opening = useRef(false);
  const open = () => {
    if (opening.current) return;
    const route = prepareComputerComposer(goal);
    if (!route) {
      setFailed(true);
      return;
    }
    opening.current = true;
    window.dispatchEvent(new Event("echo:close-settings"));
    void navigate(route);
  };
  return (
    <div className="my-2 flex flex-wrap items-center gap-2">
      <Button size="sm" type="button" onClick={open}>
        <MessageSquarePlusIcon aria-hidden className="size-3.5" />
        带到新对话
      </Button>
      <span className="min-w-36 flex-1">
        {failed ? (
          <span role="alert" className="text-destructive">
            无法保存草稿。请复制任务后在新对话粘贴。
          </span>
        ) : (
          "只填入 Eve 草稿，核对后手动发送。"
        )}
      </span>
    </div>
  );
}

function ResearchScope({
  criteria,
  section,
}: {
  criteria?: string;
  section?: string;
}) {
  return (
    <>
      {criteria && (
        <p className="break-words">
          筛选条件 · <bdi>{criteria}</bdi>
        </p>
      )}
      {section && (
        <p className="break-words">
          限定章节 · <bdi>{section}</bdi>
        </p>
      )}
    </>
  );
}

function RoutePreview({ currentGoal }: { currentGoal?: string }) {
  const routed = useInRouterContext();
  const [planner, setPlanner] = useState<"files" | "research" | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [decision, setDecision] = useState<ComputerRoutePreviewResponse | null>(
    null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const request = useRef(0);
  const goal = draft ?? (currentGoal?.trim() || PRESETS.基础操作[1][1]);

  async function preview(text: string) {
    const value = text.trim();
    if (!value) return;
    const id = ++request.current;
    setDraft(value);
    setLoading(true);
    setError(false);
    setDecision(null);
    try {
      const result = await previewComputerUseRoute(value);
      if (request.current === id) setDecision(result);
    } catch {
      if (request.current === id) setError(true);
    } finally {
      if (request.current === id) setLoading(false);
    }
  }

  if (planner === "research") {
    return (
      <ResearchGoalDraft
        initial={draft ?? currentGoal}
        close={(template) => {
          setPlanner(null);
          if (template) void preview(template);
        }}
      />
    );
  }

  if (planner === "files") {
    return (
      <DesktopGoalDraft
        initial={draft ?? currentGoal}
        close={(template) => {
          if (template) {
            ++request.current;
            setDraft(template);
            setDecision(null);
            setError(false);
            setLoading(false);
          }
          setPlanner(null);
        }}
      />
    );
  }

  return (
    <form
      className="flex min-w-0 flex-col gap-2 border-t border-border-subtle pt-3"
      onSubmit={(event) => {
        event.preventDefault();
        void preview(goal);
      }}
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <RouteIcon className="size-3.5 text-muted-foreground" aria-hidden />
        <span className="mr-auto text-xs font-medium">执行方式预览</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setPlanner("files")}
        >
          从目标拟计划
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setPlanner("research")}
        >
          <GlobeIcon aria-hidden className="size-3.5" />
          拟调研计划
        </Button>
      </div>
      <div className="divide-y divide-border/50 rounded-lg border border-border/60 px-2">
        {Object.entries(PRESETS).map(([group, examples]) => (
          <div
            role="group"
            aria-label={group}
            key={group}
            className="flex items-baseline gap-x-2 py-1"
          >
            <span className="shrink-0 pl-1 text-xs font-medium text-muted-foreground">
              {group}
            </span>
            <div className="flex flex-wrap gap-0.5">
              {examples.map(([name, text]) => (
                <button
                  key={name}
                  type="button"
                  className="min-h-7 rounded-md px-2 text-xs text-foreground/85 hover:bg-muted focus-visible:outline-ring aria-pressed:bg-primary/10 aria-pressed:font-medium aria-pressed:text-primary"
                  aria-pressed={goal === text}
                  onClick={() => void preview(text)}
                >
                  {name}
                </button>
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="flex min-w-0 items-start gap-2">
        <Textarea
          aria-label="待分析的任务"
          value={goal}
          rows={2}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              if (!loading) void preview(goal);
            }
          }}
          onChange={(event) => {
            ++request.current;
            setLoading(false);
            setError(false);
            setDecision(null);
            setDraft(event.target.value);
          }}
          placeholder="输入任务，预览工具选择"
          className="max-h-48 min-h-16 min-w-0 flex-1 resize-y text-xs leading-relaxed md:text-xs"
        />
        <div className="flex shrink-0 flex-col items-center gap-1">
          <Button
            type="submit"
            size="sm"
            variant="secondary"
            disabled={loading || !goal.trim()}
          >
            {loading ? "分析中…" : "预览"}
          </Button>
          <CopyButton
            key={goal}
            clipboardData={goal.trim()}
            aria-label="复制任务"
            disabled={!goal.trim()}
          />
        </div>
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          暂时无法分析，请重试。
        </p>
      )}
      <div
        aria-live="polite"
        className="text-xs leading-relaxed text-muted-foreground"
      >
        {decision ? (
          <>
            <span className="mr-2 font-medium text-foreground">
              {decision.label}
            </span>
            {decision.rationale}
            {decision.desktop_outputs != null && (
              <div className="mt-1 space-y-1">
                {decision.desktop_inspection_windows?.length ? (
                  <p className="break-words font-medium [overflow-wrap:anywhere]">
                    发送后仅检查以下{" "}
                    {decision.desktop_inspection_windows.length}{" "}
                    个窗口的导出按钮。请先核对标题。
                    <span className="mt-1 block font-normal">
                      {decision.desktop_inspection_windows.join("、")}
                    </span>
                  </p>
                ) : (
                  <p>
                    试排仅供核对。请先填入实际窗口标题、要执行的操作和新文件名。发送后会重新规划。
                  </p>
                )}
                {decision.desktop_pause_after?.length ||
                decision.desktop_import_after ? (
                  <p className="font-medium">
                    {decision.desktop_pause_after?.length
                      ? `核验完第 ${decision.desktop_pause_after.join("、")} 份文件后暂停，等你确认继续。`
                      : null}
                    {decision.desktop_import_after ? (
                      <span className="block">
                        最终汇总导入 {decision.desktop_import_after}{" "}
                        份来源表后暂停。汇总文件尚未保存，请保留原窗口。
                      </span>
                    ) : null}
                    {decision.desktop_encrypted_review && (
                      <span className="mt-1 block font-normal">
                        进度将加密暂存在工作区。保留原窗口，重启 Echo 后仍可在
                        30 分钟内继续。
                      </span>
                    )}
                  </p>
                ) : null}
                {decision.desktop_row_checks?.length ? (
                  <section
                    aria-label="逐行核对范围"
                    className="my-2 min-w-0 rounded-md border border-current/15 px-2.5 py-2"
                  >
                    <p className="font-medium">逐行核对</p>
                    {decision.desktop_table_dialogs && (
                      <p>通过系统对话框导入本次已核验的来源表，再另存为。</p>
                    )}
                    <ul className="mt-1 space-y-1.5">
                      {decision.desktop_row_checks.map(
                        ({ target, sources, columns }) => (
                          <li
                            key={target}
                            className="break-words [overflow-wrap:anywhere]"
                          >
                            <span>
                              {sources.join("、")} → {target}
                            </span>
                            <span className="block">
                              核对列　{columns.join("、")}
                            </span>
                          </li>
                        ),
                      )}
                    </ul>
                    <p className="mt-1">
                      可调整行序。指定列的对应关系和重复次数须保持一致。
                    </p>
                  </section>
                ) : null}
                <p>
                  中断后可在原会话发送「继续」。如果已切换窗口，发送「继续并切回原窗口」。恢复前会核对窗口身份和已完成的文件。
                </p>
              </div>
            )}
            {decision.preferred_tools[0] === "browser_office_report" && (
              <p className="mt-1">
                仅预览流程。执行时需要 Windows 办公应用和新的输出文件夹。
                中断后可在原会话发送「继续」，系统会复查来源和已核验的临时文件。
              </p>
            )}
            {decision.shortlist ? (
              <div className="mt-2 space-y-1.5 rounded-lg border border-border/60 bg-muted/30 px-3 py-2">
                <p className="font-medium text-foreground">
                  {decision.shortlist.area === "pair"
                    ? "两站分别挑选"
                    : "按用途挑选"}{" "}
                  · {decision.shortlist.entity} ·{" "}
                  {decision.shortlist.area === "pair" && "各"}
                  {decision.shortlist.count} 项
                </p>
                <bdi className="break-words text-foreground">
                  {decision.shortlist.purpose}
                </bdi>
                <ResearchScope {...decision.shortlist} />
                {decision.shortlist.area === "pair" ? (
                  <>
                    {decision.shortlist.hosts?.map((host, i) => (
                      <p className="break-all" key={host}>
                        {i === 0 ? "A" : "B"} · <bdi>{host}</bdi>
                        {decision.shortlist?.sections?.[i] && (
                          <>
                            {" "}
                            · <bdi>{decision.shortlist.sections[i]}</bdi>
                          </>
                        )}
                      </p>
                    ))}
                    <p>
                      {decision.shortlist.explore_sites &&
                        "从两个入口分别找表，每站最多跟随 4 个站内链接。"}
                      {decision.shortlist.peer_lookup
                        ? "两站独立排序。补查入选项在另一张完整表中的名次和原值。口径不一致时暂停。"
                        : "两站独立选取指标，分别排序。只对照完全同名的入选项，口径不一致时暂停。"}
                      {decision.shortlist.rank_gap &&
                        "列出名次差最大的所有并列项。"}
                    </p>
                  </>
                ) : decision.shortlist.pages && decision.shortlist.pages > 1 ? (
                  <p>
                    {pageRangeGuidance(
                      decision.shortlist.pages,
                      decision.shortlist.area === "site",
                    )}
                  </p>
                ) : decision.shortlist.area === "model_tables" ? (
                  <p>
                    合并本页全部型号对照表，按一个指标比较。表格不连续、参数顺序不同或型号重复时暂停。
                  </p>
                ) : decision.shortlist.area === "cards" ? (
                  <p>
                    仅比较本页已显示的卡片，核对标签和数值，不翻页或加载更多。
                  </p>
                ) : (
                  <p>
                    发送后，模型会先选一个指标，
                    {decision.shortlist.area === "site"
                      ? "可跟随最多 4 个站内链接找表，"
                      : "只看当前页，"}
                    再独立核对字段和排序方向。证据不足时暂停。
                    {decision.shortlist.area === "page" &&
                      !decision.shortlist.section &&
                      "页面没有表格或页签时，会尝试识别成组卡片。"}
                  </p>
                )}
              </div>
            ) : decision.recommendation_question ? (
              <div className="mt-2 space-y-1.5 rounded-lg border border-border/60 bg-muted/30 px-3 py-2">
                <p className="font-medium text-foreground">
                  {decision.recommendation_question.area === "site"
                    ? "站内找表"
                    : decision.recommendation_question.area === "cards"
                      ? "本页卡片"
                      : decision.recommendation_question.area === "model_tables"
                        ? "多表选型"
                        : (decision.recommendation_question.pages ?? 1) > 1
                          ? "跨页推荐"
                          : "当前页面"}{" "}
                  · 推荐 {decision.recommendation_question.count} 项
                </p>
                <bdi className="break-words text-foreground">
                  {decision.recommendation_question.text}
                </bdi>
                <ResearchScope {...decision.recommendation_question} />
                {decision.recommendation_question.pages &&
                decision.recommendation_question.pages > 1 ? (
                  <p>
                    发送后，模型会根据原问题选取指标。
                    {pageRangeGuidance(
                      decision.recommendation_question.pages,
                      decision.recommendation_question.area === "site",
                    )}
                  </p>
                ) : decision.recommendation_question.area === "model_tables" ? (
                  <p>
                    只合并本页连续且参数一致的型号表。型号重复或无法核对时暂停。
                  </p>
                ) : decision.recommendation_question.area === "cards" ? (
                  <p>
                    仅比较本页已显示的卡片，核对标签和数值，不翻页或加载更多。
                  </p>
                ) : (
                  <p>
                    发送后，模型会根据原问题选取指标，再核对字段和排序方向。
                    {decision.recommendation_question.area === "site" &&
                      decision.recommendation_question.criteria &&
                      siteFilterGuidance}
                    {decision.recommendation_question.area === "page" &&
                      !decision.recommendation_question.section &&
                      "页面没有表格或页签时，会尝试识别成组卡片。"}
                  </p>
                )}
              </div>
            ) : decision.reading_list?.discover ? (
              <div className="mt-2 space-y-1.5 rounded-lg border border-border/60 bg-muted/30 px-3 py-2">
                <p className="font-medium text-foreground">
                  自选参数 · {decision.reading_list.discover} 项默认值
                </p>
                <bdi className="break-words text-foreground">
                  {decision.reading_list.topics[0]}
                </bdi>
                <p>
                  发送后，由模型从站内可见文档中选出相关参数，逐项核对默认值、原句和来源。最多查阅
                  8 页。
                </p>
              </div>
            ) : decision.reading_list?.steps != null ? (
              <div className="mt-2 space-y-1.5 rounded-lg border border-border/60 bg-muted/30 px-3 py-2">
                <p className="font-medium text-foreground">
                  学习路线 · {decision.reading_list.steps || "3–5"} 步
                </p>
                <bdi className="break-words text-foreground">
                  {decision.reading_list.topics[0]}
                </bdi>
                <p>
                  {decision.reading_list.sections === 1
                    ? "每步推荐一个重点小节。核对小节原名、页面标题和来源，无法确认时暂停。"
                    : "由模型根据站内目录选页和排序。逐页核对标题和来源后再推荐，无法确认时暂停。"}
                </p>
              </div>
            ) : decision.reading_list ? (
              <div className="mt-2 space-y-1.5 rounded-lg border border-border/60 bg-muted/30 px-3 py-2">
                <p className="font-medium text-foreground">
                  {decision.reading_list.topics.length} 个主题 ·{" "}
                  {decision.reading_list.numbers
                    ? "数值、原句与来源"
                    : decision.reading_list.sections === 0
                      ? "标题与来源"
                      : `每篇前 ${decision.reading_list.sections} 个小节标题`}
                </p>
                <ol
                  aria-label={
                    decision.reading_list.numbers ? "待核对数值" : "阅读主题"
                  }
                  className="grid gap-1 sm:grid-cols-2"
                >
                  {decision.reading_list.topics.map((name, i) => (
                    <li
                      key={name}
                      className="flex min-w-0 items-baseline gap-2"
                    >
                      <span aria-hidden="true" className="text-xs tabular-nums">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                      <bdi className="break-words text-foreground">{name}</bdi>
                    </li>
                  ))}
                </ol>
                {decision.reading_list.numbers ? (
                  <p>
                    先检查当前页，再按需要查阅同站页面，最多 8
                    页。找不到直接依据或发现数值冲突时会暂停。
                  </p>
                ) : (
                  <p>
                    每个主题从目录选一个站内链接。必要时进入主题索引，
                    {decision.reading_list.sections === 0
                      ? "逐页核对主标题"
                      : "核对主标题和小节"}
                    ，保留原文链接。无法确认匹配时会暂停。
                  </p>
                )}
              </div>
            ) : decision.metric_request ? (
              <MetricPreview ranking={decision.metric_request} />
            ) : (
              decision.preferred_tools[0] === "browser_research" && (
                <p className="mt-1">{researchHint(goal)}</p>
              )
            )}
            {["browser_research", "browser_office_report"].includes(
              decision.preferred_tools[0] ?? "",
            ) &&
              hasAdvancedFilter(goal) && (
                <p className="mt-1">
                  先筛选，再取数或排名。最多 3
                  个条件，必须同时满足。等于和不等于都按原文匹配，可用“不等于”排除指定的汇总行。数值范围要和列内单位一致。条件冲突、单位混用或行数不足时会暂停。
                </p>
              )}
            {(decision.desktop_outputs != null ||
              decision.preferred_tools[0] === "browser_research" ||
              decision.preferred_tools[0] === "browser_office_report") && (
              <>
                {routed && <OpenTaskInChat key={goal} goal={goal} />}
                <p className="mt-1">
                  {routed ? "在对话里" : "复制任务，在工作区新建 Eve 对话，"}
                  选择 Echo 引擎。已绑定项目时使用「通用」。
                  {decision.desktop_outputs == null &&
                    "请确认当前会话允许访问目标网站。"}
                </p>
              </>
            )}
            <p className="mt-1 break-words font-mono text-micro">
              {decision.preferred_tools.join(" · ")}
            </p>
          </>
        ) : (
          "仅分析指令，不会执行操作。"
        )}
      </div>
      {decision?.desktop_outputs ? (
        <DesktopPlanPreview
          key={goal}
          goal={goal.trim()}
          count={decision.desktop_outputs}
        />
      ) : (
        <ModelChoicePreview key={goal} goal={goal.trim()} />
      )}
    </form>
  );
}

const CHECKS = [
  { mode: "component", name: "重新自检", Icon: RefreshCwIcon },
  { mode: "desktop", name: "检查桌面", Icon: MonitorIcon },
  { mode: "browser", name: "浏览器实测", Icon: GlobeIcon },
] as const;

function Report({ report }: { report: ComputerUseBenchmarkReport }) {
  if (report.scope !== "scripted_local") {
    return (
      <p className="text-xs text-muted-foreground">
        当前服务返回旧版报告，请更新运行时后重新自检。
      </p>
    );
  }
  const components = report.scenarios.filter(
    (check) => check.scope === "component",
  );
  const host = report.scenarios.find((check) => check.scope === "host");
  const browser = report.scenarios.find((check) => check.scope === "browser");
  const { metrics } = report;

  return (
    <>
      <div
        className="flex flex-wrap items-baseline gap-x-4 gap-y-1.5 text-xs text-muted-foreground"
        role="status"
      >
        <span>
          组件自检{" "}
          <strong className="ml-1 text-base tabular-nums text-foreground">
            {components.filter((item) => item.passed).length}/
            {components.length}
          </strong>
        </span>
        {metrics.negative_trials > 0 && (
          <span>
            反例误报{" "}
            <strong
              className={cn(
                "ml-1 tabular-nums",
                metrics.false_successes
                  ? "text-destructive"
                  : "text-foreground",
              )}
            >
              {metrics.false_successes}/{metrics.negative_trials}
            </strong>
          </span>
        )}
        {report.skipped > 0 && <span>未覆盖 {report.skipped} 项</span>}
        {report.failed > 0 && (
          <span className="text-destructive">未通过 {report.failed} 项</span>
        )}
        <span className="ml-auto tabular-nums text-micro">
          {new Date(report.ran_at * 1000).toLocaleTimeString("zh-CN")} ·{" "}
          {(report.duration_ms / 1000).toFixed(1)} 秒
        </span>
      </div>
      <details
        className="rounded-lg border border-border-subtle px-3 py-2 text-xs"
        open={report.failed > 0 || report.skipped > 0}
      >
        <summary className="cursor-pointer font-medium">查看自检明细</summary>
        <ul className="mt-2 grid gap-x-4 gap-y-2 md:grid-cols-2">
          {report.scenarios.map((item) => {
            const skipped = item.status === "skipped";
            const Icon = skipped
              ? CircleDashedIcon
              : item.passed
                ? CheckCircle2Icon
                : XCircleIcon;
            return (
              <li className="flex min-w-0 items-start gap-2 py-1" key={item.id}>
                <Icon
                  aria-hidden
                  className={cn(
                    "mt-0.5 size-3.5 shrink-0",
                    skipped
                      ? "text-muted-foreground"
                      : item.passed
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-destructive",
                  )}
                />
                <div>
                  <span className="sr-only">
                    {skipped ? "未覆盖" : item.passed ? "通过" : "未通过"}
                  </span>
                  {item.title}
                  <p className="mt-0.5 text-micro leading-relaxed text-muted-foreground">
                    {item.detail}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      </details>
      {host && (
        <p className="text-xs text-muted-foreground">
          桌面检查 · {host.detail}
        </p>
      )}
      {report.browser ? (
        <BrowserTrialSummary report={report.browser} />
      ) : browser ? (
        <p className="text-xs text-muted-foreground">
          浏览器实测 · {browser.detail}
        </p>
      ) : null}
    </>
  );
}

export function ComputerUseV2Panel({
  currentGoal,
  defaultExpanded = true,
}: {
  currentGoal?: string;
  defaultExpanded?: boolean;
}) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const [report, setReport] = useState<ComputerUseBenchmarkReport | null>(null);
  const [pending, setPending] = useState<
    ComputerDiagnosticMode | "load" | null
  >(null);
  const [error, setError] = useState("");
  const request = useRef(0);

  useEffect(() => {
    if (!expanded || report || pending || error) return;
    const id = ++request.current;
    setPending("load");
    void fetchComputerUseV2Benchmark()
      .then((data) => {
        if (id === request.current) setReport(data);
      })
      .catch(() => {
        if (id === request.current) setError("无法读取自检记录，请重新自检。");
      })
      .finally(() => {
        if (id === request.current) setPending(null);
      });
  }, [expanded, report, pending, error]);

  async function run(mode: ComputerDiagnosticMode) {
    if (pending) return;
    ++request.current;
    setPending(mode);
    setError("");
    try {
      setReport(await runComputerUseV2Benchmark(mode));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "检查未完成，请确认对应插件已启用。",
      );
    } finally {
      setPending(null);
    }
  }

  return (
    <section
      aria-label="电脑操作诊断"
      className="workspace-panel flex min-w-0 flex-col gap-3 p-4"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <ScanLineIcon className="size-4 text-muted-foreground" aria-hidden />
        <h3 className="mr-auto text-ui font-semibold">电脑操作诊断</h3>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-expanded={expanded}
          data-testid="toggle-computer-v2-diag"
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? "收起" : "展开高级诊断"}
          <ChevronDownIcon
            className={cn(
              "size-4 motion-safe:transition-transform",
              expanded && "rotate-180",
            )}
            aria-hidden
          />
        </Button>
      </div>
      {expanded && (
        <>
          <div className="flex flex-wrap gap-2">
            {CHECKS.map(({ mode, name, Icon }) => (
              <Button
                key={mode}
                type="button"
                size="sm"
                variant={mode === "browser" ? "default" : "outline"}
                disabled={!!pending}
                onClick={() => void run(mode)}
              >
                {pending === mode ? (
                  <LoaderCircleIcon
                    className="size-3.5 motion-safe:animate-spin"
                    aria-hidden
                  />
                ) : (
                  <Icon className="size-3.5" aria-hidden />
                )}
                {pending === mode ? "检查中…" : name}
              </Button>
            ))}
          </div>
          <p className="text-micro leading-relaxed text-muted-foreground">
            桌面检查只统计可见窗口与控件。浏览器实测使用临时环境和离线网页，不会接管鼠标或登录账号。
          </p>
          {error && (
            <p role="alert" className="break-words text-xs text-destructive">
              {error}
            </p>
          )}
          {pending && (
            <p role="status" className="text-xs text-muted-foreground">
              {pending === "load"
                ? "读取自检记录…"
                : pending === "browser"
                  ? "正在独立浏览器中测试表单、下载与异常处理…"
                  : "正在检查执行能力…"}
            </p>
          )}
          {report && !pending && <Report report={report} />}
          <RoutePreview currentGoal={currentGoal} />
        </>
      )}
    </section>
  );
}
