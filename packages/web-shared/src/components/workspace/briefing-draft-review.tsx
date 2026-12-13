import { useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  useAssistantDuties,
  useResolveBriefing,
  type AssistantBriefingItem,
} from "@/core/assistant/control";
import { useAssistantScope } from "@/core/assistant/scope";
import { useI18n } from "@/core/i18n/hooks";
import { normalizeLocale } from "@/core/i18n/locale";

const copy = {
  "zh-CN": {
    edit: "审核草稿",
    from: "发件账号",
    to: "收件人",
    subject: "主题",
    body: "正文",
    cancel: "取消",
    send: "批准并发送",
    busy: "正在读取草稿…",
    unavailable: "无法核实这份待发草稿。请刷新简报。",
    failed: "未能确认邮件已发送，请检查发件箱。",
    sent: "邮件已发送",
  },
  "en-US": {
    edit: "Review draft",
    from: "Sending account",
    to: "To",
    subject: "Subject",
    body: "Message",
    cancel: "Cancel",
    send: "Approve and send",
    busy: "Loading draft…",
    unavailable: "Could not verify this pending draft. Refresh the briefing.",
    failed: "Delivery is unconfirmed. Check your outbox.",
    sent: "Email sent",
  },
  "ja-JP": {
    edit: "下書きを確認",
    from: "送信アカウント",
    to: "宛先",
    subject: "件名",
    body: "本文",
    cancel: "キャンセル",
    send: "承認して送信",
    busy: "下書きを読み込み中…",
    unavailable: "下書きを確認できません。更新してください。",
    failed: "送信を確認できません。送信トレイを確認してください。",
    sent: "送信しました",
  },
  "ko-KR": {
    edit: "초안 검토",
    from: "발신 계정",
    to: "받는 사람",
    subject: "제목",
    body: "내용",
    cancel: "취소",
    send: "승인 후 보내기",
    busy: "초안 불러오는 중…",
    unavailable: "초안을 확인할 수 없습니다. 브리핑을 새로고침하세요.",
    failed: "전송 여부를 확인할 수 없습니다. 보낸 편지함을 확인하세요.",
    sent: "메일을 보냈습니다",
  },
};

export function BriefingDraftReview({ itemId }: { itemId: string }) {
  const { queryKey } = useAssistantScope("assistant-duties");
  return (
    <ReviewDialog key={JSON.stringify([queryKey, itemId])} itemId={itemId} />
  );
}

function ReviewDialog({ itemId }: { itemId: string }) {
  const { locale } = useI18n();
  const c = copy[normalizeLocale(locale)];
  const [open, setOpen] = useState(false);
  const duties = useAssistantDuties(open);
  const draft = duties.data?.briefing_items.find(
    (item) =>
      item.id === itemId &&
      item.kind === "email_draft" &&
      item.status === "unread",
  );
  const verified =
    !duties.isError &&
    draft?.action_payload &&
    typeof draft.action_payload.account_id === "string" &&
    draft.action_payload.account_id.trim();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="min-h-9 px-2.5 text-xs"
        >
          {c.edit}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] min-w-0 overflow-y-auto">
        <DialogTitle>{c.edit}</DialogTitle>
        <DialogDescription className="break-words">
          {duties.isLoading ? c.busy : verified ? draft.title : c.unavailable}
        </DialogDescription>
        {verified && draft ? (
          <DraftEditor
            key={JSON.stringify(draft.action_payload)}
            draft={draft}
            checking={duties.isFetching}
            close={() => setOpen(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function DraftEditor({
  draft,
  checking,
  close,
}: {
  draft: AssistantBriefingItem;
  checking: boolean;
  close: () => void;
}) {
  const { locale } = useI18n();
  const c = copy[normalizeLocale(locale)];
  const payload = draft.action_payload ?? {};
  const [to, setTo] = useState(String(payload.to ?? ""));
  const [subject, setSubject] = useState(String(payload.subject ?? ""));
  const [body, setBody] = useState(String(payload.body ?? ""));
  const resolve = useResolveBriefing();
  const submitted = useRef(false);
  const [attempted, setAttempted] = useState(false);
  const canSend =
    !checking && !attempted && to.trim() && subject.trim() && body.trim();

  async function send() {
    if (submitted.current || !canSend) return;
    submitted.current = true;
    setAttempted(true);
    try {
      const result = await resolve.mutateAsync({
        itemId: draft.id,
        status: "approved",
        send_now: true,
        draft_override: {
          account_id: payload.account_id,
          to: to.trim(),
          subject,
          body,
        },
      });
      if (result.item.execution_result?.sent === true || result.already_sent) {
        toast.success(c.sent);
      } else {
        toast.error(c.failed);
      }
      close();
    } catch {
      // A lost reply can follow a successful send. Require a fresh review.
      toast.error(c.failed);
    }
  }

  return (
    <div className="grid min-w-0 gap-3 text-sm">
      <p className="break-all text-xs text-muted-foreground">
        {c.from} · {String(payload.account_id)}
      </p>
      <label className="grid min-w-0 gap-1">
        {c.to}
        <Input
          value={to}
          disabled={attempted}
          onChange={(e) => setTo(e.target.value)}
        />
      </label>
      <label className="grid min-w-0 gap-1">
        {c.subject}
        <Input
          value={subject}
          disabled={attempted}
          onChange={(e) => setSubject(e.target.value)}
        />
      </label>
      <label className="grid min-w-0 gap-1">
        {c.body}
        <Textarea
          className="min-h-32 max-h-[36dvh]"
          value={body}
          disabled={attempted}
          onChange={(e) => setBody(e.target.value)}
        />
      </label>
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="outline" onClick={close}>
          {c.cancel}
        </Button>
        <Button type="button" disabled={!canSend} onClick={() => void send()}>
          {c.send}
        </Button>
      </div>
    </div>
  );
}
