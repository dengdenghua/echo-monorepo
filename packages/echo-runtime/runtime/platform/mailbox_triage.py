"""Mailbox inbound triage into draft-for-approval assistant briefings.

Scores unread/incoming messages deterministically and creates ``email_draft`` or
``briefing`` items inside :class:`AssistantDutyStore`. Strictly draft-only:
never calls SMTP send automatically.
"""

from __future__ import annotations

import hashlib
import re
from typing import Any

from runtime.platform.assistant_duties import AssistantDutyStore

_URGENT_RE = re.compile(
    r"\b(?:urgent|asap|action\s+required|deadline|invoice|overdue|security|incident)\b|"
    r"紧急|加急|截止|逾期|发票|账单|异常|请回复|请确认|审批",
    re.IGNORECASE,
)
_NO_REPLY_RE = re.compile(
    r"\b(?:no[-_.]?reply|noreply|do[-_.]?not[-_.]?reply|notifications?|newsletter|digest)\b|"
    r"退订|unsubscribe",
    re.IGNORECASE,
)
_QUESTION_RE = re.compile(
    r"[?？]|\b(?:could\s+you|please\s+(?:confirm|send|review|approve|reply))\b|"
    r"请问|能否|麻烦|请核对|请协助|回复",
    re.IGNORECASE,
)


def _message_fingerprint(msg: dict[str, Any]) -> str:
    raw_id = str(msg.get("message_id") or msg.get("id") or "").strip()
    if raw_id:
        digest = hashlib.sha1(raw_id.encode("utf-8"), usedforsecurity=False).hexdigest()[:12]
        return f"mail_{digest}"
    blob = f"{msg.get('sender', '')}|{msg.get('subject', '')}|{msg.get('date', '')}"
    digest = hashlib.sha1(blob.encode("utf-8"), usedforsecurity=False).hexdigest()[:12]
    return f"mail_{digest}"


def _build_draft_reply(
    sender: str,
    subject: str,
    *,
    priority: str,
    job_description: str = "",
) -> str:
    greeting_name = sender.split("<", 1)[0].strip().strip('"') or "您好"
    tone_note = "已收到您的来信" if priority != "urgent" else "已收到您的紧急来信"
    jd_hint = (
        "\n\n（助理职责备注：已参考当前预设职责生成草稿，待您确认后发送。）"
        if job_description
        else ""
    )
    return (
        f"{greeting_name}：\n\n"
        f"{tone_note}，关于「{subject}」我已记录并正在整理关键信息，"
        "确认细节后将第一时间给您正式回复。\n\n此致" + jd_hint
    )


def triage_messages(
    messages: list[dict[str, Any]],
    *,
    job_description: str = "",
) -> list[dict[str, Any]]:
    """Classify incoming email records and prepare reply drafts without sending."""
    triaged: list[dict[str, Any]] = []
    for msg in messages or []:
        if not isinstance(msg, dict):
            continue
        subject = str(msg.get("subject") or "（无主题）").strip()
        sender = str(msg.get("sender") or "").strip()
        body = str(msg.get("body") or msg.get("snippet") or "").strip()
        reply_to = str(msg.get("reply_to") or sender or "").strip()
        combined = f"{subject}\n{body[:1200]}"

        is_automated = bool(_NO_REPLY_RE.search(sender) or _NO_REPLY_RE.search(combined))
        is_urgent = bool(_URGENT_RE.search(combined))
        asks_action = bool(_QUESTION_RE.search(combined))

        if is_automated and not is_urgent:
            priority = "ignore"
            needs_reply = False
            reason = "自动通知或订阅邮件，无需回复"
        elif is_urgent:
            priority = "urgent"
            needs_reply = bool(reply_to) and not is_automated
            reason = "包含紧急/截止/账单或确认关键词"
        elif asks_action and reply_to:
            priority = "action_required"
            needs_reply = True
            reason = "发件人提出问题或请求确认"
        else:
            priority = "fyi"
            needs_reply = False
            reason = "普通参考信息，已加入每日简报"

        clean_subj = subject if subject.lower().startswith("re:") else f"Re: {subject}"
        draft_body = (
            _build_draft_reply(
                sender,
                subject,
                priority=priority,
                job_description=job_description,
            )
            if needs_reply
            else ""
        )
        triaged.append(
            {
                "item_id": _message_fingerprint(msg),
                "message_id": str(msg.get("message_id") or msg.get("id") or ""),
                "account_id": str(msg.get("account_id") or ""),
                "sender": sender,
                "to": reply_to,
                "subject": subject,
                "suggested_subject": clean_subj,
                "priority": priority,
                "needs_reply": needs_reply,
                "reason": reason,
                "excerpt": body[:240],
                "draft_body": draft_body,
            }
        )
    return triaged


def triage_into_briefings(
    messages: list[dict[str, Any]],
    *,
    duty_store: AssistantDutyStore,
    job_description: str = "",
    notify: bool = False,
    push_store: Any = None,
    public_base_url: str = "",
) -> list[dict[str, Any]]:
    """Persist triaged messages into ``duty_store.briefing_items`` with dedupe."""
    existing_ids = {
        str(it.get("id") or "") for it in (duty_store.get_state().get("briefing_items") or [])
    }
    created: list[dict[str, Any]] = []
    for row in triage_messages(messages, job_description=job_description):
        if row["priority"] == "ignore":
            continue
        item_id = row["item_id"]
        if item_id in existing_ids:
            continue
        existing_ids.add(item_id)
        kind = "email_draft" if row["needs_reply"] else "briefing"
        title = (
            f"待批复邮件草稿：{row['subject']}"
            if row["needs_reply"]
            else f"邮件简报：{row['subject']}"
        )
        summary = f"[{row['priority']}] 来自 {row['sender'] or '未知发件人'} — {row['reason']}"
        payload = (
            {
                "account_id": row["account_id"],
                "to": row["to"],
                "subject": row["suggested_subject"],
                "body": row["draft_body"],
                "reply_message_id": row["message_id"],
            }
            if row["needs_reply"]
            else None
        )
        created_item = duty_store.add_briefing_item(
            kind=kind,
            title=title,
            summary=summary,
            action_payload=payload,
            item_id=item_id,
        )
        created.append(created_item)
        if notify and row["priority"] in {"urgent", "action"}:
            try:
                from runtime.platform.assistant_push import dispatch_assistant_push

                dispatch_assistant_push(
                    "email_draft" if kind == "email_draft" else "briefing",
                    title,
                    summary,
                    item_id=created_item["id"],
                    public_base_url=public_base_url,
                    store=push_store,
                )
            except Exception:  # noqa: BLE001 — outbound push must never fail triage
                pass
    return created


__all__ = ["triage_into_briefings", "triage_messages"]
