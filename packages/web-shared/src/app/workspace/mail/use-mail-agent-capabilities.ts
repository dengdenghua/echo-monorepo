import { useEffect, useRef } from "react";

import type {
  MailAccount,
  MailDraft,
  MailMessage,
} from "@/core/mailbox/api";
import { registerPageAgentCapability } from "@/core/page-agent-bridge";
import { isBoolean, isNumber, isString } from "@/core/utils/guards";

type MailFolder = "inbox" | "sent" | "drafts";

export interface MailAgentBridgeState {
  accounts: readonly MailAccount[];
  accountId: string;
  folder: MailFolder;
  visibleMessages: readonly MailMessage[];
  selected: MailMessage | null;
  detail: MailMessage | null;
  draft: MailDraft | null;
  changeFolder: (next: MailFolder, account?: string) => void;
  setQuery: (next: string) => void;
  setUnread: (next: boolean) => void;
  triggerRefresh: () => void;
  selectMessage: (message: MailMessage | null) => void;
  assistSummary: () => Promise<void>;
  openDraftWithValues: (values: {
    to?: string;
    subject?: string;
    body?: string;
    replyTo?: MailMessage | null;
    instruction?: string;
  }) => void;
  saveDraft: () => Promise<void>;
  sendDraft: () => Promise<void>;
}

function isMailFolder(value: unknown): value is MailFolder {
  return value === "inbox" || value === "sent" || value === "drafts";
}

