import { useId, useRef, useState } from "react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  MonitorIcon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CopyButton } from "@/components/workspace/copy-button";
import {
  previewComputerUseRoute,
  type DesktopPlanPreviewResponse,
} from "@/core/computer/api";
import {
  RowCheckEditor,
  rowChecklist,
  sameChecks,
  type RowChoices,
} from "./desktop-row-checks";

const validTitle = (title: string) =>
  Array.from(title).length >= 2 &&
  Array.from(title).length <= 80 &&
  /^[\p{L}\p{N}_.· —–\-()（）【】[\]]+$/u.test(title) &&
  /[\p{L}\p{N}]/u.test(title);

function inspectWindows(names: string[]) {
  if (!names.length) return { error: "", line: "" };
  if (names.length < 2 || names.length > 8)
    return { error: "请每行填写一个完整标题，共 2 至 8 个窗口。", line: "" };
  if (
    names.some(
      (n) =>
        !validTitle(n) ||
        !/^[\p{L}\p{N}_][\p{L}\p{N}_ ()（）\-]*[\p{L}\p{N}_)）]$/u.test(n) ||
        n.includes("  "),
    )
  )
    return {
      error: "请只填写窗口标题，可包含文字、数字、空格、括号、短横线和下划线。",
      line: "",
    };
  if (new Set(names.map((n) => n.toLowerCase())).size !== names.length)
    return { error: "每个窗口只填一次。请检查重复的标题。", line: "" };
  return {
    error: "",
    line:
      "在以下窗口逐一查看导出按钮，由 Echo 分配文件：" +
      names.map((name) => "「" + name + "」").join("、") +
      "。",
  };
}

function bindings(formats: string[], titles: Record<string, string>) {
  const groups = new Map<string, { title: string; formats: string[] }>();
  for (const format of formats) {
    const title = titles[format]?.trim() ?? "";
    if (!title) return { error: "", line: "" };
    if (!validTitle(title))
      return {
        error:
          "请填写 2 至 80 字的窗口标题。请勿使用路径、网址、引号或其他指令。",
        line: "",
      };
    const key = title.toLowerCase();
    const known = groups.get(key);
    if (known && known.title !== title)
      return { error: "同一窗口的标题大小写应当一致。", line: "" };
    const group = known ?? { title, formats: [] };
    group.formats.push(format);
    groups.set(key, group);
  }
  if (groups.size < 2 || groups.size > 8)
    return { error: "跨应用任务需要 2 至 8 个不同的窗口。", line: "" };
  return {
    error: "",
    line:
      "使用窗口" +
      Array.from(
        groups.values(),
        ({ title, formats }) => "「" + title + "」负责 " + formats.join(" 和 "),
      ).join("，") +
      "。",
  };
}

