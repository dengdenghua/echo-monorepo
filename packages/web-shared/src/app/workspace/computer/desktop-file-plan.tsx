import { useEffect, useId, useRef, useState } from "react";
import { ArrowLeftIcon, ChevronDownIcon, ListTreeIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { CopyButton } from "@/components/workspace/copy-button";
import { DesktopHandoff } from "@/components/workspace/computer/desktop-handoff";
import {
  type DesktopPlanPreviewResponse,
  type DesktopSourceQuestion,
  previewDesktopFileDraft,
} from "@/core/computer/api";
import { cn } from "@/lib/utils";

type FileStep = DesktopPlanPreviewResponse["steps"][number];
const sample =
  "给华东和华南各整理一份 CSV，合并到一份 XLSX 汇总表，依据汇总表撰写 DOCX 简报，再将简报导出成 PDF。";
const purposeSample = `请按用途选择新文件格式和制作顺序，每项一份。
- 例会：用门店的数字逐页投影，给组长讲本月变化。
- 门店：按区域记录数量和单价，用单元格公式计算月度合计。
- 会后：把例会的每一页固定字体和分页，交给文印店。`;
const paragraphSample =
  "根据活动预算做现场汇报，逐页投影并配讲者备注。帮我列出活动预算。用单元格公式自动计算合计。把现场汇报固定版式打印。";
const needsSample = `帮我规划下面这些新文件，每行做一份。你来选格式、文件名和制作顺序。
- 把现场讲解的每一页固定版式，交给文印店。
- 按门店记录面积和单价，用单元格公式计算租金合计。
- 根据租金合计做现场讲解，逐页投影，配上讲者备注。`;

const validName = (file: string) =>
  /^[\p{L}\p{N}_][\p{L}\p{N}_ -]{0,47}(?<! )\.(?:xlsx|csv|tsv|docx|pptx|png|jpe?g|pdf|txt|md|json)$/iu.test(
    file,
  ) && !/^(?:con|prn|aux|nul|(?:com|lpt)[1-9¹²³])\.|\s+and\s+/i.test(file);
const repeated = (steps: FileStep[], i: number) =>
  steps.some(
    (s, n) => n !== i && s.file.toLowerCase() === steps[i]?.file.toLowerCase(),
  );

// Number the user's original lines independently of the creation order.
// An incomplete or malformed mapping must never reach the task text.
function sourceOrder(plan: DesktopPlanPreviewResponse, goal?: string) {
  const { item_order: ids, steps } = plan;
  if (
    !plan.sentence_groups &&
    Array.isArray(ids) &&
    ids.length === steps.length &&
    goal?.split(/\r?\n/).filter((line) => line.trim()).length ===
      steps.length + 1 &&
    new Set(ids).size === steps.length &&
    ids.every((n) => Number.isInteger(n) && n > 0 && n <= steps.length)
  )
    return ids;
  return undefined;
}

// Rebuild each quote from the person's own text. A response may name
// sentence numbers only, and the sets must cover the whole paragraph once.
function paragraphSources(plan: DesktopPlanPreviewResponse, goal?: string) {
  const ids = plan.sentence_groups;
  const text = goal?.trim();
  if (
    !text ||
    /[\r\n]/u.test(text) ||
    plan.item_order ||
    !Array.isArray(ids) ||
    ids.length !== plan.steps.length
  )
    return undefined;
  const parts = text
    .split(/[。；;]|\.(?=\s|$)/u)
    .map((s) => s.trim())
    .filter(Boolean);
  const seen = new Set<number>();
  if (
    parts.length < 2 ||
    parts.length > 24 ||
    ids.length < 2 ||
    ids.length > 12
  )
    return undefined;
  for (const group of ids) {
    if (!Array.isArray(group) || !group.length) return undefined;
    for (const [i, n] of group.entries()) {
      if (
        !Number.isInteger(n) ||
        n < 1 ||
        n > parts.length ||
        seen.has(n) ||
        (i && n !== group[i - 1]! + 1)
      )
        return undefined;
      seen.add(n);
    }
  }
  return seen.size === parts.length ? { ids, parts } : undefined;
}

function sourceNote(ids: number[] | undefined, groups?: number[][]) {
  if (ids) return [`按文件列表的顺序，分别对应原清单第${ids.join("、")}项。`];
  if (!groups) return [];
  const sequence = groups.map((g) => `第${g.join("、")}句`).join("，");
  return [`按文件顺序，分别对应原文${sequence}。`];
}

// Keep the reason for a review local to this editor. A server reply cannot
// claim that the person has already chosen an input.
type EditableDraft = DesktopPlanPreviewResponse & { selectedInputs?: number[] };

function inputReviewsAfterEdit(
  plan: EditableDraft,
  steps: FileStep[],
  order?: number[],
) {
  const inferred: number[] = [];
  const selected: number[] = [];
  steps.forEach(({ requires }, index) => {
    const id = order?.[index] ?? index + 1;
    const before = plan.steps[id - 1]?.requires;
    if (!before) return;
    // A reordered row still refers to the same file. Compare its original
    // inputs before treating a change as a person's choice.
    const changed =
      before.length !== requires.length ||
      requires.some((n) => !before.includes(order?.[n - 1] ?? n));
    if (changed || plan.selectedInputs?.includes(id)) {
      selected.push(index + 1);
    } else if (
      requires.length &&
      Array.isArray(plan.inferred_inputs) &&
      plan.inferred_inputs.includes(id)
    ) {
      inferred.push(index + 1);
    }
  });
  return {
    inferred_inputs: inferred.length ? inferred : undefined,
    selectedInputs: selected.length ? selected : undefined,
  };
}

export function FileOrder({
  plan,
  goal,
  edit,
  reviewStep,
}: {
  plan: EditableDraft;
  goal?: string;
  edit?: (steps: FileStep[], order?: number[]) => void;
  reviewStep?: number;
}) {
  const { steps } = plan;
  const [selected, setSelected] = useState<number | null>(
    reviewStep && steps[reviewStep - 1] ? reviewStep - 1 : null,
  );
  const reviewButton = useRef<HTMLButtonElement>(null);
  // Only the explicit "修改来源" shortcut supplies a step at mount.
  useEffect(() => {
    reviewButton.current?.focus();
  }, []);
  const ids = sourceOrder(plan, goal);
  const paragraph = paragraphSources(plan, goal);
  const items =
    ids && goal
      ? goal
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(1)
          .map((s) => s.replace(/^[-*•]\s+/, ""))
      : [];
  const focus = selected == null ? undefined : steps[selected];
  const inputs = focus?.requires ?? [];
  function editStep(index: number, step: FileStep) {
    edit?.(steps.map((s, i) => (i === index ? step : s)));
  }
  function rearrange(index: number, offset: -1 | 0 | 1) {
    if (!edit) return;
    const order = steps.map((_, i) => i + 1);
    // Keep references attached to the original files even when their numbers change.
    order.splice(index, 1);
    if (offset) order.splice(index + offset, 0, index + 1);
    const next = order.map((id) => {
      const step = steps[id - 1]!;
      return {
        file: step.file,
        requires: step.requires
          .map((input) => order.indexOf(input) + 1)
          .sort((a, b) => a - b),
      };
    });
    if (
      next.length < 2 ||
      next.some((step, i) => step.requires.some((n) => !n || n > i))
    )
      return;
    setSelected(offset ? index + offset : null);
    edit(next, order);
  }
  const outputs = steps.flatMap(({ requires }, i) =>
    selected !== null && requires.includes(selected + 1) ? [i + 1] : [],
  );
  const hint = (ids: number[]) =>
    ids.map((id) => steps[id - 1]?.file).join("、") || "无";

  // Dependencies are one-based and always precede their outputs.
  const upstream = new Set(inputs);
  const downstream = new Set(outputs);
  const depth: number[] = [0];
  let edges = 0;
  for (const [i, step] of steps.entries()) {
    edges += step.requires.length;
    depth.push(1 + Math.max(0, ...step.requires.map((id) => depth[id] ?? 0)));
    if (step.requires.some((id) => downstream.has(id))) downstream.add(i + 1);
  }
  for (let id = steps.length; id > 0; id--) {
    if (upstream.has(id)) {
      steps[id - 1]?.requires.forEach((source) => upstream.add(source));
    }
  }

  return (
    <div className="my-2 min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="font-medium text-foreground">
          计划生成 {steps.length} 份文件
        </span>
        {edges > 0 && (
          <span className="tabular-nums">
            {edges} 条依赖 · 最长 {Math.max(...depth)} 步
          </span>
        )}
      </div>
      <p className="mt-1">
        {edit
          ? ids
            ? "按制作顺序排列。点选文件可查看原清单、改名或调整输入。"
            : "点选文件，可修改名称和直接输入。请核对数量、格式及先后关系。"
          : plan.dependency_mode === "relations"
            ? "模型已逐句推断依赖。点选文件可查看输入和受影响的后续步骤。"
            : edges
              ? "模型给出整体顺序，可能有未标出的依赖。请逐项核对。"
              : "仅获得建议顺序。可逐句写明输入和产物，再试排依赖。"}
      </p>
      <ol aria-label="建议文件顺序" className="mt-1.5 space-y-0.5">
        {steps.map(({ file, requires }, i) => {
          const active = selected === i;
          const input = inputs.includes(i + 1);
          const output = outputs.includes(i + 1);
          const ancestor = upstream.has(i + 1);
          const descendant = downstream.has(i + 1);
          const change = plan.batch_changes?.find(
            ({ first, count }) => i + 1 >= first && i + 1 < first + count,
          );
          const formatChange = plan.format_changes?.find(
            ({ index }) => index === i + 1,
          );
          const source = ids?.[i];
          const sentences = paragraph?.ids[i];
          const regrouped = sentences?.some((n) =>
            plan.adjusted_sentences?.includes(n),
          );
          const revised = plan.revised_inputs?.includes(i + 1);
          const inferred =
            requires.length > 0 &&
            Array.isArray(plan.inferred_inputs) &&
            plan.inferred_inputs.includes(i + 1);
          const review = change?.explicit_export
            ? "分别导出"
            : change?.proposed_count
              ? change.changed_inputs
                ? "份数和来源"
                : "份数调整"
              : change?.changed_inputs
                ? "来源调整"
                : "";
          return (
            <li key={edit ? i : file}>
              <button
                type="button"
                ref={reviewStep === i + 1 ? reviewButton : undefined}
                aria-pressed={active}
                onClick={() => setSelected(active ? null : i)}
                className={cn(
                  "flex min-h-8 w-full min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-background focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none",
                  (input || output) && "bg-background/80",
                  active && "bg-background ring-1 ring-inset ring-ring/40",
                )}
              >
                <span
                  className={cn(
                    "grid size-5 shrink-0 place-items-center rounded-full bg-muted font-medium tabular-nums text-foreground",
                    active && "bg-foreground text-background",
                  )}
                >
                  {i + 1}
                </span>
                <bdi className="min-w-0 flex-[1_1_9rem] [overflow-wrap:anywhere] font-medium text-foreground">
                  {file || "待命名"}
                </bdi>
                {source && (
                  <span className="text-muted-foreground tabular-nums">
                    清单第 {source} 项
                  </span>
                )}
                {sentences && (
                  <span className="text-muted-foreground tabular-nums">
                    原文第 {sentences.join("、")} 句
                  </span>
                )}
                {inferred && (
                  <span className="rounded-md bg-primary/10 px-1.5 py-0.5 font-medium text-foreground">
                    模型推断来源
                  </span>
                )}
                {plan.selectedInputs?.includes(i + 1) && (
                  <span className="rounded-md bg-primary/10 px-1.5 py-0.5 font-medium text-foreground">
                    {requires.length ? "手动选择来源" : "已移除输入"}
                  </span>
                )}
                {regrouped && (
                  <span className="rounded bg-background/80 px-1.5 text-foreground">
                    分句调整
                  </span>
                )}
                {revised && (
                  <span className="rounded bg-background/80 px-1.5 text-foreground">
                    来源调整
                  </span>
                )}
                {formatChange && (
                  <span className="rounded bg-background/80 px-1.5 text-foreground">
                    格式调整
                  </span>
                )}
                {review && (
                  <span className="rounded bg-background/80 px-1.5 text-foreground">
                    {review}
                  </span>
                )}
                {input || output ? (
                  <span className="rounded bg-muted px-1.5 font-medium text-foreground">
                    {input ? "直接输入" : "直接产物"}
                  </span>
                ) : ancestor || descendant ? (
                  <span className="text-right">
                    {ancestor ? "间接输入" : "间接产物"}
                  </span>
                ) : (
                  <span className="text-right">
                    {requires.length
                      ? `需先完成第 ${requires.join("、")} 步`
                      : edit
                        ? "起始文件"
                        : "未识别到前置文件"}
                  </span>
                )}
              </button>
              {active && (
                <div
                  role="status"
                  aria-label="直接依赖"
                  className="my-1 ml-4 space-y-0.5 border-l border-border pl-3 [overflow-wrap:anywhere]"
                >
                  {source && items[source - 1] && (
                    <p className="break-words text-foreground">
                      原清单第 {source} 项 · {items[source - 1]}
                    </p>
                  )}
                  {sentences?.map((n) => (
                    <p className="break-words text-foreground" key={n}>
                      原文第 {n} 句 · {paragraph?.parts[n - 1]}
                    </p>
                  ))}
                  {inferred && (
                    <p className="font-medium text-foreground">
                      模型根据内容选了输入文件，请核对下方的勾选项。
                    </p>
                  )}
                  {regrouped && (
                    <p>已调整这些句子的归属，请核对本文件包含的要求。</p>
                  )}
                  {revised && (
                    <p>
                      {sentences
                        ? "已按原文调整直接输入，请核对下方文件。"
                        : "已按清单中的内容调整直接输入，请核对下方文件。"}
                    </p>
                  )}
                  {formatChange && (
                    <p className="font-medium text-foreground">
                      模型初选 {formatChange.proposed}，按用途改为{" "}
                      {formatChange.suggested}。可修改文件扩展名。
                    </p>
                  )}
                  {change?.proposed_count && (
                    <p className="font-medium text-foreground">
                      本组原拟 {change.proposed_count} 份，按目标调整为{" "}
                      {change.count} 份。
                    </p>
                  )}
                  {change?.explicit_export && (
                    <p>已按目标中的顺序分别导出，请核对这一份的来源。</p>
                  )}
                  {change?.changed_inputs && (
                    <p>已按目标修正直接输入，请核对下列文件。</p>
                  )}
                  <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-0.5">
                    <dt>输入文件</dt>
                    <dd className="text-foreground">
                      <bdi>{hint(inputs)}</bdi>
                    </dd>
                    <dt>用于生成</dt>
                    <dd className="text-foreground">
                      <bdi>{hint(outputs)}</bdi>
                    </dd>
                  </dl>
                  {downstream.size > outputs.length && (
                    <p>修改后需复核的后续文件共 {downstream.size} 份</p>
                  )}
                </div>
              )}
              {active && edit && (
                <div className="my-2 ml-3 space-y-2">
                  <label className="flex items-center gap-2">
                    文件名
                    <input
                      className="min-w-0 flex-1 rounded-md border border-input bg-background px-2 py-1.5 text-xs text-foreground focus-visible:outline-ring"
                      value={file}
                      spellCheck={false}
                      placeholder="例如 总览.xlsx"
                      aria-invalid={!validName(file) || repeated(steps, i)}
                      onChange={(event) =>
                        editStep(i, { file: event.target.value, requires })
                      }
                    />
                  </label>
                  {i > 0 && (
                    <fieldset className="flex flex-wrap gap-x-3 gap-y-1">
                      <legend>直接使用哪些文件</legend>
                      {steps.slice(0, i).map((option, n) => (
                        <label
                          key={n}
                          className="flex min-h-7 min-w-0 items-center gap-1.5 text-foreground"
                        >
                          <input
                            type="checkbox"
                            checked={requires.includes(n + 1)}
                            onChange={(event) =>
                              editStep(i, {
                                file,
                                requires: event.target.checked
                                  ? [...requires, n + 1].sort((a, b) => a - b)
                                  : requires.filter((id) => id !== n + 1),
                              })
                            }
                          />
                          <bdi className="min-w-0 [overflow-wrap:anywhere]">
                            {option.file || "待命名"}
                          </bdi>
                        </label>
                      ))}
                    </fieldset>
                  )}
                  <div className="flex flex-wrap items-center gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={i === 0 || requires.includes(i)}
                      onClick={() => rearrange(i, -1)}
                    >
                      上移
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={
                        i === steps.length - 1 || outputs.includes(i + 2)
                      }
                      onClick={() => rearrange(i, 1)}
                    >
                      下移
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={steps.length <= 2 || outputs.length > 0}
                      onClick={() => rearrange(i, 0)}
                    >
                      移出草稿
                    </Button>
                  </div>
                  {outputs.length > 0 && (
                    <p>其他文件还在使用它。先取消相关依赖，才能移出草稿。</p>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {edit && (
        <Button
          className="mt-2"
          size="sm"
          type="button"
          variant="outline"
          disabled={steps.length >= 12}
          onClick={() => {
            setSelected(steps.length);
            edit([...steps, { file: "", requires: [] }]);
          }}
        >
          添加文件
        </Button>
      )}
    </div>
  );
}

// A template is ordinary editable text. Nothing in a preview is an execution token.
function desktopTemplate(goal: string, plan: DesktopPlanPreviewResponse) {
  const { steps } = plan;
  const names = steps.map((s) => s.file);
  const ids = sourceOrder(plan, goal);
  const used = new Set(steps.flatMap((s) => s.requires));
  const requirements = steps.flatMap(({ file, requires }, index) => {
    if (!requires.length) return used.has(index + 1) ? [] : [`新建 ${file}。`];
    return [`${file} 依赖 ${requires.map((n) => names[n - 1]).join(" 和 ")}。`];
  });
  return [
    `在已打开的 Windows 窗口中创建下列文件：${names.join("、")}。`,
    goal,
    ...sourceNote(ids, paragraphSources(plan, goal)?.ids),
    // Keep explicitly named transformations verbatim and exactly once.
    ...(plan.dependency_mode === "relations" ? [] : requirements),
  ].join("\n");
}

type MaterialChoice = {
  target: number;
  sources: number[];
  descriptions: string[];
  items: DesktopSourceQuestion["items"];
  details: Omit<DesktopPlanPreviewResponse, "steps">;
};

function checkedChoice(
  answer: DesktopSourceQuestion,
  goal: string,
): MaterialChoice {
  const { target, sources, items, reason, ...notes } = answer;
  const reject = (): never => {
    throw Error("invalid material question");
  };
  if (
    reason !== "source_selection_required" ||
    answer.executed !== false ||
    answer.dependency_mode !== "draft" ||
    "steps" in answer ||
    "inferred_inputs" in answer ||
    !Array.isArray(items) ||
    items.length < 3 ||
    items.length > 12 ||
    !Number.isInteger(target) ||
    target < 3 ||
    target > items.length ||
    !Array.isArray(sources) ||
    sources.length < 2 ||
    sources.length > 6 ||
    new Set(sources).size !== sources.length ||
    !sources.every((n) => Number.isInteger(n) && n > 0 && n < target)
  )
    return reject();
  const steps = items.map(({ file, requires }, i) => {
    if (
      !validName(file) ||
      (i + 1 === target
        ? requires !== null
        : !Array.isArray(requires) ||
          new Set(requires).size !== requires.length ||
          !requires.every((n) => Number.isInteger(n) && n > 0 && n <= i))
    )
      return reject();
    return { file, requires: requires ?? [] };
  });
  if (steps.some((_, i) => repeated(steps, i))) return reject();
  const formats = sources.map((n) =>
    items[n - 1]!.file.split(".").at(-1)?.toLowerCase(),
  );
  if (new Set(formats).size !== 1) return reject();
  const details = { ...notes, ok: true as const };
  // Recover the labels only from the text still visible in this editor.
  const mapping = { ...details, steps };
  const paragraph = paragraphSources(mapping, goal);
  const order = sourceOrder(mapping, goal);
  const bullets = goal
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(1);
  const descriptions = paragraph
    ? paragraph.ids.map((group) =>
        group.map((n) => paragraph.parts[n - 1]).join(" "),
      )
    : order?.map((n) => bullets[n - 1]!.replace(/^[-*•]\s+/, ""));
  if (!descriptions || descriptions.some((t) => !t)) return reject();
  return {
    target,
    sources: [...sources].sort((a, b) => a - b),
    items,
    details,
    descriptions,
  };
}

function AskSource({
  question,
  choose,
  revise,
}: {
  question: MaterialChoice;
  choose: (selection: number[]) => void;
  revise: () => void;
}) {
  const { items, sources, descriptions, target } = question;
  const [selected, setSelected] = useState<number[]>([]);
  const multiple = sources.length > 2;
  const all = selected.length === sources.length;
  const questionRef = useRef<HTMLFieldSetElement>(null);
  const purpose = useId();
  useEffect(() => {
    const group = questionRef.current;
    group?.focus({ preventScroll: true });
    group?.scrollIntoView?.({ block: "nearest" });
  }, []);
  function toggle(id: number) {
    setSelected((current) =>
      current.includes(id) ? current.filter((n) => n !== id) : [...current, id],
    );
  }
  return (
    <fieldset
      ref={questionRef}
      tabIndex={-1}
      aria-describedby={purpose}
      className="min-w-0 space-y-2 rounded-lg border border-border bg-muted/30 px-3 py-2.5 focus-visible:outline-ring"
    >
      <legend className="px-1 font-medium text-foreground">
        请选择输入文件
      </legend>
      <div id={purpose} className="[overflow-wrap:anywhere]">
        <span className="block break-all font-semibold text-foreground">
          <bdi>{items[target - 1]!.file}</bdi>
        </span>
        <bdi>{descriptions[target - 1]}</bdi>
        <p className="mt-1">
          {multiple
            ? "可多选。确认后仅生成草稿。"
            : "无法确定唯一来源。选择后仅生成草稿。"}
        </p>
      </div>
      <div className="-mx-1 grid max-h-[clamp(7rem,calc(88dvh_-_21.5rem),36rem)] gap-1.5 overflow-y-auto overscroll-contain p-1">
        {sources.map((n) => {
          const label = (
            <>
              <span className="block break-all font-medium text-foreground">
                {!multiple && "使用 "}
                <bdi>{items[n - 1]!.file}</bdi>
              </span>
              <span className="block [overflow-wrap:anywhere] leading-snug">
                <bdi>{descriptions[n - 1]}</bdi>
              </span>
            </>
          );
          const base =
            "min-w-0 scroll-my-1 rounded-md border border-border bg-card px-2.5 py-2 text-left transition-colors hover:bg-accent motion-reduce:transition-none";
          return multiple ? (
            <label
              key={n}
              className={cn(
                base,
                "flex cursor-pointer items-start gap-2 focus-within:ring-2 focus-within:ring-ring",
                selected.includes(n) && "border-primary/60 bg-primary/5",
              )}
            >
              <input
                type="checkbox"
                className="mt-0.5 size-4 shrink-0 accent-primary"
                checked={selected.includes(n)}
                onFocus={(event) => {
                  if (event.currentTarget.matches(":focus-visible"))
                    event.currentTarget
                      .closest("label")
                      ?.scrollIntoView?.({ block: "nearest" });
                }}
                onChange={() => toggle(n)}
              />
              <span className="min-w-0 space-y-0.5">{label}</span>
            </label>
          ) : (
            <button
              key={n}
              type="button"
              onClick={() => choose([n])}
              className={cn(base, "space-y-0.5 focus-visible:outline-ring")}
            >
              {label}
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {multiple ? (
          <>
            <Button
              type="button"
              size="sm"
              disabled={!selected.length}
              onClick={() =>
                choose(sources.filter((n) => selected.includes(n)))
              }
            >
              使用所选 {selected.length} 份
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setSelected(all ? [] : sources)}
            >
              {all ? "取消全选" : "全选"}
            </Button>
          </>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => choose(sources)}
          >
            两份都用
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label="都不合适，修改目标"
          onClick={revise}
        >
          修改目标
        </Button>
      </div>
    </fieldset>
  );
}

export function DesktopGoalDraft({
  initial,
  close,
  composer = false,
}: {
  initial?: string;
  close: (template?: string) => void;
  composer?: boolean;
}) {
  const [goal, setGoal] = useState(initial?.trim() || (composer ? "" : sample));
  const [assigning, setAssigning] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const [question, setQuestion] = useState<MaterialChoice | null>(null);
  const editorId = useId();
  const [goalVisible, setGoalVisible] = useState(false);
  const returnToGoal = useRef(false);
  useEffect(() => {
    if (!question && returnToGoal.current) {
      returnToGoal.current = false;
      editor.current?.focus();
    }
  }, [question]);
  const [reviewStep, setReviewStep] = useState<number>();
  const [plan, setPlan] = useState<EditableDraft | null>(null);
  const manualTarget = plan?.selectedInputs?.[0];
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const version = useRef(0);
  const [initialPlan, setInitialPlan] = useState<EditableDraft | null>(null);
  const tooLong = Array.from(goal.trim()).length > 1200;
  function change(text: string) {
    version.current++;
    setBusy(false);
    setError(false);
    setPlan(null);
    setQuestion(null);
    setInitialPlan(null);
    setReviewStep(undefined);
    setGoal(text);
  }
  function resolveChoice(selection: number[]) {
    if (
      !question ||
      busy ||
      selection.length < 1 ||
      new Set(selection).size !== selection.length ||
      !selection.every((n) => question.sources.includes(n))
    )
      return;
    const steps = question.items.map(({ file, requires }) => ({
      file,
      requires: requires ?? selection,
    }));
    const draft = {
      ...question.details,
      steps,
      selectedInputs: [question.target],
    };
    setPlan(draft);
    setInitialPlan(draft);
    setQuestion(null);
    setRevision(++version.current);
  }
  async function propose() {
    if (busy || !goal.trim() || tooLong) return;
    const id = ++version.current;
    setGoalVisible(false);
    setBusy(true);
    setQuestion(null);
    setError(false);
    try {
      const result = await previewDesktopFileDraft(goal.trim());
      if (id === version.current) {
        setReviewStep(undefined);
        if (result.ok === false) {
          setPlan(null);
          setInitialPlan(null);
          setRevision(id);
          setQuestion(checkedChoice(result, goal.trim()));
        } else {
          const draft = { ...result, selectedInputs: undefined };
          setInitialPlan(draft);
          setRevision(id);
          setPlan(draft);
        }
      }
    } catch {
      if (id === version.current) setError(true);
    } finally {
      if (id === version.current) setBusy(false);
    }
  }
  const invalid =
    plan?.steps.some((s, i) => !validName(s.file) || repeated(plan.steps, i)) ??
    false;
  const template = plan && !invalid ? desktopTemplate(goal.trim(), plan) : "";
  const tooLarge = Array.from(template).length > 2400;
  const sources = plan ? sourceOrder(plan, goal) : undefined;
  const groups = plan ? paragraphSources(plan, goal)?.ids : undefined;
  const summary =
    plan && !invalid
      ? [
          goal.trim(),
          ...sourceNote(sources, groups),
          ...plan.steps.map(
            ({ file, requires }, i) =>
              `${i + 1}. ${file}${requires.length ? `（使用第 ${requires.join("、")} 步的文件）` : ""}`,
          ),
        ].join("\n")
      : "";
  if (composer && assigning && plan && template && !tooLarge) {
    return (
      <DesktopHandoff
        steps={plan.steps}
        inferredInputs={plan.inferred_inputs}
        selectedInputs={plan.selectedInputs}
        template={template}
        replace={!!initial}
        back={(step) => {
          setReviewStep(step);
          setAssigning(false);
        }}
        apply={close}
      />
    );
  }
  const canAssign =
    composer &&
    new Set(
      plan?.steps.map(({ file }) => file.split(".").at(-1)?.toLowerCase()),
    ).size > 1;
  return (
    <section
      aria-label="桌面文件计划"
      className={cn(
        "min-w-0 space-y-2 text-xs leading-relaxed text-muted-foreground",
        !composer && "border-t border-border-subtle pt-3",
      )}
    >
      {!composer && (
        <div className="flex flex-wrap items-center gap-2">
          <ListTreeIcon aria-hidden className="size-3.5" />
          <span className="mr-auto font-medium text-foreground">
            从目标拟计划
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
      {!plan && !question && (
        <p>
          描述需要的 2 至 12
          份新文件。可以直接写一段话，用句号分开要求。也可以写“每行做一份新文件”，再分行说明用途。
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 empty:hidden">
        {!busy &&
          !question &&
          !plan &&
          (!goal.trim() || (!initial && goal === sample)) && (
            <>
              <button
                className="rounded-sm font-medium text-foreground underline underline-offset-4 focus-visible:outline-ring"
                type="button"
                onClick={() => change(paragraphSample)}
              >
                整段描述示例
              </button>
              <button
                className="rounded-sm font-medium text-foreground underline underline-offset-4 focus-visible:outline-ring"
                type="button"
                onClick={() => change(needsSample)}
              >
                只写需求示例
              </button>
              <button
                className="rounded-sm font-medium text-foreground underline underline-offset-4 focus-visible:outline-ring"
                type="button"
                onClick={() => change(purposeSample)}
              >
                填入用途示例
              </button>
            </>
          )}
      </div>
      <Textarea
        id={editorId}
        ref={editor}
        aria-label="交付目标"
        rows={goal.includes("\n") ? 5 : 3}
        className={cn(
          "resize-y text-xs leading-relaxed md:text-xs",
          question && !goalVisible && "hidden",
        )}
        value={goal}
        onChange={(event) => change(event.target.value)}
        placeholder={
          composer ? sample : "说明需要哪些成果，哪些文件由其他文件生成"
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        {question ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="mr-auto"
            aria-controls={editorId}
            aria-expanded={goalVisible}
            onClick={() => setGoalVisible((v) => !v)}
          >
            <ChevronDownIcon
              aria-hidden
              className={cn("size-3.5", goalVisible && "rotate-180")}
            />
            {goalVisible ? "收起交付目标" : "查看交付目标"}
          </Button>
        ) : (
          <p className="min-w-40 flex-1">
            {tooLong
              ? "交付目标最多 1200 字。"
              : "将目标文字和需要的文件格式发给当前模型，最多调用 3 次。不读取桌面，不创建文件。"}
          </p>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => void propose()}
          disabled={busy || tooLong || !goal.trim()}
        >
          {busy ? "拟定中…" : plan ? "重新拟定" : "拟定文件计划"}
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-destructive">
          未获得可用草稿。请核对交付要求、桌面插件和模型设置。
        </p>
      )}
      <div aria-live="polite" aria-busy={busy}>
        {question && (
          <AskSource
            key={revision}
            question={question}
            choose={resolveChoice}
            revise={() => {
              returnToGoal.current = true;
              change(goal);
            }}
          />
        )}
        {plan && (
          <fieldset
            disabled={busy}
            className="min-w-0 rounded-lg bg-muted/50 p-2.5"
          >
            <p className="font-medium tabular-nums text-foreground">
              草稿 · 未执行 · {plan.model_calls} 次模型调用 ·{" "}
              {(plan.duration_ms / 1000).toFixed(1)} 秒
            </p>
            {plan === initialPlan && plan.suggested_formats?.length ? (
              <p>
                建议格式为 {plan.suggested_formats.join("、")}
                。可修改文件扩展名。
              </p>
            ) : null}
            {plan !== initialPlan ? (
              <p>草稿已编辑，请按当前顺序重新核对输入。</p>
            ) : (
              <>
                {manualTarget && (
                  <p className="[overflow-wrap:anywhere]">
                    已为 <bdi>{plan.steps[manualTarget - 1]!.file}</bdi> 选定{" "}
                    {plan.steps[manualTarget - 1]!.requires.length}{" "}
                    份输入，可点选文件修改。
                  </p>
                )}
                {plan.reordered && (
                  <p>已把需要的输入文件移到使用它们的步骤之前。</p>
                )}
                {groups && <p>点选文件，核对对应的原句和直接输入。</p>}
                {plan.format_changes?.length ? (
                  <p>点选标有“格式调整”的文件，核对模型初选的格式。</p>
                ) : null}
                {plan.retried_batches && (
                  <p>第一次提案未通过检查，已重新规划。</p>
                )}
                {plan.batch_changes?.length ? (
                  <p>点选带标记的文件，核对调整后的份数和来源。</p>
                ) : (
                  <>
                    {plan.adjusted_counts && (
                      <p>已按目标中的逐项要求修正份数。</p>
                    )}
                    {plan.adjusted_dependencies && (
                      <p>已按原文调整直接输入，请核对每个分支。</p>
                    )}
                  </>
                )}
                {plan.adjusted_titles && (
                  <p>已按原文中的用途或分组调整文件名，点选文件可修改。</p>
                )}
                {plan.generic_names && <p>部分名称为占位名，点选后可改名。</p>}
              </>
            )}
            {plan.dependency_mode === "relations" && (
              <p>
                已按原文保留文件名和依赖。若要改动，请编辑上方目标并重新拟定。
              </p>
            )}
            {initialPlan?.item_order && !sources && (
              <p>
                清单与文件数量或编号不符，已移除对应关系。请在模板中核对原需求。
              </p>
            )}
            {initialPlan?.sentence_groups && !groups && (
              <p>句子与文件的对应关系不完整，已移除原文标注。请核对原文。</p>
            )}
            <FileOrder
              goal={goal}
              key={revision}
              reviewStep={reviewStep}
              plan={plan}
              edit={
                plan.dependency_mode === "relations"
                  ? undefined
                  : (steps, order) => {
                      const ids = sources;
                      setPlan({
                        ...plan,
                        steps,
                        item_order:
                          ids && steps.length === ids.length
                            ? order
                              ? order.map((id) => ids[id - 1]!)
                              : ids
                            : undefined,
                        sentence_groups:
                          groups && steps.length === groups.length
                            ? order
                              ? order.map((id) => groups[id - 1]!)
                              : groups
                            : undefined,
                        ...inputReviewsAfterEdit(plan, steps, order),
                        adjusted_sentences: undefined,
                        batch_changes: undefined,
                        format_changes: undefined,
                        revised_inputs: undefined,
                      });
                    }
              }
            />
            {initialPlan && initialPlan !== plan && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => {
                  setRevision(++version.current);
                  setReviewStep(undefined);
                  setPlan(initialPlan);
                }}
              >
                还原初稿
              </Button>
            )}
            {invalid && (
              <p role="alert" className="text-destructive">
                请使用不同的有效文件名，保留扩展名，不含路径。主文件名最多 48
                个字，请避开用作分隔符的「 and 」。
              </p>
            )}
            {tooLarge && (
              <p role="alert">任务模板超过 2400 字。请精简目标或文件名。</p>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5">
              <p className="min-w-40 flex-1">
                {composer
                  ? canAssign
                    ? "按格式分配窗口，或把模板放回输入框手动补充。"
                    : "请在模板中补充实际窗口标题和操作要求。"
                  : "转成模板后，请补充实际窗口标题和操作要求。不会自动发送。"}
              </p>
              <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">
                <CopyButton
                  key={summary}
                  clipboardData={summary}
                  aria-label="复制规划草稿"
                  disabled={invalid}
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={invalid || tooLarge}
                  onClick={() => close(template)}
                >
                  {composer ? "填入模板" : "编辑为桌面任务"}
                </Button>
                {canAssign && (
                  <Button
                    type="button"
                    size="sm"
                    disabled={invalid || tooLarge}
                    onClick={() => setAssigning(true)}
                  >
                    分配窗口
                  </Button>
                )}
              </div>
            </div>
          </fieldset>
        )}
      </div>
    </section>
  );
}
