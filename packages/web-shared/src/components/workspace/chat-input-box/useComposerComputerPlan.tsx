import {
  lazy,
  Suspense,
  useLayoutEffect,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useI18n } from "@/core/i18n/hooks";

const ResearchGoalDraft = lazy(() =>
  import("@/components/workspace/computer/research-goal-draft").then(
    ({ ResearchGoalDraft }) => ({ default: ResearchGoalDraft }),
  ),
);

const DesktopGoalDraft = lazy(() =>
  import("@/app/workspace/computer/desktop-file-plan").then(
    ({ DesktopGoalDraft }) => ({ default: DesktopGoalDraft }),
  ),
);

const LinkedFormDraft = lazy(() =>
  import("@/components/workspace/computer/linked-form-draft").then(
    ({ LinkedFormDraft }) => ({ default: LinkedFormDraft }),
  ),
);

export type ComputerPlanKind = "research" | "desktop" | "form";
interface Review {
  kind: ComputerPlanKind;
  scope: string;
  original: string;
  inserted?: string;
}

export function useComposerComputerPlan({
  enabled,
  scope,
  draft,
  setDraft,
  textareaRef,
}: {
  enabled: boolean;
  scope: string;
  draft: string;
  setDraft: Dispatch<SetStateAction<string>>;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const { locale } = useI18n();
  const zh = locale === "zh-CN";
  const [review, setReview] = useState<Review | null>(null);
  // Never carry a pending model reply or undo into another actor, thread
  // or locally edited draft. No second copy is saved in browser storage.
  const current =
    enabled &&
    review?.scope === scope &&
    draft === (review.inserted ?? review.original);
  useLayoutEffect(() => {
    if (review && !current) setReview(null);
  }, [review, current]);

  function apply(text?: string) {
    if (!review || !current || !text) {
      setReview(null);
      return;
    }
    setDraft((value) => (value === review.original ? text : value));
    setReview(
      review.original && review.original !== text
        ? { ...review, inserted: text }
        : null,
    );
  }

  const open = enabled
    ? (kind: ComputerPlanKind) => setReview({ scope, original: draft, kind })
    : undefined;
  if (!current || !review) return { open, content: null };
  const desktop = review.kind === "desktop";
  const form = review.kind === "form";
  if (review.inserted) {
    return {
      open,
      content: (
        <div className="flex items-center justify-between gap-2 px-1 pb-1 text-xs text-muted-foreground">
          <span role="status">
            {form
              ? zh
                ? "已填入表单计划，尚未发送"
                : "Form draft inserted, not sent"
              : desktop
                ? "已填入文件计划，尚未发送"
                : "已填入调研计划，尚未发送"}
          </span>
          <button
            type="button"
            className="rounded-md px-2 py-1 font-medium text-foreground hover:bg-muted"
            onClick={() => {
              setDraft((value) =>
                value === review.inserted ? review.original : value,
              );
              setReview(null);
              textareaRef.current?.focus();
            }}
          >
            {form && !zh ? "Restore draft" : "恢复原文"}
          </button>
        </div>
      ),
    };
  }

  return {
    open,
    content: (
      <Dialog
        open
        onOpenChange={(next) => {
          if (!next) setReview(null);
        }}
      >
        <DialogContent
          className={
            desktop || form
              ? "max-h-[88dvh] min-w-0 overflow-y-auto sm:max-w-xl"
              : "max-h-[88dvh] min-w-0 overflow-y-auto sm:max-w-lg"
          }
          onKeyDown={(event) => {
            if (event.key === "Enter") event.stopPropagation();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            textareaRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {form
                ? zh
                  ? "联动填表"
                  : "Plan form entry"
                : desktop
                  ? "拟文件计划"
                  : "拟调研计划"}
            </DialogTitle>
            <DialogDescription>
              {form
                ? zh
                  ? "仅用于公开页面。表单内容会进入对话草稿，请勿填写密码、支付信息或验证码。核对后再手动发送。"
                  : "Public pages only. Values go into your chat draft. Keep passwords, payment details and verification codes out. Review before sending."
                : desktop
                  ? "先核对文件和依赖，再指定应用窗口。放入输入框后仍需手动发送。"
                  : "填写公开网址和问题。计划可以放回输入框，确认后再发送。"}
            </DialogDescription>
          </DialogHeader>
          <Suspense fallback={<span role="status">正在打开计划面板…</span>}>
            {form ? (
              <LinkedFormDraft
                zh={zh}
                initial={review.original}
                close={apply}
              />
            ) : desktop ? (
              <DesktopGoalDraft
                composer
                initial={review.original}
                close={apply}
              />
            ) : (
              <ResearchGoalDraft
                composer
                initial={review.original}
                close={apply}
              />
            )}
          </Suspense>
        </DialogContent>
      </Dialog>
    ),
  };
}
