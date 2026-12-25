import {
  CheckCircle2Icon,
  ImagePlusIcon,
  ShieldCheckIcon,
  TvIcon,
  ZapIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  createAndroidTVPairCode,
  listAndroidTVClients,
  pushLivingRoomMemoryPhoto,
  type AndroidTVClientRecord,
  type AndroidTVPairCode,
} from "@/core/tv/family-showcase-api";
import { executeTVCECAction, triggerTVScene } from "@/core/tv/tv-os";

export function TVCompanionLivingRoomPanel() {
  const [photoTitle, setPhotoTitle] = useState("");
  const [photoUri, setPhotoUri] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [pairCode, setPairCode] = useState<AndroidTVPairCode | null>(null);
  const [clients, setClients] = useState<AndroidTVClientRecord[]>([]);

  useEffect(() => {
    let active = true;
    void listAndroidTVClients().then((list) => {
      if (active) setClients(list);
    });
    return () => {
      active = false;
    };
  }, []);

  const handlePushPhoto = async () => {
    if (!photoTitle.trim() || !photoUri.trim()) {
      toast.error("请输入照片标题和图片地址");
      return;
    }
    setBusy(true);
    const ok = await pushLivingRoomMemoryPhoto({
      title: photoTitle,
      uri: photoUri,
    });
    setBusy(false);
    if (!ok) {
      toast.error("推送到客厅屏保失败");
      return;
    }
    setPhotoTitle("");
    setPhotoUri("");
    setNotice("已推送家庭照片到客厅大屏屏保（已标记家庭公开并授权大屏）");
    toast.success("已推送到客厅屏保");
  };

  const handleGeneratePairCode = async () => {
    setBusy(true);
    const created = await createAndroidTVPairCode();
    setBusy(false);
    if (!created) {
      toast.error("生成配对码失败");
      return;
    }
    setPairCode(created);
    setNotice(`已生成 6 位配对码 ${created.code}，请在老电视 Echo TV 客户端输入`);
  };

  const handleQuickScene = async (sceneId: string, label: string) => {
    try {
      const res = await triggerTVScene(sceneId);
      setNotice(
        res.ok && res.verified !== false
          ? `已切换「${label}」（已回读验证）`
          : `「${label}」部分设备未确认，请在大屏控制中心重试`,
      );
    } catch {
      setNotice(`切换「${label}」失败`);
    }
  };

  const handleQuickCec = async (action: "power_on" | "standby" | "mute", label: string) => {
    try {
      const res = await executeTVCECAction(action);
      setNotice(res.ok ? `已执行「${label}」` : `「${label}」未获设备确认`);
    } catch {
      setNotice(`执行「${label}」失败`);
    }
  };

  return (
    <div className="space-y-4" data-testid="tv-companion-living-room-panel">
      {notice && (
        <div
          role="status"
          data-testid="companion-living-room-notice"
          className="flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-200"
        >
          <CheckCircle2Icon className="size-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      <section className="space-y-3 rounded-2xl border border-border bg-card/85 p-5 shadow-sm">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <ImagePlusIcon className="size-4 text-primary" />
          推送家庭照片到客厅屏保
        </div>
        <p className="text-xs text-muted-foreground">
          仅显式授权「家庭公开 + 客厅大屏」的照片才会进入空闲屏保，私人相册绝不泄露。
        </p>
        <input
          value={photoTitle}
          onChange={(e) => setPhotoTitle(e.target.value)}
          placeholder="照片标题，例如：2026 跨年全家福"
          aria-label="屏保照片标题"
          className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
        />
        <input
          value={photoUri}
          onChange={(e) => setPhotoUri(e.target.value)}
          placeholder="图片链接（局域网或 HTTPS URL）"
          aria-label="屏保照片链接"
          className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm"
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => void handlePushPhoto()}
          data-testid="btn-push-screensaver-photo"
          className="w-full rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-60"
        >
          推送到大屏屏保
        </button>
      </section>

      <section className="space-y-3.5 rounded-3xl border border-border/80 bg-card/90 p-5 shadow-lg backdrop-blur-md">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <ZapIcon className="size-4 text-primary" />
          手机一键客厅遥控
        </div>
        <div className="grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => void handleQuickScene("cinema", "观影模式")}
            className="flex min-h-14 flex-col items-center justify-center rounded-2xl border border-border/80 bg-background/90 px-3 py-3 text-sm font-semibold shadow-sm transition active:scale-95 hover:bg-muted"
          >
            观影模式
          </button>
          <button
            type="button"
            onClick={() => void handleQuickScene("home", "明亮会客")}
            className="flex min-h-14 flex-col items-center justify-center rounded-2xl border border-border/80 bg-background/90 px-3 py-3 text-sm font-semibold shadow-sm transition active:scale-95 hover:bg-muted"
          >
            明亮会客
          </button>
        </div>
        <div className="grid grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={() => void handleQuickCec("power_on", "开机")}
            className="flex min-h-12 items-center justify-center rounded-2xl border border-border/80 bg-background/80 px-2 py-2.5 text-sm font-medium shadow-sm transition active:scale-95 hover:bg-muted"
          >
            开机
          </button>
          <button
            type="button"
            onClick={() => void handleQuickCec("standby", "待机")}
            className="flex min-h-12 items-center justify-center rounded-2xl border border-border/80 bg-background/80 px-2 py-2.5 text-sm font-medium shadow-sm transition active:scale-95 hover:bg-muted"
          >
            待机
          </button>
          <button
            type="button"
            onClick={() => void handleQuickCec("mute", "静音")}
            className="flex min-h-12 items-center justify-center rounded-2xl border border-border/80 bg-background/80 px-2 py-2.5 text-sm font-medium shadow-sm transition active:scale-95 hover:bg-muted"
          >
            静音
          </button>
        </div>
      </section>

      <section className="space-y-3 rounded-2xl border border-border bg-card/85 p-5 shadow-sm">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <TvIcon className="size-4 text-primary" />
          存量安卓电视无线接入（瘦客户端）
        </div>
        <div className="flex items-center gap-2 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-xs text-sky-700 dark:text-sky-200">
          <ShieldCheckIcon className="size-4 shrink-0" />
          <span>免 Root · 不卸载系统组件 · 一键还原原厂桌面</span>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void handleGeneratePairCode()}
          data-testid="btn-generate-android-tv-code"
          className="w-full rounded-xl border border-primary/50 bg-primary/10 px-4 py-2 text-sm font-semibold text-primary hover:bg-primary/20 disabled:opacity-60"
        >
          生成 6 位配对码
        </button>

        {pairCode && (
          <div
            className="space-y-1 rounded-xl border border-border bg-background/80 p-3 text-center"
            data-testid="android-tv-pair-code-box"
          >
            <div className="font-mono text-2xl font-bold tracking-widest text-primary">
              {pairCode.code}
            </div>
            <p className="truncate text-[11px] text-muted-foreground">{pairCode.pair_uri}</p>
          </div>
        )}

        {clients.length > 0 && (
          <div className="space-y-1.5 border-t border-border pt-2">
            {clients.map((c) => (
              <div
                key={c.client_id}
                className="flex items-center justify-between rounded-lg bg-muted/50 px-3 py-1.5 text-xs"
              >
                <span className="font-medium">{c.device_name}</span>
                <span className="text-muted-foreground">{c.vendor}</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
