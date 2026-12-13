import { normalizeLocale, type Locale } from "../locale";

export interface ReplayReviewCopy {
  title: string;
  pendingBadge: (count: number) => string;
  recipesBadge: (count: number) => string;
  verifiedBadge: (verified: number, total: number) => string;
  description: string;
  metricsLine: (rate: number, stale: number) => string;
  topRecipe: (title: string) => string;
  needRerun: (count: number) => string;
  actionNeeded: string;
  clear: string;
  queueBrowser: string;
  queueDesktop: string;
  queueRecipes: string;
  rerunBlocked: string;
  rerunBlockedAria: string;
  clearStale: string;
  statPending: string;
  statReviewed: string;
  statStale: string;
  statReviewRate: string;
  empty: string;
}

const zhCN: ReplayReviewCopy = {
  title: "浏览器 / 桌面回放审核",
  pendingBadge: (count) => `${count} 待审`,
  recipesBadge: (count) => `${count} 个方案`,
  verifiedBadge: (verified, total) => `${verified}/${total} 已验证`,
  description: "已生成回放证据、等待运营审核的浏览器会话与桌面操作。",
  metricsLine: (rate, stale) => ` 审核率 ${rate}%；过期产物 ${stale}。`,
  topRecipe: (title) => ` 首选方案：${title}。`,
  needRerun: (count) => ` ${count} 个方案需要重跑证据。`,
  actionNeeded: "需人工处理",
  clear: "无待审",
  queueBrowser: "加入浏览器案例",
  queueDesktop: "加入桌面案例",
  queueRecipes: "加入修复方案",
  rerunBlocked: "重跑阻塞项",
  rerunBlockedAria: "重跑被阻塞的浏览器和桌面修复证据",
  clearStale: "清理过期",
  statPending: "待审",
  statReviewed: "已审核",
  statStale: "过期",
  statReviewRate: "审核率",
  empty: "没有等待审核的浏览器或桌面回放案例。",
};

const enUS: ReplayReviewCopy = {
  title: "Browser/Desktop replay review",
  pendingBadge: (count) => `${count} pending`,
  recipesBadge: (count) => `${count} recipes`,
  verifiedBadge: (verified, total) => `${verified}/${total} verified`,
  description: "Browser sessions and desktop actions that produced replay evidence for operator review.",
  metricsLine: (rate, stale) => ` Review rate ${rate}%; stale artifacts ${stale}.`,
  topRecipe: (title) => ` Top recipe: ${title}.`,
  needRerun: (count) => ` ${count} recipe(s) need rerun evidence.`,
  actionNeeded: "operator action needed",
  clear: "clear",
  queueBrowser: "Queue browser",
  queueDesktop: "Queue desktop",
  queueRecipes: "Queue recipes",
  rerunBlocked: "Rerun blocked",
  rerunBlockedAria: "Rerun blocked browser and desktop repair evidence",
  clearStale: "Clear stale",
  statPending: "pending",
  statReviewed: "reviewed",
  statStale: "stale",
  statReviewRate: "review rate",
  empty: "No browser or desktop replay cases are waiting.",
};

const jaJP: ReplayReviewCopy = {
  title: "ブラウザーとデスクトップの再生レビュー",
  pendingBadge: (count) => `未確認 ${count} 件`,
  recipesBadge: (count) => `修復案 ${count} 件`,
  verifiedBadge: (verified, total) => `検証済み ${verified}/${total} 件`,
  description: "確認用の再生記録があるブラウザーセッションとデスクトップ操作です。",
  metricsLine: (rate, stale) => ` 確認率 ${rate}％、期限切れの記録 ${stale} 件。`,
  topRecipe: (title) => ` 推奨する修復案：${title}。`,
  needRerun: (count) => ` ${count} 件の修復案で記録を再取得する必要があります。`,
  actionNeeded: "担当者の対応が必要",
  clear: "確認待ちなし",
  queueBrowser: "ブラウザーの事例を追加",
  queueDesktop: "デスクトップの事例を追加",
  queueRecipes: "修復案を追加",
  rerunBlocked: "停止中の項目を再実行",
  rerunBlockedAria: "停止中のブラウザーとデスクトップの修復記録を再取得",
  clearStale: "期限切れを削除",
  statPending: "確認待ち",
  statReviewed: "確認済み",
  statStale: "期限切れ",
  statReviewRate: "確認率",
  empty: "確認待ちのブラウザーまたはデスクトップの再生記録はありません。",
};

const koKR: ReplayReviewCopy = {
  title: "브라우저 및 데스크톱 재생 검토",
  pendingBadge: (count) => `검토 대기 ${count}건`,
  recipesBadge: (count) => `복구 방안 ${count}개`,
  verifiedBadge: (verified, total) => `검증 완료 ${verified}/${total}건`,
  description: "담당자의 검토를 위해 재생 기록을 생성한 브라우저 세션과 데스크톱 작업입니다.",
  metricsLine: (rate, stale) => ` 검토율 ${rate}%, 만료된 기록 ${stale}건.`,
  topRecipe: (title) => ` 추천 복구 방안은 ${title}입니다.`,
  needRerun: (count) => ` 복구 방안 ${count}개의 기록을 다시 생성해야 합니다.`,
  actionNeeded: "담당자 조치 필요",
  clear: "검토 대기 없음",
  queueBrowser: "브라우저 사례 추가",
  queueDesktop: "데스크톱 사례 추가",
  queueRecipes: "복구 방안 추가",
  rerunBlocked: "차단된 항목 다시 실행",
  rerunBlockedAria: "차단된 브라우저 및 데스크톱 복구 기록 다시 생성",
  clearStale: "만료 항목 정리",
  statPending: "검토 대기",
  statReviewed: "검토 완료",
  statStale: "만료",
  statReviewRate: "검토율",
  empty: "검토 대기 중인 브라우저 또는 데스크톱 재생 기록이 없습니다.",
};

const messages: Record<Locale, ReplayReviewCopy> = {
  "zh-CN": zhCN,
  "en-US": enUS,
  "ja-JP": jaJP,
  "ko-KR": koKR,
};

export function replayReviewCopy(locale: string): ReplayReviewCopy {
  return messages[normalizeLocale(locale)];
}
