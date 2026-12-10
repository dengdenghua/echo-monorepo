import { objectLike } from "@/core/utils/guards";
import { RotateCcwIcon, SparklesIcon } from "lucide-react";
import { useContext, useEffect, useState } from "react";
import { toast } from "sonner";

import {
  COMPANION_HIDDEN_KEY,
  COMPANION_PREFS_EVENT,
  hasElectronCompanionBridge,
  isWebCompanionVisible,
  readElectronCompanionEnabled,
  refreshElectronCompanion,
  resetWebCompanionPositions,
  setElectronCompanionEnabled,
  setWebCompanionVisible,
} from "@/components/companion/companion-preferences";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { I18nContext } from "@/core/i18n/context";

export function CompanionSettingsCard({
  compact = false,
}: {
  compact?: boolean;
}) {
  const i18n = useContext(I18nContext);
  const locale =
    i18n?.locale ||
    (typeof document !== "undefined" ? document.documentElement.lang : "") ||
    "zh-CN";
  const isZh = locale.toLowerCase().startsWith("zh");
  const isElectronCompanion = hasElectronCompanionBridge();

  const [visible, setVisible] = useState<boolean>(() =>
    isElectronCompanion ? true : isWebCompanionVisible(),
  );
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!isElectronCompanion) {
      setVisible(isWebCompanionVisible());
      const onPrefs = (event: Event) => {
        const detail =
          event instanceof CustomEvent ? objectLike(event.detail) : undefined;
        if (
          detail?.action === "visibility" &&
          typeof detail.visible === "boolean"
        ) {
          setVisible(detail.visible);
        }
      };
      const onStorage = (event: StorageEvent) => {
        if (event.key === COMPANION_HIDDEN_KEY) {
          setVisible(event.newValue !== "1");
        }
      };
      window.addEventListener(COMPANION_PREFS_EVENT, onPrefs);
      window.addEventListener("storage", onStorage);
      return () => {
        window.removeEventListener(COMPANION_PREFS_EVENT, onPrefs);
        window.removeEventListener("storage", onStorage);
      };
    }

    let active = true;
    void readElectronCompanionEnabled().then((enabled) => {
      if (active && typeof enabled === "boolean") {
        setVisible(enabled);
      }
    });
    return () => {
      active = false;
    };
  }, [isElectronCompanion]);

  const handleToggle = async (next: boolean) => {
    if (!isElectronCompanion) {
      setVisible(next);
      setWebCompanionVisible(next);
      toast.success(
        isZh
          ? next
            ? "已显示桌面小怪兽"
            : "已隐藏桌面小怪兽"
          : next
            ? "Desktop companion shown"
            : "Desktop companion hidden",
      );
      return;
    }
    setBusy(true);
    try {
      const updated = await setElectronCompanionEnabled(next);
      setVisible(updated);
      toast.success(
        isZh
          ? updated
            ? "已开启桌面悬浮小怪兽"
            : "已关闭桌面悬浮小怪兽"
          : updated
            ? "Desktop companion enabled"
            : "Desktop companion disabled",
      );
    } finally {
      setBusy(false);
    }
  };

  const handleResetPosition = async () => {
    if (!isElectronCompanion) {
      resetWebCompanionPositions();
      toast.success(isZh ? "已重置小怪兽默认位置" : "Companion position reset");
      return;
    }
    setBusy(true);
    try {
      await refreshElectronCompanion();
      toast.success(isZh ? "已刷新桌面小怪兽状态" : "Companion refreshed");
    } finally {
      setBusy(false);
    }
  };

  const title = isZh ? "桌面小怪兽（伴侣）" : "Desktop Companion";
  const description = isElectronCompanion
    ? isZh
      ? "管理独立桌面悬浮伴侣窗体与实时状态刷新。"
      : "Manage the floating desktop companion window and refresh its state."
    : isZh
      ? "控制界面右下角伴侣是否显示，或将其恢复到默认安全位置。"
      : "Show or hide the screen companion, or reset it to its default safe spot.";

  return (
    <div
      className={
        compact
          ? "flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
          : "flex flex-col gap-3 rounded-2xl border border-border bg-card p-5 shadow-sm"
      }
      data-testid="companion-settings-card"
    >
      <div className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <SparklesIcon className="size-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="text-sm font-medium">{title}</div>
            <p className="text-xs leading-5 text-muted-foreground">
              {description}
            </p>
          </div>
        </div>
        <Switch
          aria-label={
            isZh ? "显示桌面小怪兽（伴侣）" : "Show Desktop Companion"
          }
          disabled={busy}
          checked={visible}
          onCheckedChange={(checked) => void handleToggle(checked)}
        />
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => void handleResetPosition()}
        >
          <RotateCcwIcon className="mr-1.5 size-3.5" aria-hidden="true" />
          {isElectronCompanion
            ? isZh
              ? "刷新小怪兽状态"
              : "Refresh companion"
            : isZh
              ? "重置小怪兽位置"
              : "Reset companion position"}
        </Button>
      </div>
    </div>
  );
}
