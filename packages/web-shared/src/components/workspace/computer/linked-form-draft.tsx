import { useLayoutEffect, useRef, useState } from "react";
import { ArrowLeftIcon, CheckIcon, PlusIcon, XIcon } from "lucide-react";

import { Button } from "@/components/ui/button";

type Row = {
  id: number;
  label: string;
  value: string;
  kind: "text" | "checked" | "unchecked";
};
const blank = (id: number): Row => ({ id, label: "", value: "", kind: "text" });
const control =
  "h-9 w-full min-w-0 rounded-lg border border-border bg-background px-2.5 text-sm font-normal text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/25";
const labelClass =
  "flex min-w-0 flex-col gap-1.5 text-xs font-medium text-foreground";
const autoStatus = 'output, [role="status"], [role="alert"]';
const unsafe = /[\p{C}\p{Zl}\p{Zp}]/u;
const privateField =
  /密码|口令|验证码|银行卡|信用卡|安全码|支付|转账|付款|下单|购[买入]|password|passcode|one[- ]?time|verification code|card number|pay(?:ment)?\b|purchase|place order|checkout|\b(?:otp|cvv|cvc)\b/iu;

function publicUrl(raw: string) {
  if (!/^https:\/\//iu.test(raw) || /[\s\\]/u.test(raw) || raw.length > 2048)
    return false;
  try {
    const u = new URL(raw);
    return (
      !u.username &&
      !u.password &&
      !/^(?:localhost|127\..*|0\.0\.0\.0|\[::1\])$/i.test(u.hostname)
    );
  } catch {
    return false;
  }
}

export function LinkedFormDraft({
  zh,
  initial,
  close,
}: {
  zh: boolean;
  initial: string;
  close: (value?: string) => void;
}) {
  const copy = (cn: string, en: string) => (zh ? cn : en);
  // Never import a pasted field map, a submit button, or a previous grant.
  const [url, setUrl] = useState(() =>
    publicUrl(initial.trim()) ? initial.trim() : "",
  );
  const [rows, setRows] = useState<Row[]>(() => [blank(1), blank(2)]);
  const next = useRef(3);
  const [submit, setSubmit] = useState("");
  const [download, setDownload] = useState(false);
  const [status, setStatus] = useState("");
  const [file, setFile] = useState("");
  const [columns, setColumns] = useState("");
  const [reviewing, setReviewing] = useState(false);
  const summary = useRef<HTMLDListElement>(null);
  useLayoutEffect(() => {
    if (reviewing) summary.current?.focus();
  }, [reviewing]);
  const [consent, setConsent] = useState(false);
  const update = (id: number, patch: Partial<Row>) =>
    setRows((old) =>
      old.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
  const headings = columns.split(/[,，]/u).map((k) => k.trim());
  const names = rows.map((r) => r.label.trim().replace(/\s+/gu, " "));
  const values = rows.map((r) =>
    r.kind === "text" ? r.value : r.kind === "checked",
  );
  const expected = download
    ? { kind: "file", path: file, columns: headings, min_rows: 1 }
    : { kind: "text", selector: autoStatus, equals: status };
  const fields = Object.fromEntries(rows.map((r, i) => [r.label, values[i]]));
  const body = JSON.stringify({ url, fields, submit, expected }, null, 2);
  const header = copy(
    "在浏览器中按依赖填写以下表单，只提交一次。",
    "Fill this form in dependency order in the browser and submit once.",
  );
  const job = header + "\n" + body;
  const all = [
    ...rows.map((r) => r.label),
    submit,
    ...(download ? [file, ...headings] : [status]),
    ...rows.filter((r) => r.kind === "text").map((r) => r.value),
  ];
  function problem() {
    if ([...names, submit].some((n) => privateField.test(n)))
      return copy(
        "登录、付款或验证码请本人操作。",
        "Handle sign-in, payments and verification codes yourself.",
      );
    if (url && !publicUrl(url))
      return copy(
        "请使用公开的 HTTPS 网址，不含账户信息。",
        "Enter a public HTTPS address without credentials.",
      );
    if (new Set(names.filter(Boolean)).size !== names.filter(Boolean).length)
      return copy(
        "字段名重复，请按页面上的唯一名称填写。",
        "Give each field its unique label on the page.",
      );
    if (
      rows.some(
        (r) =>
          r.label &&
          ["__proto__", "prototype", "constructor"].includes(r.label),
      )
    )
      return copy(
        "此字段名无法安全写入计划。",
        "This name cannot be used in a form plan.",
      );
    if (all.some((v) => unsafe.test(v) || v !== v.trim()))
      return copy(
        "请移除首尾空格和不可见字符。",
        "Remove surrounding spaces or invisible characters.",
      );
    if (download && file && !/^[\p{L}\p{N} _-]{1,80}\.(csv|tsv)$/iu.test(file))
      return copy(
        "只填新的 CSV 或 TSV 文件名，不要写路径。",
        "Use a new CSV or TSV filename without a path.",
      );
    if (
      download &&
      (headings.length > 128 || new Set(headings).size !== headings.length)
    )
      return copy(
        "请填写不重复的列名，最多 128 列。",
        "Use up to 128 distinct column names.",
      );
    if (!url || all.some((v) => !v))
      return copy(
        "请填完整网址、字段、按钮和回执。",
        "Enter the URL, fields, button and receipt.",
      );
    return "";
  }
  const issue = problem();
  return (
    <div className="grid min-w-0 gap-4">
      {reviewing ? (
        <>
          <dl
            ref={summary}
            tabIndex={-1}
            aria-label={copy("填表内容", "Review form")}
            className="grid outline-none min-w-0 gap-2 text-sm [overflow-wrap:anywhere]"
          >
            <div className="min-w-0 rounded-xl bg-muted/50 p-3">
              <dt className="text-xs text-muted-foreground">
                {copy("仅在这个页面填写", "Requested page")}
              </dt>
              <dd className="mt-1 font-medium" dir="ltr">
                {url}
              </dd>
            </div>
            <div className="min-w-0 divide-y divide-border rounded-xl border border-border px-3">
              {rows.map((r, i) => (
                <div key={r.id} className="grid min-w-0 grid-cols-2 gap-2 py-2">
                  <dt className="text-muted-foreground">
                    <bdi>{r.label}</bdi>
                  </dt>
                  <dd className="text-end font-medium">
                    <bdi>
                      {r.kind === "text"
                        ? values[i]
                        : r.kind === "checked"
                          ? copy("勾选", "Checked")
                          : copy("不勾选", "Unchecked")}
                    </bdi>
                  </dd>
                </div>
              ))}
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">
                {copy("提交按钮", "Button")}
              </dt>
              <dd className="mt-1 font-medium">
                <bdi>{submit}</bdi>
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">
                {download
                  ? copy(
                      "下载并核对至少 1 行",
                      "Download and check at least 1 row",
                    )
                  : copy("预期的新提示", "New confirmation text")}
              </dt>
              <dd className="mt-1">
                <bdi>
                  {download ? file + " · " + headings.join(" / ") : status}
                </bdi>
              </dd>
            </div>
          </dl>
          <label className="flex cursor-pointer items-start gap-2 rounded-xl bg-muted/40 p-3 text-sm">
            <input
              className="mt-0.5 size-4 shrink-0 accent-primary dark:[color-scheme:dark]"
              type="checkbox"
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />
            {copy(
              "发送后，允许 Echo 自行安排填写顺序，按以上内容提交一次。",
              "When I send, let Echo choose the field order and submit these values once.",
            )}
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setReviewing(false);
                setConsent(false);
              }}
            >
              <ArrowLeftIcon aria-hidden="true" />
              {copy("修改", "Edit")}
            </Button>
            <Button
              type="button"
              disabled={!consent || !!issue}
              onClick={() => close(job)}
            >
              <CheckIcon aria-hidden="true" />
              {copy("放入输入框", "Insert draft")}
            </Button>
          </div>
        </>
      ) : (
        <>
          <label className={labelClass}>
            {copy("表单网址", "Form URL")}
            <input
              className={control}
              autoComplete="off"
              spellCheck={false}
              type="url"
              dir="ltr"
              maxLength={2048}
              placeholder="https://…"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </label>
          <fieldset className="grid min-w-0 gap-2">
            <legend className="mb-2 text-xs font-medium">
              {copy("页面字段", "Page fields")}{" "}
              <span className="text-muted-foreground">{rows.length} / 7</span>
            </legend>
            {rows.map((r, i) => (
              <div
                key={r.id}
                className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-2 rounded-xl border border-border bg-muted/25 p-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.8fr)_auto]"
              >
                <input
                  className={control}
                  autoComplete="off"
                  aria-label={copy("字段名", "Label") + " " + (i + 1)}
                  placeholder={copy("页面上的字段名", "Label on page")}
                  maxLength={500}
                  value={r.label}
                  onChange={(e) => update(r.id, { label: e.target.value })}
                />
                <div className="col-span-2 flex min-w-0 gap-2 sm:col-span-1">
                  <select
                    aria-label={copy("填写方式", "Input type") + " " + (i + 1)}
                    className={control + " max-w-28 shrink-0 px-1"}
                    value={r.kind}
                    onChange={(e) => {
                      const kind = e.currentTarget.value;
                      if (kind === "text" || kind === "checked" || kind === "unchecked") {
                        update(r.id, { kind, value: "" });
                      }
                    }}
                  >
                    <option value="text">
                      {copy("填写或选择", "Enter / select")}
                    </option>
                    <option value="checked">{copy("勾选", "Check")}</option>
                    <option value="unchecked">
                      {copy("不勾选", "Uncheck")}
                    </option>
                  </select>
                  {r.kind === "text" && (
                    <input
                      className={control}
                      autoComplete="off"
                      aria-label={copy("字段值", "Value") + " " + (i + 1)}
                      placeholder={copy("原文或选项名", "Exact value")}
                      maxLength={4096}
                      value={r.value}
                      onChange={(e) => update(r.id, { value: e.target.value })}
                    />
                  )}
                </div>
                <button
                  type="button"
                  className="col-start-2 row-start-1 grid size-9 sm:col-start-3 place-items-center rounded-lg text-muted-foreground hover:bg-muted disabled:opacity-30"
                  disabled={rows.length === 1}
                  aria-label={copy("移除字段", "Remove field") + " " + (i + 1)}
                  onClick={() =>
                    setRows((old) => old.filter((item) => item.id !== r.id))
                  }
                >
                  <XIcon className="size-4" aria-hidden="true" />
                </button>
              </div>
            ))}
            {rows.length < 7 && (
              <Button
                type="button"
                variant="outline"
                className="w-full"
                onClick={() => {
                  const row = blank(next.current++);
                  setRows((old) => [...old, row]);
                }}
              >
                <PlusIcon aria-hidden="true" />
                {copy("添加字段", "Add field")}
              </Button>
            )}
          </fieldset>
          <label className={labelClass}>
            {copy("提交按钮原名", "Submit button label")}
            <input
              className={control}
              autoComplete="off"
              maxLength={500}
              value={submit}
              placeholder={copy("如 查询", "e.g. Search")}
              onChange={(e) => setSubmit(e.target.value)}
            />
          </label>
          <label className={labelClass}>
            {copy("如何确认结果", "Receipt")}
            <select
              aria-label={copy("如何确认结果", "Receipt")}
              className={control}
              value={download ? "file" : "text"}
              onChange={(e) => setDownload(e.target.value === "file")}
            >
              <option value="text">
                {copy("页面出现新的状态提示", "New page status")}
              </option>
              <option value="file">
                {copy("下载 CSV 或 TSV 表格", "CSV or TSV download")}
              </option>
            </select>
          </label>
          {download ? (
            <div className="grid min-w-0 gap-2">
              <label className={labelClass}>
                {copy("新文件名", "New filename")}
                <input
                  className={control}
                  value={file}
                  placeholder="results.csv"
                  maxLength={84}
                  onChange={(e) => setFile(e.target.value)}
                />
              </label>
              <label className={labelClass}>
                {copy(
                  "完整列名，按顺序用逗号分隔",
                  "All columns in order, comma-separated",
                )}
                <input
                  className={control}
                  value={columns}
                  maxLength={2000}
                  onChange={(e) => setColumns(e.target.value)}
                />
              </label>
            </div>
          ) : (
            <label className={labelClass}>
              {copy("预期提示原文", "Expected message")}
              <input
                className={control}
                aria-label={copy("预期提示原文", "Expected message")}
                value={status}
                maxLength={1000}
                autoComplete="off"
                onChange={(e) => setStatus(e.target.value)}
              />
              <span className="font-normal text-muted-foreground">
                {copy(
                  "页面需有唯一的状态提示区。",
                  "The page must have a single status area.",
                )}
              </span>
            </label>
          )}
          <p
            role="status"
            className="text-xs leading-relaxed text-muted-foreground"
          >
            {issue ||
              copy(
                "请核对大小写、数字和选项原文。",
                "Check capitalization, numbers and option labels.",
              )}
          </p>
          <div className="flex flex-wrap justify-between gap-2">
            <Button type="button" variant="ghost" onClick={() => close()}>
              {copy("取消", "Cancel")}
            </Button>
            <Button
              type="button"
              disabled={!!issue}
              onClick={() => setReviewing(true)}
            >
              {copy("核对填写内容", "Review form")}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
