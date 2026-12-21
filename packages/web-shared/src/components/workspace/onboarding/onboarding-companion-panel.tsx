import { QrCodeIcon, RocketIcon, SmartphoneIcon, SplitIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { emitOpenSettings } from "@/core/events/event-bus";
import { useI18n } from "@/core/i18n/hooks";
import { normalizeLocale, type Locale } from "@/core/i18n/locale";

interface CompanionOnboardingCopy {
  stripTitle: string;
  stripDesc: string;
  stripCta: string;
  startersTitle: string;
  starters: ReadonlyArray<{
    id: string;
    label: string;
    prompt?: string;
    action?: "companion";
  }>;
}

const COPY: Record<Locale, CompanionOnboardingCopy> = {
  "zh-CN": {
    stripTitle: "零服务器三端互联 · 电脑 / 客厅 NAS / 手机",
    stripDesc:
      "手机扫设置页二维码即刻配对并支持局域网免商店安装 APK，所有文件、记忆与执行均留在你自己的主机。",
    stripCta: "打开互联扫码页",
    startersTitle: "3 分钟开箱精选（点一下立即体检 Echo 真实能力）",
    starters: [
      {
        id: "starter-compare",
        label: "多模型分屏盲测",
        prompt: "请用「结构清晰 + 实战代码」对比方案 A 与方案 B，并在完成后给出多模型对比建议。",
      },
      {
        id: "starter-workspace",
        label: "工作区体检与整理建议",
        prompt: "扫描当前工作区关键目录结构，输出 3 条高价值优化建议，修改前先等我确认。",
      },
      {
        id: "starter-mobile",
        label: "连接手机伴侣 / Echo OS",
        action: "companion",
      },
    ],
  },
  "en-US": {
    stripTitle: "Zero-Server 3-Screen Interconnect · PC / NAS / Phone",
    stripDesc:
      "Scan the Settings QR code from Echo Mobile to pair LAN + Remote NAS failover routes and sideload APKs without cloud servers.",
    stripCta: "Open Pairing QR",
    startersTitle: "3-Minute Quick Wins",
    starters: [
      {
        id: "starter-compare",
        label: "Multi-Model Split Compare",
        prompt: "Compare two architectural approaches for this task cleanly with trade-offs.",
      },
      {
        id: "starter-workspace",
        label: "Workspace Audit Plan",
        prompt: "Inspect the current workspace structure and propose top 3 improvements before editing.",
      },
      {
        id: "starter-mobile",
        label: "Pair Echo Mobile / OS",
        action: "companion",
      },
    ],
  },
  "ja-JP": {
    stripTitle: "ゼロサーバー 3画面連携 · PC / NAS / スマホ",
    stripDesc:
      "設定画面の QR コードから Echo Mobile を即ペアリング。記憶・ファイル・実行はすべてあなたのホスト内に保持されます。",
    stripCta: "連携 QR を開く",
    startersTitle: "3分で体験するおすすめタスク",
    starters: [
      {
        id: "starter-compare",
        label: "マルチモデル比較",
        prompt: "2つの実装アプローチのトレードオフを比較して整理してください。",
      },
      {
        id: "starter-workspace",
        label: "ワークスペース診断",
        prompt: "現在のプロジェクト構成を確認し、改善ポイントを3点提案してください。",
      },
      {
        id: "starter-mobile",
        label: "スマホ / Echo OS と連携",
        action: "companion",
      },
    ],
  },
  "ko-KR": {
    stripTitle: "무서버 3스크린 연동 · PC / NAS / 모바일",
    stripDesc:
      "설정 화면의 QR 코드를 스캔해 Echo Mobile 과 즉시 페어링하고, 내 호스트에 모든 기억과 자산을 보관하세요.",
    stripCta: "연동 QR 열기",
    startersTitle: "3분 체험 추천 작업",
    starters: [
      {
        id: "starter-compare",
        label: "멀티 모델 분할 비교",
        prompt: "두 가지 설계 접근 방식의 장단점을 명확히 비교해 주세요.",
      },
      {
        id: "starter-workspace",
        label: "워크스페이스 점검",
        prompt: "현재 프로젝트 구조를 분석하고 핵심 개선점 3가지를 제안해 주세요.",
      },
      {
        id: "starter-mobile",
        label: "모바일 / Echo OS 연동",
        action: "companion",
      },
    ],
  },
};

export function OnboardingCompanionStrip({
  onOpenCompanion,
}: {
  onOpenCompanion?: () => void;
}) {
  const { locale } = useI18n();
  const copy = COPY[normalizeLocale(locale)];

  return (
    <div
      data-testid="onboarding-companion-strip"
      className="mt-3 flex flex-col gap-2.5 rounded-lg border border-primary/25 bg-primary/5 p-3 text-left sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="flex min-w-0 items-start gap-2.5">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary">
          <SmartphoneIcon className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <div className="text-xs font-semibold text-foreground">{copy.stripTitle}</div>
          <div className="text-micro leading-4 text-muted-foreground">{copy.stripDesc}</div>
        </div>
      </div>
      <Button
        type="button"
        size="sm"
        variant="outline"
        data-testid="onboarding-open-companion-qr"
        className="h-7 shrink-0 text-xs"
        onClick={() => {
          onOpenCompanion?.();
          emitOpenSettings("appearance");
        }}
      >
        <QrCodeIcon className="mr-1.5 size-3.5" aria-hidden="true" />
        {copy.stripCta}
      </Button>
    </div>
  );
}

export function OnboardingStarterTasks({
  onLaunchTask,
  onOpenCompanion,
}: {
  onLaunchTask: (prompt: string) => void;
  onOpenCompanion?: () => void;
}) {
  const { locale } = useI18n();
  const copy = COPY[normalizeLocale(locale)];

  return (
    <div
      data-testid="onboarding-starter-tasks"
      className="space-y-1.5 rounded-lg border border-border/70 bg-muted/20 p-2.5 text-left"
    >
      <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
        <RocketIcon className="size-3.5 text-primary" aria-hidden="true" />
        <span>{copy.startersTitle}</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {copy.starters.map((starter) => (
          <Button
            key={starter.id}
            type="button"
            size="sm"
            variant="secondary"
            data-testid={`onboarding-${starter.id}`}
            className="h-7 rounded-full px-3 text-xs"
            onClick={() => {
              if (starter.action === "companion") {
                onOpenCompanion?.();
                emitOpenSettings("general");
              } else if (starter.prompt) {
                onLaunchTask(starter.prompt);
              }
            }}
          >
            <SplitIcon className="mr-1 size-3" aria-hidden="true" />
            {starter.label}
          </Button>
        ))}
      </div>
    </div>
  );
}