export function useMailAgentCapabilities(state: MailAgentBridgeState): void {
  const ref = useRef(state);
  ref.current = state;

  useEffect(() => {
    const cleanups: Array<() => void> = [];

    cleanups.push(
      registerPageAgentCapability({
        id: "mail.switchFolder",
        label: "切换邮箱文件夹",
        description:
          "切换邮箱到收件箱(inbox)、已发送(sent)或草稿箱(drafts)，可选指定 accountId",
        risk: "low",
        riskReasons: [],
        requiresConfirmation: false,
        inputSchema: { folder: "inbox | sent | drafts", accountId: "string?" },
        run: (input) => {
          const folder = isMailFolder(input?.folder) ? input.folder : "inbox";
          const accountId = isString(input?.accountId)
            ? input.accountId
            : undefined;
          ref.current.changeFolder(folder, accountId);
          return { ok: true, folder, accountId: accountId ?? "" };
        },
      }),
    );

    cleanups.push(
      registerPageAgentCapability({
        id: "mail.filterMessages",
        label: "筛选或搜索邮件",
        description: "按关键词 query 搜索邮件主题/发件人，或切换仅看未读 unreadOnly",
        risk: "low",
        riskReasons: [],
        requiresConfirmation: false,
        inputSchema: { query: "string?", unreadOnly: "boolean?" },
        run: (input) => {
          if (typeof input?.query === "string") {
            ref.current.setQuery(input.query);
          }
          if (isBoolean(input?.unreadOnly)) {
            ref.current.setUnread(input.unreadOnly);
          }
          return {
            ok: true,
            query: typeof input?.query === "string" ? input.query : undefined,
            unreadOnly: isBoolean(input?.unreadOnly)
              ? input.unreadOnly
              : undefined,
          };
        },
      }),
    );

    cleanups.push(
      registerPageAgentCapability({
        id: "mail.refresh",
        label: "刷新邮件列表",
        description: "重新同步并刷新当前邮箱列表",
        risk: "low",
        riskReasons: [],
        requiresConfirmation: false,
        run: () => {
          ref.current.triggerRefresh();
          return { ok: true, refreshed: true };
        },
      }),
    );

    cleanups.push(
      registerPageAgentCapability({
        id: "mail.selectMessage",
        label: "打开并阅读邮件",
        description:
          "在当前可见邮件中按索引 index(从0起)或主题/发件人关键词打开一封邮件",
        risk: "low",
        riskReasons: [],
        requiresConfirmation: false,
        inputSchema: {
          index: "number?",
          subjectIncludes: "string?",
          senderIncludes: "string?",
        },
        run: (input) => {
          const list = ref.current.visibleMessages;
          if (!list.length) {
            return { ok: false, error: "当前邮件列表为空" };
          }
          let target: MailMessage | undefined;
          const subjectNeedle = isString(input?.subjectIncludes)
            ? input.subjectIncludes.trim().toLowerCase()
            : "";
          const senderNeedle = isString(input?.senderIncludes)
            ? input.senderIncludes.trim().toLowerCase()
            : "";

          if (subjectNeedle || senderNeedle) {
            target = list.find((msg) => {
              const subjectMatch = subjectNeedle
                ? msg.subject.toLowerCase().includes(subjectNeedle)
                : true;
              const senderMatch = senderNeedle
                ? msg.sender.toLowerCase().includes(senderNeedle)
                : true;
              return subjectMatch && senderMatch;
            });
          } else if (isNumber(input?.index)) {
            const clamped = Math.max(
              0,
              Math.min(list.length - 1, Math.trunc(input.index)),
            );
            target = list[clamped];
          } else {
            target = list[0];
          }

          if (!target) {
            return { ok: false, error: "没有找到匹配的邮件" };
          }
          ref.current.selectMessage(target);
          return {
            ok: true,
            selected: {
              id: target.id,
              subject: target.subject,
              sender: target.sender,
              date: target.date,
            },
          };
        },
      }),
    );

    cleanups.push(
      registerPageAgentCapability({
        id: "mail.summarizeCurrent",
        label: "AI 总结当前邮件",
        description: "对当前已打开阅读的邮件触发 ECHO AI 摘要分析",
        risk: "low",
        riskReasons: [],
        requiresConfirmation: false,
        run: async () => {
          const current = ref.current.detail ?? ref.current.selected;
          if (!current) {
            return { ok: false, error: "请先选择一封要总结的邮件" };
          }
          await ref.current.assistSummary();
          return {
            ok: true,
            subject: current.subject,
            sender: current.sender,
          };
        },
      }),
    );

    cleanups.push(
      registerPageAgentCapability({
        id: "mail.composeDraft",
        label: "起草邮件或回复草稿",
        description:
          "打开写邮件/回复弹窗并预填收件人(to)、主题(subject)与正文(body)供用户审核，绝不自动发送",
        risk: "low",
        riskReasons: [],
        requiresConfirmation: false,
        inputSchema: {
          to: "string?",
          subject: "string?",
          body: "string?",
          replyToCurrent: "boolean?",
          instruction: "string?",
        },
        run: (input) => {
          if (!ref.current.accounts.length) {
            return { ok: false, error: "尚未连接任何邮箱账户" };
          }
          const replySource =
            input?.replyToCurrent === true
              ? (ref.current.detail ?? ref.current.selected)
              : null;
          ref.current.openDraftWithValues({
            to: isString(input?.to) ? input.to : undefined,
            subject: isString(input?.subject) ? input.subject : undefined,
            body: typeof input?.body === "string" ? input.body : undefined,
            replyTo: replySource,
            instruction: isString(input?.instruction)
              ? input.instruction
              : undefined,
          });
          return { ok: true, draftOpened: true };
        },
      }),
    );

    cleanups.push(
      registerPageAgentCapability({
        id: "mail.saveDraft",
        label: "保存当前邮件草稿",
        description: "保存当前编辑中的邮件草稿到 ECHO AI",
        risk: "medium",
        riskReasons: ["save"],
        requiresConfirmation: false,
        run: async () => {
          if (!ref.current.draft) {
            return { ok: false, error: "当前没有打开的草稿" };
          }
          await ref.current.saveDraft();
          return { ok: true, saved: true };
        },
      }),
    );

    cleanups.push(
      registerPageAgentCapability({
        id: "mail.sendDraft",
        label: "发送当前邮件",
        description: "发送当前草稿中的邮件（高风险外部发送动作，需用户确认）",
        risk: "high",
        riskReasons: ["send"],
        requiresConfirmation: true,
        run: async () => {
          if (!ref.current.draft) {
            return { ok: false, error: "当前没有可发送的草稿" };
          }
          await ref.current.sendDraft();
          return { ok: true, sent: true };
        },
      }),
    );

    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, []);
}
