import type {
  ComputerRoutePreviewResponse,
  DesktopPlanPreviewResponse,
} from "@/core/computer/api";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Check = NonNullable<
  ComputerRoutePreviewResponse["desktop_row_checks"]
>[number];
export type RowChoices = Record<string, string>;
const comparable = (file: string) =>
  /\.(csv|tsv|xlsx|docx|md|pptx)$/i.test(file);

export function rowChecklist(
  steps: DesktopPlanPreviewResponse["steps"],
  choices: RowChoices,
) {
  const links = steps.flatMap(({ file, requires }, index) => {
    if (!comparable(file) || !requires.length) return [];
    const sources: string[] = [];
    for (const n of requires) {
      if (!Number.isInteger(n) || n < 1 || n > index) return [];
      const previous = steps[n - 1];
      if (!previous || !comparable(previous.file)) return [];
      sources.push(previous.file);
    }
    return [{ target: file, sources }];
  });
  const checks: Check[] = [];
  const errors = new Set<string>();
  const lines: string[] = [];
  for (const link of links) {
    const value = choices[link.target];
    if (value === undefined) continue;
    const columns = value.split(/[,，、]/u).map((c) => c.trim());
    if (
      columns.length > 16 ||
      new Set(columns).size !== columns.length ||
      columns.some(
        (c) =>
          !c || Array.from(c).length > 64 || /[\p{C}“”"「」\\\/\r\n]/u.test(c),
      )
    ) {
      errors.add(link.target);
      continue;
    }
    checks.push({ ...link, columns });
    lines.push(
      "逐行核对：" +
        link.sources.join("、") +
        " → " +
        link.target +
        "，列为" +
        columns.map((c) => "“" + c + "”").join("、") +
        "。",
    );
  }
  const chain = new Set(
    links.flatMap(({ target, sources }) => [target, ...sources]),
  );
  const supportsDialogs =
    chain.size === steps.length &&
    steps.every(
      ({ file, requires }) =>
        /\.(csv|tsv|md)$/i.test(file) &&
        Array.from(file).length <= 48 &&
        requires.length <= 8,
    ) &&
    links.reduce((total, link) => total + link.sources.length, 0) <= 24;
  return {
    supportsDialogs,
    canImport:
      supportsDialogs && links.length === checks.length && !errors.size,
    links,
    checks,
    errors,
    suffix: lines.length ? "\n" + lines.join("\n") : "",
  };
}

export function sameChecks(expected: Check[], actual: Check[] | undefined) {
  const equal = (left: string[], right: string[]) =>
    Array.isArray(right) &&
    left.length === right.length &&
    left.every((s, i) => s === right[i]);
  return (
    expected.length === (actual?.length ?? 0) &&
    expected.every(({ target, sources, columns }, i) => {
      const found = actual?.[i];
      return (
        !!found &&
        target === found.target &&
        equal(sources, found.sources) &&
        equal(columns, found.columns)
      );
    })
  );
}

export function RowCheckEditor({
  plan,
  choices,
  onChange,
  dialogs,
  onDialogs,
}: {
  plan: ReturnType<typeof rowChecklist>;
  choices: RowChoices;
  onChange: (values: RowChoices) => void;
  dialogs: boolean;
  onDialogs: (value: boolean) => void;
}) {
  if (!plan.links.length) return null;
  const count = Object.keys(choices).length;
  const remaining = plan.links.filter(
    (link) => choices[link.target] === undefined,
  );
  function copyColumns(value: string) {
    const next = { ...choices };
    for (const link of remaining) next[link.target] = value;
    onChange(next);
  }
  return (
    <details className="min-w-0 scroll-mt-5 rounded-xl border border-border/70 px-3 py-2">
      <summary className="cursor-pointer rounded-sm font-medium text-foreground focus-visible:outline-2 focus-visible:outline-ring">
        逐行核对
        <span className="ml-2 font-normal text-muted-foreground">
          {count
            ? plan.errors.size
              ? "请补全列名"
              : "已选 " + count + " 份"
            : "可选"}
        </span>
      </summary>
      <p className="mb-1 mt-2">
        选出要保留明细的文件。按列名逐行比对，顺序可以改变，重复行数须一致。
      </p>
      {plan.supportsDialogs && (
        <label className="mt-2 flex items-start gap-2 rounded-lg border border-border/60 bg-muted/30 p-2 text-foreground">
          <input
            type="checkbox"
            aria-label="通过系统对话框导入来源表"
            className="mt-1 size-3.5 shrink-0 accent-primary"
            disabled={!plan.canImport}
            checked={dialogs}
            onChange={(event) => onDialogs(event.currentTarget.checked)}
          />
          <span className="min-w-0">
            <span className="block font-medium">导入来源表并另存为</span>
            <span className="mt-0.5 block text-muted-foreground">
              {plan.canImport
                ? "只导入本次已核验的表格。应用需有「导入表格」「另存为」按钮，并显示已导入的文件名。"
                : "如需使用 Windows 文件对话框，请先为下方每份文件填写核对列。"}
            </span>
          </span>
        </label>
      )}
      <div className="divide-y divide-border/60">
        {plan.links.map(({ target, sources }) => {
          const value = choices[target];
          const checked = value !== undefined;
          const invalid = plan.errors.has(target);
          return (
            <div key={target} className="min-w-0 space-y-1.5 py-2">
              <label className="flex min-h-7 cursor-pointer items-start gap-2">
                <input
                  type="checkbox"
                  className="mt-1 size-3.5 shrink-0 cursor-pointer accent-primary"
                  checked={checked}
                  aria-label={"逐行核对 " + target}
                  onChange={(event) => {
                    const updated = { ...choices };
                    if (event.currentTarget.checked) updated[target] = "";
                    else delete updated[target];
                    onChange(updated);
                  }}
                />
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  <bdi className="block font-medium text-foreground">
                    {target}
                  </bdi>
                  <span>
                    取自 <bdi>{sources.join("、")}</bdi>
                  </span>
                </span>
              </label>
              {checked && (
                <div className="space-y-1 pl-5">
                  <Input
                    aria-label={target + " 核对列"}
                    aria-invalid={invalid}
                    value={value}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="列名，用逗号分隔，如 编号，金额"
                    className="h-8 min-w-0 text-xs text-foreground md:text-xs"
                    onChange={(event) =>
                      onChange({
                        ...choices,
                        [target]: event.currentTarget.value,
                      })
                    }
                  />
                  {!invalid && remaining.length > 0 && (
                    <Button
                      type="button"
                      aria-label={`按 ${target} 的列名，同样核对其余 ${remaining.length} 份未选文件`}
                      variant="outline"
                      size="sm"
                      className="h-auto min-h-8 max-w-full whitespace-normal px-2 text-xs"
                      onClick={(event) => {
                        event.currentTarget.parentElement
                          ?.querySelector("input")
                          ?.focus({ preventScroll: true });
                        copyColumns(value);
                      }}
                    >
                      同样核对其余 {remaining.length} 份未选文件
                    </Button>
                  )}
                  {invalid && (
                    <p role="alert" className="text-destructive">
                      填写 1 至 16 个不同的列名，每个最多 64
                      字，不含引号或斜杠。
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </details>
  );
}
