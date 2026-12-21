import { BellRingIcon, ShareIcon, SmartphoneIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";

const DISMISS_KEY = "echo:ios_install_banner_dismissed";

export function detectIosSafariNeedInstall(): boolean {
  if (typeof navigator === "undefined" || typeof window === "undefined") return false;
  const ua = navigator.userAgent || "";
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isStandalone =
    ("standalone" in navigator && navigator.standalone === true) ||
    window.matchMedia?.("(display-mode: standalone)")?.matches === true;
  return isIos && !isStandalone;
}

export function IosInstallBanner({
  forceShow,
  onOpenPushTab,
}: {
  forceShow?: boolean;
  onOpenPushTab?: () => void;
}) {
  const [dismissed, setDismissed] = useState<boolean>(() => {
    if (forceShow) return false;
    try {
      return window.localStorage.getItem(DISMISS_KEY) === "1";
    } catch {
      return false;
    }
  });

  const visible = (forceShow ?? detectIosSafariNeedInstall()) && !dismissed;
  if (!visible) return null;

  const dismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // Ignore storage failures.
    }
  };

  return (
    <section
      data-testid="ios-install-banner"
      className="space-y-2 rounded-xl border border-primary/30 bg-primary/8 p-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary">
            <SmartphoneIcon className="size-3.5" aria-hidden="true" />
          </span>
          <div className="min-w-0 space-y-0.5">
            <div className="font-semibold text-foreground">
              免 App Store · 一键装到 iPhone 主屏幕
            </div>
            <p className="flex flex-wrap items-center gap-1 text-micro leading-4 text-muted-foreground">
              点 Safari 底部
              <ShareIcon className="inline size-3 text-primary" aria-hidden="true" />
              分享按钮 →「添加到主屏幕」，即刻获得全屏独立 Echo iOS 伴侣端。
            </p>
          </div>
        </div>
        <button
          type="button"
          aria-label="关闭安装提示"
          onClick={dismiss}
          className="rounded p-1 text-muted-foreground hover:text-foreground"
        >
          <XIcon className="size-3.5" aria-hidden="true" />
        </button>
      </div>
      {onOpenPushTab ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={onOpenPushTab}
          className="h-7 text-micro"
        >
          <BellRingIcon className="mr-1 size-3" aria-hidden="true" />
          配置 Bark iOS 锁屏离线推送
        </Button>
      ) : null}
    </section>
  );
}
