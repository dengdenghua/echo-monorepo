import { normalizeLocale, type Locale } from "../locale";
import type { FocusGroup } from "@/core/assistant/activity-focus";

interface FocusCopy {
  groups: Record<FocusGroup, string>;
  review: string;
  expired: string;
  unavailable: string;
  by: (time: string) => string;
  approval: string;
  input: string;
  result: string;
  inspect: string;
  history: string;
  waiting: string;
  count: (label: string, n: number) => string;
}

const copies: Record<Locale, FocusCopy> = {
  "zh-CN": {
    groups: {
      decision: "等你处理",
      followUp: "需跟进",
      failed: "失败记录",
      history: "其他记录",
      working: "执行中",
      completed: "已完成",
    },
    review: "待确认",
    expired: "审批已过期",
    unavailable: "当前无法审批",
    by: (time) => `${time} 截止`,
    approval: "查看审批",
    input: "补充信息",
    result: "查看结果",
    inspect: "查看详情",
    history: "历史记录",
    waiting: "等待中",
    count: (label, n) => `${label} ${n} 项`,
  },
  "en-US": {
    groups: {
      decision: "Your turn",
      followUp: "Follow up",
      failed: "Failed",
      history: "Other activity",
      working: "Working",
      completed: "Completed",
    },
    review: "To review",
    expired: "Approval expired",
    unavailable: "Approval unavailable",
    by: (time) => `Due ${time}`,
    approval: "View approval",
    input: "Add details",
    result: "View result",
    inspect: "View details",
    history: "History",
    waiting: "Waiting",
    count: (label, n) => `${label} · ${n}`,
  },
  "ja-JP": {
    groups: {
      decision: "対応待ち",
      followUp: "要確認",
      failed: "失敗した記録",
      history: "その他の記録",
      working: "実行中",
      completed: "完了",
    },
    review: "確認待ち",
    expired: "承認期限切れ",
    unavailable: "承認できません",
    by: (time) => `${time} まで`,
    approval: "承認内容を見る",
    input: "情報を追加",
    result: "結果を見る",
    inspect: "詳細を見る",
    history: "履歴",
    waiting: "待機中",
    count: (label, n) => `${label} ${n} 件`,
  },
  "ko-KR": {
    groups: {
      decision: "처리 대기",
      followUp: "확인 필요",
      failed: "실패 기록",
      history: "기타 기록",
      working: "실행 중",
      completed: "완료",
    },
    review: "검토 대기",
    expired: "승인 기한 만료",
    unavailable: "승인할 수 없음",
    by: (time) => `${time}까지`,
    approval: "승인 요청 보기",
    input: "정보 추가",
    result: "결과 보기",
    inspect: "상세 보기",
    history: "기록",
    waiting: "대기 중",
    count: (label, n) => `${label} ${n}건`,
  },
};

export function focusCopy(locale: string) {
  return copies[normalizeLocale(locale)];
}

export function focusDeadline(deadline: number, locale: string) {
  return focusCopy(locale).by(
    new Date(deadline).toLocaleString(locale, {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }),
  );
}
