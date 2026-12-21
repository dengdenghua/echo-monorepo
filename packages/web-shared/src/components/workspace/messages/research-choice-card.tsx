import {
  ArrowRightIcon,
  BookOpenIcon,
  FileCheck2Icon,
  Table2Icon,
} from "lucide-react";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { insertHeadingDraft } from "@/core/messages/heading-editor";

import { Button } from "@/components/ui/button";
import {
  activeResearchReceipt,
  checkedResearchMenu,
  type ResearchMenu,
} from "@/core/messages/research-choices";
import {
  dispatchQuickReply,
  dispatchReviewReply,
} from "@/core/messages/quick-reply";
import { ReviewLocale } from "./review-table-controls";
import "./report-review.css";

interface Props {
  thread: string;
  answer: string;
  content: string;
  receipt: unknown;
  children: ReactNode;
}

/** Only a completed turn carrying the matching tool receipt can have actions.
 * An old branch, an unavailable client or a stale receipt keeps the original text. */
export function ResearchChoiceCard(props: Props) {
  if (!activeResearchReceipt(props.receipt, props.thread, props.answer))
    return <>{props.children}</>;
  return (
    <ActiveChoice key={props.answer + "." + props.receipt.key} {...props} />
  );
}

function ActiveChoice({ thread, answer, content, receipt, children }: Props) {
  const [checked, setChecked] = useState<{
    menu: ResearchMenu;
    text: string;
    key: string;
    original?: string;
  } | null>(null);
  const [submitted, setSubmitted] = useState("");
  const [notSent, setNotSent] = useState(false);
  const busy = useRef(false);
  useEffect(() => {
    let current = true;
    setChecked(null);
    if (!activeResearchReceipt(receipt, thread, answer)) return;
    const expire = window.setTimeout(
      () => {
        current = false;
        setChecked(null);
      },
      Math.max(0, receipt.expires - Date.now()),
    );
    void checkedResearchMenu(content, receipt)
      .then((menu) => {
        if (menu && current && activeResearchReceipt(receipt, thread, answer)) {
          setChecked({
            menu,
            text: content,
            key: receipt.key,
            original: receipt.original,
          });
        }
      })
      .catch(() => {
        /* Plain replies work without Web Crypto. */
      });
    return () => {
      current = false;
      window.clearTimeout(expire);
    };
  }, [receipt, thread, answer, content]);
  if (
    !checked ||
    !activeResearchReceipt(receipt, thread, answer) ||
    checked.text !== content ||
    checked.key !== receipt.key ||
    checked.original !== receipt.original
  )
    return <>{children}</>;
  const { source, options, chinese: zh } = checked.menu;
  if (source === "headings") {
    const { edit, title } = checked.menu;
    if (!edit) return <>{children}</>;
    const label = zh ? "请核对两列的含义" : "Check both column names";
    return (
      <section
        aria-label={label}
        className="my-2 w-full min-w-0 max-w-xl rounded-xl border border-border bg-muted/20 p-3 sm:p-4"
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <Table2Icon
            aria-hidden
            className="size-4 shrink-0 text-teal-700 dark:text-teal-300"
          />
          <span className="font-semibold">{label}</span>
          <bdi className="min-w-0 text-xs text-muted-foreground [overflow-wrap:anywhere]">
            {title}
          </bdi>
        </div>
        <p className="mt-1.5 text-sm leading-5 text-muted-foreground">
          {zh
            ? "没找到完全匹配的表，查找已暂停。网页上的这组列名使用了相同的符号和单位。"
            : "Search paused. These columns share the symbols and units you asked for, but the names differ."}
        </p>
        <div className="my-3 grid grid-cols-[minmax(0,3fr)_auto_minmax(0,7fr)] items-baseline gap-x-2 gap-y-2 rounded-lg bg-background/80 p-3 text-sm [overflow-wrap:anywhere]">
          <span className="text-xs text-muted-foreground">
            {zh ? "原请求" : "Requested"}
          </span>
          <span aria-hidden />
          <span className="text-xs text-muted-foreground">
            {zh ? "网页列名" : "On the page"}
          </span>
          {edit.requested.map((name, i) => (
            <Fragment key={name}>
              <bdi>{name}</bdi>
              <ArrowRightIcon
                aria-hidden
                className="size-3.5 self-center text-muted-foreground"
              />
              <bdi className="font-medium text-teal-800 dark:text-teal-200">
                {edit.actual[i]}
              </bdi>
            </Fragment>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p
            role="status"
            className="min-w-0 flex-1 basis-48 text-xs leading-5 text-muted-foreground"
          >
            {submitted
              ? zh
                ? "已填入，核对后请手动发送。"
                : "Draft inserted. Review or edit it before sending."
              : notSent
                ? zh
                  ? "无法填入。请保留已有草稿，等输入框空闲后重试。"
                  : "Editor unavailable. Save any draft and try again with an empty composer."
                : zh
                  ? "仅替换列名，保留原网址、范围和行数。"
                  : "Keep the URL, scope and row count. Only the column names change."}
          </p>
          <Button
            type="button"
            variant="outline"
            className="min-h-10 max-w-full rounded-lg whitespace-normal"
            onClick={(event) => {
              if (!event.nativeEvent.isTrusted) return;
              if (!activeResearchReceipt(receipt, thread, answer)) return;
              const inserted = insertHeadingDraft(
                thread,
                edit.draft,
                event.nativeEvent,
              );
              setSubmitted(inserted ? "draft" : "");
              setNotSent(!inserted);
            }}
          >
            {zh ? "填入新问题" : "Insert revised question"}
          </Button>
        </div>
      </section>
    );
  }
  if (source === "review") {
    const confirm = options[0];
    if (!confirm) return <>{children}</>;
    return (
      <>
        <ReviewLocale.Provider value={zh ? "zh" : "en"}>
          <div className="echo-report-preview min-w-0 max-w-full">
            {children}
          </div>
        </ReviewLocale.Provider>
        <section
          aria-label={zh ? "生成文件前确认" : "File creation approval"}
          className="my-3 flex w-full min-w-0 max-w-2xl flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-700/20 bg-teal-600/[0.04] p-3 dark:border-teal-300/20 dark:bg-teal-300/[0.05] sm:p-4"
        >
          <div className="min-w-0 flex-1 basis-64">
            <p role="status" className="text-sm font-medium leading-5">
              {submitted
                ? zh
                  ? "已发送确认"
                  : "Confirmation sent"
                : zh
                  ? "按上方计划生成文件"
                  : "Create files as shown above"}
            </p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {zh
                ? "将重新核对来源。数据有变时会暂停写入。"
                : "Sources will be rechecked. Writing stops if the data changes."}
            </p>
            {notSent && !submitted && (
              <p
                role="alert"
                className="mt-1 text-xs font-medium text-amber-800 dark:text-amber-200"
              >
                {zh
                  ? "确认未发送。请检查会话连接后再次点击。"
                  : "Confirmation wasn't sent. Check the connection and click again."}
              </p>
            )}
          </div>
          <Button
            type="button"
            data-report-confirm
            disabled={!!submitted}
            className="h-auto min-h-11 max-w-full grow gap-2 whitespace-normal rounded-lg bg-teal-800 px-4 py-2.5 text-white hover:bg-teal-900 focus-visible:ring-2 focus-visible:ring-teal-600 dark:bg-teal-300 dark:text-teal-950 dark:hover:bg-teal-200 sm:grow-0"
            onClick={(event) => {
              if (
                busy.current ||
                !event.nativeEvent.isTrusted ||
                !activeResearchReceipt(receipt, thread, answer)
              )
                return;
              busy.current = true;
              if (
                dispatchReviewReply(
                  {
                    threadId: thread,
                    researchAnswer: answer,
                    researchMenu: receipt.key,
                    text: confirm.reply,
                  },
                  content,
                  event.nativeEvent,
                )
              ) {
                setSubmitted(confirm.title);
              } else {
                // A reconnect must never send an approval automatically.
                busy.current = false;
                setNotSent(true);
              }
            }}
          >
            <FileCheck2Icon aria-hidden className="size-4 shrink-0" />
            <span>
              {submitted ? (zh ? "已确认" : "Confirmed") : confirm.title}
            </span>
          </Button>
        </section>
      </>
    );
  }
  const reading = source === "reading";
  const Icon = reading ? BookOpenIcon : Table2Icon;
  const site =
    source === "A" || source === "B"
      ? zh
        ? "来源 " + source
        : "Source " + source
      : "";
  const heading = reading
    ? zh
      ? "选择要核对的条目"
      : "Choose an index entry"
    : zh
      ? "选择表格"
      : "Choose a table";
  const note = zh ? "点选即发送所选标题。" : "Tap a title to reply.";
  const action = zh ? "选择并继续" : "Select and continue";
  return (
    <section
      aria-label={[site, heading].filter(Boolean).join(" · ")}
      className="my-2 w-full min-w-0 max-w-xl rounded-xl border border-border bg-muted/20 p-3 sm:p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Icon
          aria-hidden
          className="size-4 shrink-0 text-teal-700 dark:text-teal-300"
        />
        {site && (
          <span className="rounded bg-teal-700/10 px-1.5 py-0.5 text-xs font-medium text-teal-800 dark:bg-teal-300/10 dark:text-teal-200">
            {site}
          </span>
        )}
        <span className="text-sm font-semibold">{heading}</span>
        <span className="ml-auto text-xs text-muted-foreground">
          {zh ? "30 分钟内有效" : "Valid for 30 minutes"}
        </span>
      </div>
      <p className="mt-1.5 text-xs leading-5 text-muted-foreground">
        {note}{" "}
        {receipt.office
          ? zh
            ? "继续原文件任务，保留原有确认设置。"
            : "The original file task and its confirmation settings still apply."
          : zh
            ? "Echo 会重新核对来源。"
            : "I’ll recheck the source."}
      </p>
      <div className="mt-3 grid min-w-0 gap-2">
        {options.map(({ title, reply }) => (
          <Button
            type="button"
            key={title}
            aria-label={[action, site, title].filter(Boolean).join(" · ")}
            variant="outline"
            disabled={!!submitted}
            className="h-auto min-h-11 w-full min-w-0 justify-between gap-3 whitespace-normal rounded-lg bg-background/70 px-3 py-2.5 text-left font-medium leading-5 hover:border-teal-600/50 focus-visible:ring-2 focus-visible:ring-teal-600"
            onClick={() => {
              if (
                busy.current ||
                !activeResearchReceipt(receipt, thread, answer)
              )
                return;
              busy.current = true;
              if (
                dispatchQuickReply({
                  text: reply,
                  threadId: thread,
                  researchAnswer: answer,
                  researchMenu: receipt.key,
                })
              ) {
                setSubmitted(title);
              } else {
                setChecked(null);
              }
            }}
          >
            <span className="min-w-0 [overflow-wrap:anywhere]">{title}</span>
            <ArrowRightIcon
              aria-hidden
              className="size-4 shrink-0 text-muted-foreground"
            />
          </Button>
        ))}
      </div>
      {submitted && (
        <p
          role="status"
          className="mt-2 text-xs text-muted-foreground [overflow-wrap:anywhere]"
        >
          {zh ? "已选择 " : "Selected "}
          {submitted}
        </p>
      )}
    </section>
  );
}