/** No window enumeration. Only names explicitly supplied in this dialog are bound. */
export function DesktopHandoff({
  steps,
  inferredInputs,
  selectedInputs,
  template,
  replace,
  back,
  apply,
}: {
  steps: DesktopPlanPreviewResponse["steps"];
  inferredInputs?: number[];
  selectedInputs?: number[];
  template: string;
  replace: boolean;
  back: (sourceStep?: number) => void;
  apply: (text: string) => void;
}) {
  const id = useId();
  const [inspect, setInspect] = useState(false);
  const [permitted, setPermitted] = useState("");
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [review, setReview] = useState<
    "idle" | "pending" | "error" | "rejected" | "ready"
  >("idle");
  const revision = useRef(0);
  const [choices, setChoices] = useState<RowChoices>({});
  const plan = rowChecklist(steps, choices);
  const manual = new Set(selectedInputs);
  const sources = steps.map((step, index) => ({ ...step, index: index + 1 }));
  const reviews = [
    {
      heading: "模型推断的来源",
      title: "请核对模型推断的来源",
      rows: sources.filter(
        ({ index, requires }) =>
          !manual.has(index) &&
          requires.length > 0 &&
          Array.isArray(inferredInputs) &&
          inferredInputs.includes(index),
      ),
    },
    {
      heading: "手动选择的来源",
      title: "你选择的输入文件",
      rows: sources.filter(({ index }) => manual.has(index)),
    },
  ];
  const [useDialogs, setUseDialogs] = useState(false);
  const [pauses, setPauses] = useState<number[]>([]);
  const [keepReview, setKeepReview] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const previewId = id + "-task";
  const [importAfter, setImportAfter] = useState(0);
  const dialogs = plan.canImport && useDialogs;
  const used = new Set(plan.checks.flatMap((rule) => rule.sources));
  const outputs = plan.checks.filter((rule) => !used.has(rule.target));
  const soleOutput = outputs.length === 1 ? outputs[0] : undefined;
  const finalMerge =
    dialogs && soleOutput && soleOutput.sources.length > 1
      ? soleOutput
      : undefined;
  const beforeMerge = pauses.includes(steps.length - 1);
  const importPause =
    finalMerge && !beforeMerge && importAfter < finalMerge.sources.length
      ? importAfter
      : 0;
  const pauseCount = pauses.length + (importPause ? 1 : 0);
  const hasPause = pauseCount > 0;
  const pauseSummary = importPause
    ? pauses.length
      ? `已选 ${pauseCount} 处，含合并中途`
      : `合并时导入 ${importPause} 份后`
    : pauses.length > 4
      ? `已选 ${pauses.length} 处`
      : pauses.length
        ? "第 " + pauses.join("、") + " 份后"
        : "可选";
  const encrypted = dialogs && hasPause && keepReview;
  function invalidate() {
    revision.current++;
    setReview("idle");
  }
  const formats = Array.from(
    new Set(
      steps.map(({ file }) =>
        file.slice(file.lastIndexOf(".") + 1).toUpperCase(),
      ),
    ),
  );
  const known = Array.from(
    new Set(
      formats
        .map((f) => titles[f]?.trim())
        .filter((v): v is string => !!v && validTitle(v)),
    ),
  );
  const names = inspect
    ? permitted
        .split(/\r?\n/u)
        .map((n) => n.trim())
        .filter(Boolean)
    : [];
  const { line, error } = inspect
    ? inspectWindows(names)
    : bindings(formats, titles);
  const newline = template.indexOf("\n");
  const text =
    line && newline > 0
      ? template.slice(0, newline) +
        "\n" +
        line +
        template.slice(newline) +
        (hasPause ? "\n" : "") +
        (pauses.length
          ? "核验完第 " + pauses.join("、") + " 份文件后暂停，等我说继续。"
          : "") +
        (importPause
          ? `生成最终汇总文件时，导入 ${importPause} 份来源表后暂停，等我说继续。`
          : "") +
        (encrypted
          ? "允许 Echo 在工作区加密暂存进度 30 分钟，重启 Echo 后可继续。"
          : "") +
        (dialogs
          ? "\n通过系统文件对话框逐一导入核对来源表，再另存为目标文件。"
          : "") +
        plan.suffix
      : "";
  const tooLong = Array.from(text).length > 2400;
  const canCheck = !!text && !tooLong && !plan.errors.size;
  const checked = canCheck && review === "ready";
  const longPreview =
    (text || template).length > 250 ||
    (text || template).split("\n").length > 6;
  async function check() {
    if (!canCheck || review === "pending") return;
    const request = ++revision.current;
    setReview("pending");
    try {
      const result = await previewComputerUseRoute(text);
      if (request !== revision.current) return;
      setReview(
        result.ok &&
          result.goal === text &&
          result.desktop_outputs === steps.length &&
          (result.desktop_inspection_windows?.length ?? 0) === names.length &&
          names.every((n, i) => result.desktop_inspection_windows?.[i] === n) &&
          sameChecks(plan.checks, result.desktop_row_checks) &&
          (result.desktop_pause_after?.length ?? 0) === pauses.length &&
          pauses.every((n, i) => result.desktop_pause_after?.[i] === n) &&
          (result.desktop_import_after ?? 0) === importPause &&
          (result.desktop_table_dialogs ?? false) === dialogs &&
          (result.desktop_encrypted_review ?? false) === encrypted &&
          result.preferred_tools?.[0] === "computer_use_loop"
          ? "ready"
          : "rejected",
      );
    } catch {
      if (request === revision.current) setReview("error");
    }
  }
  return (
    <section
      aria-label="分配应用窗口"
      className="min-w-0 space-y-3 text-xs leading-relaxed text-muted-foreground"
    >
      <div className="flex flex-wrap items-center justify-between gap-1">
        <Button type="button" variant="ghost" size="sm" onClick={() => back()}>
          <ArrowLeftIcon aria-hidden />
          返回文件计划
        </Button>
        <span className="flex items-center gap-1.5 font-medium tabular-nums">
          <MonitorIcon aria-hidden className="size-3.5" />
          {steps.length} 份文件 · {formats.length} 种格式
        </span>
      </div>
      {reviews.map(({ heading, title, rows }) =>
        rows.length ? (
          <div
            key={heading}
            role="region"
            aria-label={heading}
            className="space-y-1.5 rounded-lg border border-border bg-muted/30 px-3 py-2.5"
          >
            <p className="font-medium text-foreground">{title}</p>
            {rows.map((step) => (
              <div key={step.file} className="space-y-1">
                <p className="[overflow-wrap:anywhere]">
                  <bdi className="font-medium text-foreground">{step.file}</bdi>
                  {step.requires.length ? (
                    <>
                      {" 使用 "}
                      <bdi>
                        {step.requires
                          .map((id) => steps[id - 1]?.file)
                          .join("、")}
                      </bdi>
                    </>
                  ) : (
                    " 已移除全部输入"
                  )}
                </p>
                <button
                  type="button"
                  aria-label={
                    rows.length > 1 ? "修改来源 " + step.file : "修改来源"
                  }
                  onClick={() => back(step.index)}
                  className="rounded-sm font-medium text-foreground underline underline-offset-4 focus-visible:outline-ring"
                >
                  修改来源
                </button>
              </div>
            ))}
          </div>
        ) : null,
      )}
      <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-border/70 px-3 py-2.5 font-medium text-foreground has-[:checked]:border-primary/45 has-[:checked]:bg-primary/5">
        <input
          type="checkbox"
          className="size-4 shrink-0 accent-primary"
          checked={inspect}
          onChange={(e) => {
            invalidate();
            setInspect(e.currentTarget.checked);
          }}
        />
        让 Echo 识别窗口分工
      </label>
      {inspect ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={id + "-allowed"}
              className="font-medium text-foreground"
            >
              允许检查的窗口
            </label>
            <span className="tabular-nums">{names.length} / 8</span>
          </div>
          <textarea
            id={id + "-allowed"}
            rows={3}
            autoComplete="off"
            spellCheck={false}
            aria-describedby={id + "-hint"}
            aria-invalid={!!error}
            value={permitted}
            onChange={(e) => {
              invalidate();
              setPermitted(e.currentTarget.value);
            }}
            placeholder={"每行一个完整窗口标题，例如\n数据工坊\n简报编辑器"}
            className="min-h-20 w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-xs leading-5 text-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
          />
          <p id={id + "-hint"} className="text-pretty">
            填写 2 至 8 个已打开窗口的完整标题，每行一个。发送任务后，Echo
            会逐个切换窗口查看导出按钮。无法确定唯一分工时会暂停，请你确认。
          </p>
          {dialogs && (
            <p>表格编辑器须同时显示导出格式、导入表格和另存为按钮。</p>
          )}
        </div>
      ) : (
        <>
          <p>
            按格式填写已打开窗口的完整标题。同一窗口可负责多种格式。核对时仅检查任务文字，不读取桌面。
          </p>
          <div className="min-w-0 space-y-2 rounded-xl border border-border/70 bg-muted/30 p-3">
            {formats.map((format) => (
              <label
                key={format}
                className="grid min-w-0 grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-2"
              >
                <span className="font-medium text-foreground">{format}</span>
                <Input
                  aria-label={format + " 窗口标题"}
                  placeholder="输入完整窗口标题"
                  autoComplete="off"
                  spellCheck={false}
                  list={id}
                  className="h-8 min-w-0 bg-background text-xs md:text-xs"
                  value={titles[format] ?? ""}
                  onChange={(event) => {
                    invalidate();
                    setTitles({
                      ...titles,
                      [format]: event.currentTarget.value,
                    });
                  }}
                />
              </label>
            ))}
            <datalist id={id}>
              {known.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </div>
        </>
      )}
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      <RowCheckEditor
        plan={plan}
        choices={choices}
        dialogs={dialogs}
        onDialogs={(value) => {
          invalidate();
          setUseDialogs(value);
          setImportAfter(0);
          setKeepReview(false);
        }}
        onChange={(next) => {
          invalidate();
          setChoices(next);
          setImportAfter(0);
          setKeepReview(false);
          if (!rowChecklist(steps, next).canImport) setUseDialogs(false);
        }}
      />
      {steps.length > 1 && (
        <details className="min-w-0 rounded-xl border border-border/70 px-3 py-2">
          <summary className="cursor-pointer rounded-sm font-medium text-foreground focus-visible:outline-2 focus-visible:outline-ring">
            <span>分段暂停</span>
            <span className="ml-2 font-normal tabular-nums text-muted-foreground">
              {pauseSummary}
            </span>
          </summary>
          <p className="mb-2 mt-2" id={id + "-pause-hint"}>
            按核验通过的文件数暂停，可多选。
          </p>
          <div
            role="group"
            aria-label="暂停位置"
            aria-describedby={id + "-pause-hint"}
            className="grid grid-cols-[repeat(auto-fit,minmax(4.5rem,1fr))] gap-1.5"
          >
            {steps.slice(1).map((_, index) => {
              const count = index + 1;
              const selected = pauses.includes(count);
              return (
                <button
                  key={count}
                  type="button"
                  disabled={count === steps.length - 1 && importPause > 0}
                  aria-pressed={selected}
                  aria-label={`核验完第 ${count} 份文件后暂停`}
                  className="flex min-h-9 items-center justify-center gap-0.5 rounded-lg border border-border/80 bg-background px-1 font-medium tabular-nums text-foreground transition-colors hover:border-primary/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none"
                  onClick={() => {
                    invalidate();
                    setKeepReview(false);
                    setPauses((prev) =>
                      prev.includes(count)
                        ? prev.filter((n) => n !== count)
                        : [...prev, count].sort((a, b) => a - b),
                    );
                  }}
                >
                  {selected && <CheckIcon aria-hidden className="size-3.5" />}第{" "}
                  {count} 份
                </button>
              );
            })}
          </div>
          {finalMerge && (
            <div className="mt-3 border-t border-border/60 pt-2.5">
              <label
                className="block font-medium text-foreground"
                htmlFor={id + "-merge"}
              >
                合并中途暂停
              </label>
              <span className="mt-1 block break-all text-muted-foreground">
                {finalMerge.target} · {finalMerge.sources.length} 份来源表
              </span>
              <select
                id={id + "-merge"}
                aria-describedby={id + "-merge-hint"}
                value={importPause}
                disabled={beforeMerge}
                onChange={(event) => {
                  invalidate();
                  setKeepReview(false);
                  setImportAfter(Number(event.currentTarget.value));
                }}
                className="mt-2 min-h-10 w-full min-w-0 rounded-lg border border-input bg-background px-2 text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50"
              >
                <option value={0}>不在导入时暂停</option>
                {finalMerge.sources.slice(1).map((_, index) => (
                  <option key={index} value={index + 1}>
                    导入 {index + 1} 份后暂停
                  </option>
                ))}
              </select>
              <p id={id + "-merge-hint"} className="mt-1.5 text-pretty">
                {beforeMerge
                  ? `先取消第 ${steps.length - 1} 份后的暂停，再选择导入进度。`
                  : importPause
                    ? `这时汇总文件还没有保存。请保持窗口和已导入的表格不变。如需改在合并前暂停，请先取消此项。`
                    : "可在一部分来源表导入后检查，继续时从下一份接着导入。"}
              </p>
            </div>
          )}
          {dialogs && hasPause && (
            <label className="mt-2 flex min-h-10 cursor-pointer items-start gap-2 border-t border-border/60 pt-2.5">
              <input
                type="checkbox"
                aria-label="重启 Echo 后继续"
                aria-describedby={id + "-keep-review"}
                checked={encrypted}
                onChange={(event) => {
                  invalidate();
                  setKeepReview(event.currentTarget.checked);
                }}
                className="mt-0.5 size-4 shrink-0 accent-primary"
              />
              <span className="min-w-0">
                <span className="font-medium text-foreground">
                  重启 Echo 后继续
                </span>
                <span
                  className="mt-0.5 block text-pretty"
                  id={id + "-keep-review"}
                >
                  仅在所选暂停点将进度加密存入本机工作区，有效期 30
                  分钟。请保持应用和文件不变。
                  {encrypted &&
                    importPause > 0 &&
                    "若导入列表变短，Echo 会先暂停核对，未经确认不会重复导入。"}
                </span>
              </span>
            </label>
          )}
          <p className="mt-2 text-pretty">
            暂停后请保留原窗口，30 分钟内在本对话
            <span className="whitespace-nowrap">回复「继续」。</span>
          </p>
        </details>
      )}
      {tooLong && (
        <p role="alert" className="text-destructive">
          任务超过 2400 字，请精简目标或文件名。
        </p>
      )}
      <div className="min-w-0 rounded-xl border border-border/70 p-3">
        <div className="mb-1.5 flex items-center justify-between gap-1">
          <span className="mr-auto font-medium text-foreground">
            即将填入的任务
          </span>
          {longPreview && (
            <Button
              size="sm"
              variant="ghost"
              type="button"
              aria-controls={previewId}
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
            >
              {expanded ? "收起全文" : "展开全文"}
            </Button>
          )}
          {!plan.errors.size && (!inspect || !!text) && (
            <CopyButton
              key={text || template}
              aria-label="复制桌面任务"
              clipboardData={text || template}
            />
          )}
        </div>
        <p
          id={previewId}
          tabIndex={longPreview && !expanded ? 0 : undefined}
          className={
            "whitespace-pre-wrap break-words rounded-sm text-foreground [overflow-wrap:anywhere] focus-visible:outline-2 focus-visible:outline-ring" +
            (longPreview && !expanded
              ? " max-h-[min(13rem,26dvh)] overflow-y-auto pr-1"
              : "")
          }
          aria-label="桌面任务原文"
        >
          {text || template}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2" aria-live="polite">
        <div className="min-w-36 flex-1">
          {checked ? (
            <span className="flex items-start gap-1.5">
              <CheckIcon
                aria-hidden
                className="mt-0.5 size-3.5 shrink-0 text-foreground"
              />
              <span>
                <span className="block font-medium text-foreground">
                  已识别 {steps.length} 份文件
                  {inspect && " · 指定 " + names.length + " 个窗口"}
                  {plan.checks.length > 0 &&
                    " · 逐行核对 " + plan.checks.length + " 份"}
                  {hasPause && ` · 暂停 ${pauseCount} 次`}
                  {importPause > 0 && `（含导入 ${importPause} 份后）`}
                </span>
                {dialogs
                  ? "发送后会用系统对话框导入来源表并另存为。"
                  : "发送后才会检查窗口。"}
              </span>
            </span>
          ) : review === "rejected" ? (
            <span role="alert" className="text-destructive">
              任务没有完整匹配。请检查目标中是否有其他文件名、路径或无关操作。
            </span>
          ) : review === "error" ? (
            <span role="alert" className="text-destructive">
              暂时无法核对，请重试。
            </span>
          ) : plan.errors.size ? (
            "请补全逐行核对的列名。"
          ) : canCheck ? (
            "仅发送到当前 Echo 服务核对，不调用模型。"
          ) : (
            "填写完整标题后可核对任务。"
          )}
        </div>
        {checked ? (
          <Button
            type="button"
            size="sm"
            className="ml-auto"
            onClick={() => apply(text)}
          >
            {replace ? "替换输入框原文" : "放入输入框"}
            <ArrowRightIcon aria-hidden />
          </Button>
        ) : (
          <Button
            type="button"
            size="sm"
            onClick={() => void check()}
            disabled={!canCheck || review === "pending"}
          >
            {review === "pending" ? "核对中…" : "核对任务"}
          </Button>
        )}
      </div>
    </section>
  );
}
