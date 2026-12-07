import { useEffect, useRef, useState } from "react";
import {
  ClipboardCopyIcon,
  DownloadIcon,
  FileIcon,
  ImageIcon,
  KeyRoundIcon,
  SmartphoneIcon,
  SparklesIcon,
  TvIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";
import { playSystemSound } from "@/appliance/desktop-audio-feedback";
import {
  fetchCrossDeviceClipboard,
  type CrossDeviceClipboardItem,
  type CrossDeviceClipboardState,
} from "@/appliance/super-device-clipboard";
import * as clipboardApi from "@/appliance/super-device-clipboard";
import { dispatchTVCommand } from "@/core/tv/tv-os";

const POLL_INTERVAL_MS = 5000;
const AUTO_DISMISS_MS = 18000;
const OTP_CONTEXT_REGEX =
  /(?:验证码|校验码|动态码|安全码|口令|verification\s*code|one-time\s*(?:code|password)|otp)/i;
const OTP_DIGITS_REGEX = /(?<!\d)(\d{4,8})(?!\d)/;

function resolveOtpCode(item: CrossDeviceClipboardItem): string {
  const direct = (item.otpCode ?? "").trim();
  if (/^\d{4,8}$/.test(direct)) return direct;
  const ctx = OTP_CONTEXT_REGEX.exec(item.text);
  if (!ctx) return "";
  const tail = item.text.slice(ctx.index + ctx[0].length);
  return (
    OTP_DIGITS_REGEX.exec(tail)?.[1] ??
    OTP_DIGITS_REGEX.exec(item.text)?.[1] ??
    ""
  );
}

/**
 * Floating top-right handoff toast banner that surfaces incoming mobile/TV clipboard
 * & SMS/app OTP items automatically with one-click copy, TV cast, and AI relay.
 */
export function SuperDeviceHandoffBanner({
  onRelayToWorkbench,
}: {
  onRelayToWorkbench: (payload: { prompt: string; title?: string }) => void;
}) {
  const [incoming, setIncoming] = useState<CrossDeviceClipboardItem | null>(
    null,
  );
  const [hovered, setHovered] = useState(false);
  const [busy, setBusy] = useState(false);
  const seenIdRef = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    const abort = new AbortController();
    const applySnapshot = (snapshot: CrossDeviceClipboardState) => {
      const latest = snapshot.latest;
      if (seenIdRef.current === undefined) {
        seenIdRef.current = latest?.id ?? null;
        return;
      }
      const nextId = latest?.id ?? null;
      if (nextId && nextId !== seenIdRef.current) {
        seenIdRef.current = nextId;
        if (latest && latest.sourcePlatform !== "desktop") {
          playSystemSound("pop");
          setIncoming(latest);
        }
      } else if (!nextId) {
        seenIdRef.current = null;
      }
    };

    const check = async () => {
      if (document.hidden) return;
      try {
        const snapshot = await fetchCrossDeviceClipboard(abort.signal);
        if (!abort.signal.aborted) applySnapshot(snapshot);
      } catch {
        // Silent background poll; offline/unauthenticated states stay unobtrusive.
      }
    };

    void check();
    let subscribeFn:
      | ((onSnap: (snap: CrossDeviceClipboardState) => void) => () => void)
      | undefined;
    try {
      const candidate = (clipboardApi as Record<string, unknown>)
        .subscribeCrossDeviceClipboard;
      if (typeof candidate === "function") {
        subscribeFn = candidate as typeof subscribeFn;
      }
    } catch {
      subscribeFn = undefined;
    }
    const hasSse = typeof subscribeFn === "function";
    const unsubscribe = subscribeFn
      ? subscribeFn((snapshot) => {
          if (!abort.signal.aborted && !document.hidden) {
            applySnapshot(snapshot);
          }
        })
      : undefined;
    const timer = window.setInterval(
      () => void check(),
      hasSse ? 15000 : POLL_INTERVAL_MS,
    );
    return () => {
      abort.abort();
      unsubscribe?.();
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!incoming || hovered) return;
    const timer = window.setTimeout(() => setIncoming(null), AUTO_DISMISS_MS);
    return () => window.clearTimeout(timer);
  }, [incoming, hovered]);

  if (!incoming) return null;

  const otpCode = resolveOtpCode(incoming);
  const isOtp = incoming.kind === "otp" || Boolean(otpCode);
  const isImage = incoming.kind === "image";
  const isFile = incoming.kind === "file";
  const isUrl =
    !isOtp &&
    !isImage &&
    !isFile &&
    (incoming.kind === "url" || /^https?:\/\/\S+$/i.test(incoming.text.trim()));

  const handleCopy = async (textToCopy: string, successLabel: string) => {
    try {
      await navigator.clipboard.writeText(textToCopy);
      playSystemSound("snap");
      toast.success(successLabel);
      setIncoming(null);
    } catch {
      toast.error("当前浏览器限制写入剪贴板");
    }
  };

  const handleCastTV = async () => {
    setBusy(true);
    try {
      await dispatchTVCommand("cast.media_url", {
        url: incoming.text.trim(),
        title: `来自 ${incoming.sourceDevice}`,
      });
      playSystemSound("whoosh");
      toast.success("已一键甩屏到客厅电视播放");
      setIncoming(null);
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "甩屏失败");
    } finally {
      setBusy(false);
    }
  };

  const handleRelayAI = () => {
    const target = incoming;
    setIncoming(null);
    playSystemSound("whoosh");
    onRelayToWorkbench({
      title: `跨端接力 · ${target.sourceDevice}`,
      prompt: `请处理我刚刚从「${target.sourceDevice}」跨端接力过来的内容：\n\n${target.text}`,
    });
  };

  return (
    <aside
      data-testid="super-device-handoff-banner"
      aria-label="跨端接力通知"
      data-liquid-surface="thick"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className="fixed right-4 top-10 z-[95] w-[348px] max-w-[calc(100vw-32px)] animate-in fade-in slide-in-from-top-2 rounded-2xl border border-primary/25 bg-background/92 p-3 shadow-2xl backdrop-blur-2xl"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span
            className={
              isOtp
                ? "grid size-6 shrink-0 place-items-center rounded-lg bg-amber-500/18 text-amber-500"
                : "grid size-6 shrink-0 place-items-center rounded-lg bg-emerald-500/15 text-emerald-500"
            }
          >
            {isOtp ? (
              <KeyRoundIcon className="size-3.5" />
            ) : (
              <SmartphoneIcon className="size-3.5" />
            )}
          </span>
          <span className="truncate text-[12px] font-semibold text-foreground">
            {incoming.sourceDevice || "移动设备"} ·{" "}
            {isOtp ? "验证码直通" : "跨端接力"}
          </span>
          <span className="shrink-0 rounded-full bg-primary/12 px-1.5 py-px text-[10px] font-medium text-primary">
            {isOtp ? "验证码" : isImage ? "图片" : isFile ? "文件" : isUrl ? "链接" : "文本"}
          </span>
        </div>
        <button
          type="button"
          aria-label="关闭跨端接力提示"
          onClick={() => setIncoming(null)}
          className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10 cursor-pointer"
        >
          <XIcon className="size-3.5" />
        </button>
      </div>

      {otpCode && (
        <div className="mt-2 flex items-center justify-between rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5">
          <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
            识别验证码
          </span>
          <span
            data-testid="handoff-otp-code"
            className="font-mono text-lg font-bold tracking-[0.2em] text-foreground"
          >
            {otpCode}
          </span>
        </div>
      )}

      {isImage && incoming.blobUrl ? (
        <div className="mt-2 space-y-1">
          <img
            src={incoming.blobUrl}
            alt={incoming.fileName || incoming.text}
            className="max-h-28 w-full rounded-xl border border-border/50 object-cover"
          />
          <p className="flex items-center gap-1 truncate text-[10px] text-muted-foreground">
            <ImageIcon className="size-3 text-sky-500" />
            {incoming.fileName || incoming.text}
          </p>
        </div>
      ) : isFile ? (
        <div className="mt-2 flex items-center gap-2 rounded-lg border border-border/50 bg-muted/35 px-2.5 py-1.5 text-[11px] text-foreground">
          <FileIcon className="size-3.5 shrink-0 text-violet-500" />
          <span className="truncate">{incoming.fileName || incoming.text}</span>
        </div>
      ) : (
        <p className="mt-2 line-clamp-2 break-all rounded-lg border border-border/50 bg-muted/35 px-2.5 py-1.5 text-[11px] text-foreground">
          {incoming.text}
        </p>
      )}

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        {incoming.blobUrl ? (
          <a
            href={`${incoming.blobUrl}?download=1`}
            download={incoming.fileName || "superhub-file"}
            className="inline-flex items-center gap-1 rounded-lg bg-black/[0.05] px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-black/[0.09] dark:bg-white/[0.08]"
          >
            <DownloadIcon className="size-3" />
            保存文件
          </a>
        ) : otpCode ? (
          <button
            type="button"
            onClick={() =>
              void handleCopy(otpCode, `已复制验证码 ${otpCode}`)
            }
            className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-90 cursor-pointer"
          >
            <ClipboardCopyIcon className="size-3" />
            一键复制验证码 {otpCode}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void handleCopy(incoming.text, "已复制到本机剪贴板")}
            className="inline-flex items-center gap-1 rounded-lg bg-black/[0.05] px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-black/[0.09] dark:bg-white/[0.08] cursor-pointer"
          >
            <ClipboardCopyIcon className="size-3" />
            复制
          </button>
        )}
        {isUrl && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleCastTV()}
            className="inline-flex items-center gap-1 rounded-lg bg-sky-500/15 px-2.5 py-1 text-[11px] font-semibold text-sky-600 hover:bg-sky-500/25 disabled:opacity-45 dark:text-sky-400 cursor-pointer"
          >
            <TvIcon className="size-3" />
            甩电视
          </button>
        )}
        <button
          type="button"
          onClick={handleRelayAI}
          className="ml-auto inline-flex items-center gap-1 rounded-lg bg-primary px-2.5 py-1 text-[11px] font-semibold text-primary-foreground hover:opacity-90 cursor-pointer"
        >
          <SparklesIcon className="size-3" />
          交给 AI
        </button>
      </div>
    </aside>
  );
}
