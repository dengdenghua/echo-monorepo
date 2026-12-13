import { normalizeLocale, type Locale } from "../locale";

const zh = {
  defaultTitle: "桌面任务",
  sending: "正在发送到客厅大屏…",
  queued: "已排队，等待大屏接收…",
  received: (title: string) => `大屏已接收「${title}」，请在大屏上确认继续`,
  unconfirmed: "已排队，暂未收到大屏回执。请在一分钟内打开大屏查看",
  localOnly: "未能确认远程投送，已保留本机接力卡片",
  failed: "投送失败，请检查任务和大屏连接后重试",
};

const translations = {
  "zh-CN": zh,
  "en-US": {
    defaultTitle: "Desktop task",
    sending: "Sending to TV…",
    queued: "Queued. Waiting for the TV to receive it…",
    received: (title: string) => `The TV received “${title}”. Confirm on the TV to continue.`,
    unconfirmed: "Queued, but the TV hasn’t confirmed receipt. Check the TV within a minute.",
    localOnly: "Delivery to the TV is unconfirmed. The handoff card is saved on this device.",
    failed: "Couldn’t send to the TV. Check the task and TV connection, then try again.",
  },
  "ja-JP": {
    defaultTitle: "デスクトップタスク",
    sending: "テレビに送信中…",
    queued: "送信待ちです。テレビの受信を待っています…",
    received: (title: string) => `テレビで「${title}」を受信しました。テレビで確認して続行してください。`,
    unconfirmed: "送信待ちです。テレビの受信を確認できません。1 分以内にテレビを開いて確認してください。",
    localOnly: "テレビへの送信を確認できません。この端末に引き継ぎカードを保存しました。",
    failed: "送信できませんでした。タスクとテレビの接続を確認し、もう一度お試しください。",
  },
  "ko-KR": {
    defaultTitle: "데스크톱 작업",
    sending: "TV로 보내는 중…",
    queued: "대기열에 추가했습니다. TV 수신을 기다리는 중…",
    received: (title: string) => `TV에서 ‘${title}’ 작업을 받았습니다. TV에서 확인하고 계속하세요.`,
    unconfirmed: "대기열에 추가했지만 TV에서 수신을 확인하지 않았습니다. 1분 이내에 TV를 열어 확인하세요.",
    localOnly: "TV 수신을 확인하지 못했습니다. 이 기기에 작업 전달 카드를 저장했습니다.",
    failed: "전송하지 못했습니다. 작업과 TV 연결을 확인한 후 다시 시도하세요.",
  },
} satisfies Record<Locale, typeof zh>;

export function tvHandoffCopy(locale: string) {
  return translations[normalizeLocale(locale)];
}
