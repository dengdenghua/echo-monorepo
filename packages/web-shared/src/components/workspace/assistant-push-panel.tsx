import { useEffect, useRef, useState } from "react";
import { BellRingIcon, PlusIcon, SendIcon, SmartphoneIcon, Trash2Icon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  useAssistantPushTargets,
  useDeletePushTarget,
  useTestAssistantPush,
  useUpsertPushTarget,
  type AssistantBriefingItem,
  type PushTargetKind,
} from "@/core/assistant/control";

const WEB_NOTIF_KEY = "echo.assistant.web_notifications";

function readWebNotifPref(): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage?.getItem(WEB_NOTIF_KEY) === "1";
  } catch {
    return false;
  }
}

export function useBriefingWebNotifications(items: AssistantBriefingItem[]) {
  const seenRef = useRef<Set<string> | null>(null);

  useEffect(() => {
    const unread = items.filter((it) => it.status === "unread");
    if (seenRef.current === null) {
      seenRef.current = new Set(unread.map((it) => it.id));
      return;
    }
    const enabled = readWebNotifPref();
    const canNotify =
      enabled &&
      typeof window !== "undefined" &&
      "Notification" in window &&
      window.Notification?.permission === "granted";

    for (const item of unread) {
      if (seenRef.current.has(item.id)) continue;
      seenRef.current.add(item.id);
      if (canNotify) {
        try {
          new window.Notification(item.title, {
            body: item.summary,
            tag: `echo-briefing-${item.id}`,
          });
        } catch {
          // Ignore environments disallowing direct Notification construction.
        }
      }
    }
  }, [items]);
}

const DEFAULT_CHANNEL_OPTION: {
  id: PushTargetKind;
  label: string;
  placeholder: string;
  keyName: string;
} = {
  id: "ntfy",
  label: "ntfy (手机 App / 免注册)",
  placeholder: "主题名 (如 echo-alice)",
  keyName: "topic",
};

const CHANNEL_OPTIONS: Array<{ id: PushTargetKind; label: string; placeholder: string; keyName: string }> = [
  DEFAULT_CHANNEL_OPTION,
  { id: "bark", label: "Bark (iOS 原生推送)", placeholder: "Bark Device Key", keyName: "device_key" },
  { id: "feishu", label: "飞书机器人 Webhook", placeholder: "https://open.feishu.cn/open-apis/bot/...", keyName: "url" },
  { id: "dingtalk", label: "钉钉机器人 Webhook", placeholder: "https://oapi.dingtalk.com/robot/send?...", keyName: "url" },
  { id: "slack", label: "Slack Incoming Webhook", placeholder: "https://hooks.slack.com/services/...", keyName: "url" },
  { id: "webhook", label: "通用 Webhook (HMAC签名)", placeholder: "https://example.com/hook", keyName: "url" },
];

export function AssistantPushPanel({ open }: { open: boolean }) {
  const push = useAssistantPushTargets(open);
  const upsert = useUpsertPushTarget();
  const remove = useDeletePushTarget();
  const testPush = useTestAssistantPush();

  const [kind, setKind] = useState<PushTargetKind>("ntfy");
  const [label, setLabel] = useState("");
  const [targetValue, setTargetValue] = useState("");
  const [webNotifEnabled, setWebNotifEnabled] = useState<boolean>(() => readWebNotifPref());

  const activeMeta = CHANNEL_OPTIONS.find((opt) => opt.id === kind) ?? DEFAULT_CHANNEL_OPTION;
  const latestDelivery = push.data?.deliveries?.[0];
  const notifSupported = typeof window !== "undefined" && "Notification" in window;

  const handleToggleWebNotif = async () => {
    const next = !webNotifEnabled;
    if (next && notifSupported && window.Notification.permission === "default") {
      try {
        const perm = await window.Notification.requestPermission();
        if (perm !== "granted") return;
      } catch {
        return;
      }
    }
    try {
      window.localStorage?.setItem(WEB_NOTIF_KEY, next ? "1" : "0");
    } catch {
      // ignore storage errors in restricted contexts
    }
    setWebNotifEnabled(next);
  };

  return (
    <section className="space-y-3 rounded-xl border border-border p-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-medium">
          <SmartphoneIcon className="size-4" aria-hidden="true" />
          多端主动推送与系统通知 ({push.data?.targets.length ?? 0})
        </div>
        <Button
          size="sm"
          variant={webNotifEnabled ? "default" : "outline"}
          disabled={!notifSupported}
          onClick={() => void handleToggleWebNotif()}
        >
          <BellRingIcon className="size-3.5" aria-hidden="true" />
          {webNotifEnabled ? "系统弹窗已开启" : "开启系统桌面通知"}
        </Button>
      </div>

      <p className="text-micro text-muted-foreground">
        绑定手机端 ntfy / Bark 或飞书/钉钉群机器人后，紧急邮件草稿与监控简报将自动推送并附带一次性签名批准按钮；点击全局暂停时自动静默。
      </p>

      <div className="space-y-1.5">
        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
          <select
            aria-label="推送通道类型"
            value={kind}
            onChange={(e) => {
              const matched = CHANNEL_OPTIONS.find((opt) => opt.id === e.target.value);
              if (matched) setKind(matched.id);
            }}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs"
          >
            {CHANNEL_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
          <Input
            aria-label="推送通道名称"
            placeholder="名称（如：我的 iPhone）"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            className="h-8 text-xs"
          />
        </div>
        <div className="flex items-center gap-1.5">
          <Input
            aria-label="推送通道地址或主题"
            placeholder={activeMeta.placeholder}
            value={targetValue}
            onChange={(e) => setTargetValue(e.target.value)}
            className="h-8 flex-1 text-xs"
          />
          <Button
            size="sm"
            className="shrink-0"
            disabled={!label.trim() || !targetValue.trim() || upsert.isPending}
            onClick={() => {
              upsert.mutate(
                {
                  kind,
                  label: label.trim(),
                  config: { [activeMeta.keyName]: targetValue.trim() },
                },
                {
                  onSuccess: () => {
                    setLabel("");
                    setTargetValue("");
                  },
                },
              );
            }}
          >
            <PlusIcon className="size-3.5" aria-hidden="true" />
            绑定
          </Button>
        </div>
      </div>

      {(push.data?.targets ?? []).length > 0 && (
        <div className="space-y-1.5">
          <ul className="space-y-1">
            {(push.data?.targets ?? []).map((t) => (
              <li
                key={t.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 px-2.5 py-1.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <Badge variant="outline" className="text-micro">
                      {t.kind}
                    </Badge>
                    <span className="truncate font-medium">{t.label}</span>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={testPush.isPending}
                    onClick={() => testPush.mutate({ target_id: t.id })}
                  >
                    <SendIcon className="size-3" aria-hidden="true" />
                    测试
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`删除推送通道 ${t.label}`}
                    onClick={() => remove.mutate(t.id)}
                  >
                    <Trash2Icon className="size-3.5" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>

          {latestDelivery && (
            <p className="text-micro text-muted-foreground">
              最近投递：{latestDelivery.kind} · {latestDelivery.status}
            </p>
          )}
        </div>
      )}
    </section>
  );
}
