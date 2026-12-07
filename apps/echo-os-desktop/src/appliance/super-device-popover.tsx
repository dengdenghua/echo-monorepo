import { useEffect, useRef, useState } from "react";
import {
  BatteryChargingIcon,
  BatteryFullIcon,
  CameraIcon,
  CastIcon,
  ClipboardCopyIcon,
  Columns2Icon,
  MonitorSmartphoneIcon,
  MousePointerClickIcon,
  PackageIcon,
  RadioIcon,
  SendIcon,
  SmartphoneIcon,
  SparklesIcon,
  TvIcon,
  WifiIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";
import { authHeader } from "@/appliance/auth";
import { playSystemSound } from "@/appliance/desktop-audio-feedback";
import type { LinkedDevice } from "@/appliance/device-link";
import { useDeviceDirectory } from "@/appliance/device-directory";
import { OPEN_EDGE_SUPERHUB_EVENT } from "@/appliance/edge-superhub-drawer";
import { phoneRequest, type PhoneFrame } from "@/appliance/phone-mirror-api";
import { useCrossDeviceClipboard } from "@/appliance/super-device-clipboard";
import {
  base64ToJpegFile,
  TOGGLE_UNIVERSAL_EDGE_CONTROL_EVENT,
} from "@/appliance/universal-edge-control";
import { dispatchTVCommand } from "@/core/tv/tv-os";
import { cn } from "@/lib/utils";

type OrbitTarget = "desktop" | "tv" | "ai";
type ContextTab = "phone" | "tv" | "hub";
type DragSource =
  | { kind: "phone"; device: LinkedDevice }
  | { kind: "clipboard" }
  | { kind: "desktop" };

type NearbyDiscoveredDevice = {
  id: string;
  name: string;
  address?: string;
};

type PointerDragState = {
  key: string;
  source: DragSource;
  startX: number;
  startY: number;
  dx: number;
  dy: number;
  originX: number;
  originY: number;
  moved: boolean;
};

function formatDeviceTitle(device: LinkedDevice): string {
  return [device.brand, device.model].filter(Boolean).join(" ") || device.id;
}

export function SuperDevicePopover({
  open: controlledOpen,
  onOpenChange,
  onOpenTV,
  onOpenPhoneMirror,
  onOpenPhoneCollab,
  onOpenDeviceLink,
  onRelayToWorkbench,
  activeBrowserUrl,
}: {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onOpenTV: () => void;
  onOpenPhoneMirror: (device: LinkedDevice) => void;
  onOpenPhoneCollab: (device?: LinkedDevice) => void;
  onOpenDeviceLink: (intent?: "devices" | "phone-mirror") => void;
  onRelayToWorkbench: (payload: { prompt: string; title?: string }) => void;
  activeBrowserUrl?: string;
}) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(next);
    onOpenChange?.(next);
  };

  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const desktopNodeRef = useRef<HTMLDivElement>(null);
  const tvNodeRef = useRef<HTMLButtonElement>(null);
  const aiNodeRef = useRef<HTMLButtonElement>(null);

  const directory = useDeviceDirectory();
  const clipboard = useCrossDeviceClipboard(open);
  const [contextTab, setContextTab] = useState<ContextTab>("phone");
  const [castBoxOpen, setCastBoxOpen] = useState(false);
  const [castUrlDraft, setCastUrlDraft] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [draggingSource, setDraggingSource] = useState<DragSource | null>(null);
  const [dropTarget, setDropTarget] = useState<OrbitTarget | null>(null);
  const [pointerDrag, setPointerDrag] = useState<PointerDragState | null>(null);
  const [nearbyDevices, setNearbyDevices] = useState<NearbyDiscoveredDevice[]>(
    [],
  );
  const [discoveryScanning, setDiscoveryScanning] = useState(false);
  const [quickGuideOpen, setQuickGuideOpen] = useState(false);
  const [copiedHostUrl, setCopiedHostUrl] = useState(false);
  const lastSnapTargetRef = useRef<OrbitTarget | null>(null);
  const suppressNextClickRef = useRef(false);
  const hostConnectUrl =
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "http://localhost:18000";

  const phones =
    directory.status?.devices.filter((item) => item.platform === "android") ??
    [];
  const phonesRef = useRef(phones);
  phonesRef.current = phones;
  const onlinePhones = phones.filter((item) => item.online);
  const primaryPhone = onlinePhones[0] ?? phones[0];
  const hubCount =
    clipboard.state.items.length > 0
      ? clipboard.state.items.length
      : clipboard.state.latest
        ? 1
        : 0;

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      setContextTab(phones.length > 0 ? "phone" : "tv");
    } else {
      setPointerDrag(null);
      setDropTarget(null);
      setDraggingSource(null);
      setCastBoxOpen(false);
    }
  }, [open, phones.length]);

  useEffect(() => {
    if (!open) {
      setDiscoveryScanning(false);
      return;
    }
    let cancelled = false;
    let timer: number | undefined;
    let activeAbort: AbortController | null = null;
    const poll = () => {
      if (cancelled) return;
      const abort = new AbortController();
      activeAbort = abort;
      fetch("/api/appliance/device-link/discovery", {
        headers: authHeader(),
        signal: abort.signal,
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (cancelled || !data || abort.signal.aborted) return;
          setDiscoveryScanning(Boolean(data.available || data.scanning));
          if (!Array.isArray(data.devices)) return;
          const pairedIds = new Set(phonesRef.current.map((item) => item.id));
          const discovered = (data.devices as NearbyDiscoveredDevice[])
            .filter((item) => item?.id && !pairedIds.has(item.id))
            .slice(0, 2);
          setNearbyDevices(discovered);
        })
        .catch(() => {
          // Silent fallback when discovery is inactive.
        })
        .finally(() => {
          if (!cancelled) {
            timer = window.setTimeout(poll, 3000);
          }
        });
    };
    poll();
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
      activeAbort?.abort();
    };
  }, [open]);

  const castUrlCandidate =
    (clipboard.state.latest?.kind === "url"
      ? clipboard.state.latest.text
      : "") ||
    (activeBrowserUrl && /^https?:\/\//i.test(activeBrowserUrl)
      ? activeBrowserUrl
      : "");

  const handleOpenCastInput = () => {
    if (
      !castUrlDraft &&
      activeBrowserUrl &&
      /^https?:\/\//i.test(activeBrowserUrl)
    ) {
      setCastUrlDraft(activeBrowserUrl);
    }
    setCastBoxOpen((prev) => !prev);
  };

  const handleCastUrl = async () => {
    const trimmed = castUrlDraft.trim();
    if (!/^https?:\/\//i.test(trimmed)) {
      toast.error("请输入有效的 http/https 媒体或直播链接");
      return;
    }
    setBusyAction("cast-url");
    try {
      await dispatchTVCommand("cast.media_url", {
        url: trimmed,
        title: "来自 ECHO OS 甩屏",
      });
      playSystemSound("whoosh");
      toast.success("已推送至客厅电视播放");
      setCastUrlDraft("");
      setCastBoxOpen(false);
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "甩屏推送失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleCastNoticeToTV = async () => {
    const snippet = clipboard.state.latest?.text?.trim() || "ECHO OS 桌面已就绪";
    setBusyAction("cast-notice");
    try {
      await dispatchTVCommand("cast.notice", {
        title: "来自 ECHO OS 提醒",
        body: snippet.slice(0, 140),
        sourceDevice: "ECHO OS 桌面",
      });
      playSystemSound("pop");
      toast.success("已发送跨端轻提示到客厅电视");
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "发送提醒失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleCastPhoneToTV = async (device: LinkedDevice) => {
    setBusyAction(`cast-phone:${device.id}`);
    try {
      await dispatchTVCommand("cast.phone_mirror", {
        deviceId: device.id,
        deviceName: formatDeviceTitle(device),
        mode: "pip",
      });
      playSystemSound("chime");
      toast.success(`已将 ${formatDeviceTitle(device)} 投送至客厅电视画中画`);
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "手机投电视失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleSnapPhoneToHub = async (device: LinkedDevice) => {
    const label = formatDeviceTitle(device);
    setBusyAction(`snap-phone:${device.id}`);
    try {
      const snap = await phoneRequest<PhoneFrame>(device.id, "frame", {
        quality: 85,
      });
      if (!snap.jpeg) throw new Error("未获取到手机画面");
      if (!clipboard.uploadFile) {
        throw new Error("当前中转站暂不支持文件上传");
      }
      const file = base64ToJpegFile(
        snap.jpeg,
        `phone-snap-${Date.now()}.jpg`,
      );
      await clipboard.uploadFile(file, label, "android", "来自手机实时抓拍");
      playSystemSound("pop");
      toast.success(`已抓取「${label}」当前画面收入 AI 超级中转站`);
      setOpen(false);
      window.dispatchEvent(new CustomEvent(OPEN_EDGE_SUPERHUB_EVENT));
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "抓屏上传失败");
    } finally {
      setBusyAction(null);
    }
  };

  const handleCopyLatest = async () => {
    const latest = clipboard.state.latest;
    if (!latest) return;
    const text = latest.otpCode || latest.text;
    try {
      await navigator.clipboard.writeText(text);
      playSystemSound("snap");
      toast.success(
        latest.otpCode ? `已复制验证码 ${latest.otpCode}` : "已复制到剪贴板",
      );
    } catch {
      toast.error("当前浏览器限制写入剪贴板");
    }
  };

  const handleRelayLatest = () => {
    const latest = clipboard.state.latest;
    if (!latest) return;
    setOpen(false);
    playSystemSound("whoosh");
    onRelayToWorkbench({
      title: `跨端剪贴板 · ${latest.sourceDevice}`,
      prompt: `请基于我从「${latest.sourceDevice}」同步到跨端剪贴板的内容进行处理：\n\n${latest.text}`,
    });
  };

  const handleExpandEdgeHub = () => {
    setOpen(false);
    window.dispatchEvent(new CustomEvent(OPEN_EDGE_SUPERHUB_EVENT));
  };

  const executeOrbitAction = async (source: DragSource, target: OrbitTarget) => {
    if (source.kind === "phone") {
      const title = formatDeviceTitle(source.device);
      if (target === "desktop") {
        setOpen(false);
        playSystemSound("chime");
        onOpenPhoneCollab(source.device);
        toast.success(`已吸附连接 ${title} · 开启协同双栏`);
        return;
      }
      if (target === "tv") {
        await handleCastPhoneToTV(source.device);
        return;
      }
      setOpen(false);
      playSystemSound("whoosh");
      onRelayToWorkbench({
        title: `手机协同 · ${title}`,
        prompt: `我正在将「${title}」（当前页面：${source.device.currentApp || "桌面"}）接入 ECHO AI 工作台，请帮我处理手机上的内容或跨端任务。`,
      });
      return;
    }

    if (source.kind === "clipboard") {
      if (target === "ai") {
        handleRelayLatest();
        return;
      }
      if (target === "tv") {
        const latest = clipboard.state.latest;
        if (!latest) return;
        if (latest.kind === "url" && /^https?:\/\//i.test(latest.text)) {
          await dispatchTVCommand("cast.media_url", {
            url: latest.text,
            title: `来自 ${latest.sourceDevice}`,
          });
          playSystemSound("chime");
          toast.success("已将中转站链接甩到客厅电视");
        } else {
          await handleCastNoticeToTV();
        }
        return;
      }
      await handleCopyLatest();
      return;
    }

    if (source.kind === "desktop" && target === "tv") {
      if (castUrlCandidate) {
        await dispatchTVCommand("cast.media_url", {
          url: castUrlCandidate,
          title: "来自 ECHO OS 甩屏",
        });
        playSystemSound("chime");
        toast.success("已将当前链接一键甩到客厅电视");
      } else {
        await handleCastNoticeToTV();
      }
    }
  };

  const resolveDraggedSource = (event?: React.DragEvent): DragSource | null => {
    if (draggingSource) return draggingSource;
    const raw = event?.dataTransfer?.getData("text/plain");
    if (!raw) return null;
    if (raw === "clipboard") return { kind: "clipboard" };
    if (raw === "desktop") return { kind: "desktop" };
    if (raw.startsWith("phone:")) {
      const id = raw.slice("phone:".length);
      const found = phones.find((item) => item.id === id);
      if (found) return { kind: "phone", device: found };
    }
    return null;
  };

  const handleOrbitDrop = async (
    target: OrbitTarget,
    event: React.DragEvent,
  ) => {
    event.preventDefault();
    const source = resolveDraggedSource(event);
    setDropTarget(null);
    setDraggingSource(null);
    if (!source) return;
    await executeOrbitAction(source, target);
  };

  const hitTestOrbitTarget = (
    clientX: number,
    clientY: number,
  ): OrbitTarget | null => {
    const pad = 16;
    const checks: Array<[OrbitTarget, HTMLElement | null]> = [
      ["ai", aiNodeRef.current],
      ["tv", tvNodeRef.current],
      ["desktop", desktopNodeRef.current],
    ];
    for (const [target, el] of checks) {
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (
        clientX >= rect.left - pad &&
        clientX <= rect.right + pad &&
        clientY >= rect.top - pad &&
        clientY <= rect.bottom + pad
      ) {
        return target;
      }
    }
    return null;
  };

  useEffect(() => {
    if (!pointerDrag) return;
    const onMove = (event: PointerEvent) => {
      const dx = event.clientX - pointerDrag.startX;
      const dy = event.clientY - pointerDrag.startY;
      const moved = pointerDrag.moved || Math.hypot(dx, dy) > 6;
      setPointerDrag((prev) => (prev ? { ...prev, dx, dy, moved } : null));
      if (!moved) return;
      const hit = hitTestOrbitTarget(event.clientX, event.clientY);
      if (hit && hit !== lastSnapTargetRef.current) {
        playSystemSound("snap");
      }
      lastSnapTargetRef.current = hit;
      setDropTarget(hit);
    };
    const onUp = (event: PointerEvent) => {
      const current = pointerDrag;
      const hit = current.moved
        ? hitTestOrbitTarget(event.clientX, event.clientY)
        : null;
      setPointerDrag(null);
      setDraggingSource(null);
      setDropTarget(null);
      lastSnapTargetRef.current = null;
      if (current.moved) {
        suppressNextClickRef.current = true;
        window.setTimeout(() => {
          suppressNextClickRef.current = false;
        }, 50);
        if (hit) {
          void executeOrbitAction(current.source, hit);
        }
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp, { once: true });
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [pointerDrag]);

  const startPointerDrag = (
    key: string,
    source: DragSource,
    event: React.PointerEvent<HTMLElement>,
  ) => {
    if (event.button !== 0) return;
    const stageRect = stageRef.current?.getBoundingClientRect();
    const selfRect = event.currentTarget.getBoundingClientRect();
    const originX = stageRect
      ? ((selfRect.left + selfRect.width / 2 - stageRect.left) /
          Math.max(1, stageRect.width)) *
        340
      : 170;
    const originY = stageRect
      ? ((selfRect.top + selfRect.height / 2 - stageRect.top) /
          Math.max(1, stageRect.height)) *
        220
      : 164;
    lastSnapTargetRef.current = null;
    setDraggingSource(source);
    setPointerDrag({
      key,
      source,
      startX: event.clientX,
      startY: event.clientY,
      dx: 0,
      dy: 0,
      originX,
      originY,
      moved: false,
    });
  };

  const liveTetherPath = (() => {
    if (!pointerDrag?.moved) return null;
    const stageRect = stageRef.current?.getBoundingClientRect();
    const scaleX = stageRect ? 340 / Math.max(1, stageRect.width) : 1;
    const scaleY = stageRect ? 220 / Math.max(1, stageRect.height) : 1;
    const x2 = pointerDrag.originX + pointerDrag.dx * scaleX;
    const y2 = pointerDrag.originY + pointerDrag.dy * scaleY;
    const cx = (170 + x2) / 2;
    const cy = Math.min(108, y2) - 24;
    return `M 170 108 Q ${cx.toFixed(1)} ${cy.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}`;
  })();

  const orbitHint = (() => {
    if (!draggingSource) {
      return "按住球体向中心或目标球磁吸拖拽 · 点击球体切换下方控制";
    }
    if (draggingSource.kind === "phone") {
      const name = formatDeviceTitle(draggingSource.device);
      if (dropTarget === "desktop") return `松手即可：${name} 与电脑开启协同双栏`;
      if (dropTarget === "tv") return `松手即可：${name} 投屏到客厅电视画中画`;
      if (dropTarget === "ai") return `松手即可：将 ${name} 接入 ECHO AI 协同处理`;
      return `拖动中：将 ${name} 拖向目标光球松手即连`;
    }
    if (draggingSource.kind === "clipboard") {
      if (dropTarget === "tv") return "松手即可：将中转站内容甩上客厅电视";
      if (dropTarget === "ai") return "松手即可：将中转站内容交给 ECHO AI";
      return "拖动中：拖往电视或 ECHO AI 光球";
    }
    if (dropTarget === "tv") {
      return castUrlCandidate
        ? "松手即可：将当前网页链接甩到客厅电视"
        : "松手即可：向客厅电视发送桌面提醒";
    }
    return "拖动中：拖到客厅电视即可一键甩屏";
  })();

  const pillClass =
    "inline-flex items-center gap-1 rounded-xl border border-white/25 bg-white/45 px-2.5 py-1 text-[11px] font-medium text-foreground shadow-sm transition hover:bg-white/75 disabled:opacity-45 dark:border-white/10 dark:bg-white/[0.08] dark:hover:bg-white/[0.15] cursor-pointer";

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        data-testid="super-device-trigger"
        className={cn("mac-status-icon relative", open && "is-active")}
        aria-label="超级终端"
        aria-expanded={open}
        title="超级终端 · 3D 空间流转与多屏协同"
        onClick={() => setOpen(!open)}
      >
        <MonitorSmartphoneIcon className="size-[15px]" aria-hidden />
        {onlinePhones.length > 0 && (
          <span
            aria-hidden
            className="absolute right-1 top-1 size-1.5 rounded-full bg-emerald-500 ring-1 ring-background"
          />
        )}
      </button>

      {open && (
        <section
          data-testid="super-device-popover"
          aria-label="超级终端与多屏协同"
          data-liquid-surface="thick"
          style={{ width: "min(376px, calc(100vw - 24px))" }}
          className="mac-menu-dropdown right-0 top-[26px] z-50 rounded-3xl p-3"
        >
          {/* 极简顶栏 */}
          <div className="mb-2 flex items-center justify-between gap-2 px-0.5">
            <div className="flex items-center gap-2">
              <span className="grid size-6 place-items-center rounded-full bg-gradient-to-br from-sky-500 to-indigo-500 text-white shadow-sm">
                <RadioIcon className="size-3.5" aria-hidden />
              </span>
              <div>
                <h2 className="text-[12px] font-semibold leading-tight text-foreground">
                  超级终端
                </h2>
                <p className="text-[10px] leading-tight text-muted-foreground">
                  {onlinePhones.length} 台手机在线 · 客厅大屏就绪
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                data-testid="super-device-quick-guide-toggle"
                aria-expanded={quickGuideOpen}
                className={cn(
                  "whitespace-nowrap rounded-lg border px-2 py-0.5 text-[10px] font-medium transition cursor-pointer",
                  quickGuideOpen
                    ? "border-core/40 bg-core/15 text-core"
                    : "border-border/60 bg-background/60 text-foreground hover:bg-background",
                )}
                onClick={() => setQuickGuideOpen((prev) => !prev)}
              >
                30秒零配置
              </button>
              <button
                type="button"
                className="whitespace-nowrap rounded-lg border border-border/60 bg-background/60 px-2 py-0.5 text-[10px] font-medium text-foreground hover:bg-background cursor-pointer"
                onClick={() => {
                  setOpen(false);
                  onOpenDeviceLink("devices");
                }}
              >
                管理设备
              </button>
              <button
                type="button"
                aria-label="关闭超级终端"
                className="grid size-6 place-items-center rounded-full text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10 cursor-pointer"
                onClick={() => setOpen(false)}
              >
                <XIcon className="size-3.5" />
              </button>
            </div>
          </div>

          {quickGuideOpen && (
            <div
              data-testid="super-device-quick-guide"
              className="mb-2 space-y-1.5 rounded-2xl border border-core/25 bg-core/5 p-2.5 text-[10px] text-foreground"
            >
              <div className="flex items-center justify-between gap-2">
                <strong className="text-[11px] font-semibold">
                  30秒零配置配对指南
                </strong>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText?.(hostConnectUrl);
                    setCopiedHostUrl(true);
                    toast.success("已复制主机连接地址");
                    window.setTimeout(() => setCopiedHostUrl(false), 1800);
                  }}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-primary px-2 py-0.5 text-[10px] font-semibold text-primary-foreground transition hover:opacity-90 cursor-pointer"
                >
                  <ClipboardCopyIcon className="size-3" />
                  {copiedHostUrl ? "已复制" : "复制本机地址"}
                </button>
              </div>
              <div className="truncate rounded-lg border border-border/60 bg-background/80 px-2 py-1 font-mono text-[10px] text-muted-foreground">
                {hostConnectUrl}
              </div>
              <ol className="grid grid-cols-3 gap-1 text-[9.5px] leading-snug text-muted-foreground">
                <li className="rounded-lg bg-background/60 px-1.5 py-1">
                  <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                    ① 主机在线
                  </span>
                  <div className="truncate">中枢服务已就绪</div>
                </li>
                <li className="rounded-lg bg-background/60 px-1.5 py-1">
                  <span className="font-semibold text-foreground">
                    ② 扫码/信标
                  </span>
                  <div className="truncate">
                    {onlinePhones.length > 0
                      ? `已连接 ${onlinePhones.length} 台`
                      : discoveryScanning
                        ? "扫描局域网中"
                        : "打开管理设备扫码"}
                  </div>
                </li>
                <li className="rounded-lg bg-background/60 px-1.5 py-1">
                  <span className="font-semibold text-core">③ 闭环流转</span>
                  <div className="truncate">中转站 → AI 整理</div>
                </li>
              </ol>
            </div>
          )}

          {/* 3D 液态玻璃立体星图舞台（244px C位主舞台） */}
          <div
            ref={stageRef}
            data-testid="super-device-orbit"
            className="relative h-[244px] overflow-hidden rounded-2xl border border-white/30 bg-[radial-gradient(circle_at_50%_49%,rgba(56,189,248,0.18),rgba(139,92,246,0.11)_44%,rgba(24,24,27,0.06)_100%)] shadow-[inset_0_1px_0_rgba(255,255,255,0.55)] select-none dark:border-white/15 dark:bg-[radial-gradient(circle_at_50%_49%,rgba(56,189,248,0.22),rgba(139,92,246,0.15)_46%,rgba(2,6,23,0.82)_100%)]"
          >
            <svg
              aria-hidden
              viewBox="0 0 340 220"
              className="pointer-events-none absolute inset-0 h-full w-full"
            >
              <defs>
                <linearGradient id="orbitAiGrad" x1="1" y1="1" x2="0" y2="0">
                  <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.6" />
                  <stop offset="100%" stopColor="#a855f7" stopOpacity="0.95" />
                </linearGradient>
                <linearGradient id="orbitTvGrad" x1="0" y1="1" x2="1" y2="0">
                  <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.6" />
                  <stop offset="100%" stopColor="#22d3ee" stopOpacity="0.95" />
                </linearGradient>
              </defs>
              {/* 三层雷达同心圆 */}
              <circle
                cx="170"
                cy="108"
                r="48"
                fill="none"
                stroke="currentColor"
                strokeOpacity="0.11"
              />
              {discoveryScanning && (
                <g
                  data-testid="super-device-radar-sweep"
                  style={{ transformOrigin: "170px 108px" }}
                  className="animate-[spin_6s_linear_infinite]"
                >
                  <path
                    d="M170 108 L170 26 A82 82 0 0 1 241 67 Z"
                    fill="url(#orbitTvGrad)"
                    fillOpacity="0.14"
                  />
                </g>
              )}
              <circle
                cx="170"
                cy="108"
                r="82"
                fill="none"
                stroke="currentColor"
                strokeOpacity="0.08"
                strokeDasharray="4 5"
              />
              <circle
                cx="170"
                cy="108"
                r="116"
                fill="none"
                stroke="currentColor"
                strokeOpacity="0.05"
                strokeDasharray="3 6"
              />
              {/* 中心 -> 左上 AI 光球 */}
              <line
                x1="170"
                y1="108"
                x2="66"
                y2="46"
                stroke={
                  dropTarget === "ai" ? "url(#orbitAiGrad)" : "currentColor"
                }
                strokeOpacity={dropTarget === "ai" ? "1" : "0.18"}
                strokeWidth={dropTarget === "ai" ? "2.6" : "1.2"}
                strokeDasharray={dropTarget === "ai" ? undefined : "4 4"}
              />
              {/* 中心 -> 右上 客厅电视光球 */}
              <line
                x1="170"
                y1="108"
                x2="274"
                y2="46"
                stroke={
                  dropTarget === "tv" ? "url(#orbitTvGrad)" : "currentColor"
                }
                strokeOpacity={dropTarget === "tv" ? "1" : "0.18"}
                strokeWidth={dropTarget === "tv" ? "2.6" : "1.2"}
                strokeDasharray={dropTarget === "tv" ? undefined : "4 4"}
              />
              {/* 中心 -> 左下 手机光球 */}
              <line
                x1="170"
                y1="108"
                x2="66"
                y2="170"
                stroke={
                  dropTarget === "desktop" || onlinePhones.length > 0
                    ? "#10b981"
                    : "currentColor"
                }
                strokeOpacity={
                  dropTarget === "desktop"
                    ? "0.95"
                    : onlinePhones.length > 0
                      ? "0.4"
                      : "0.14"
                }
                strokeWidth={dropTarget === "desktop" ? "2.5" : "1.2"}
                strokeDasharray={dropTarget === "desktop" ? undefined : "4 4"}
              />
              {/* 中心 -> 右下 超级中转站光球 */}
              <line
                x1="170"
                y1="108"
                x2="274"
                y2="170"
                stroke="#f59e0b"
                strokeOpacity={hubCount > 0 ? "0.4" : "0.16"}
                strokeWidth="1.2"
                strokeDasharray="4 4"
              />
              {liveTetherPath && (
                <path
                  data-testid="orbit-live-tether"
                  d={liveTetherPath}
                  fill="none"
                  stroke={
                    dropTarget === "tv"
                      ? "#0ea5e9"
                      : dropTarget === "ai"
                        ? "#a855f7"
                        : "#10b981"
                  }
                  strokeWidth="3"
                  strokeLinecap="round"
                />
              )}
            </svg>

            {/* 中心主球：ECHO OS */}
            <div
              ref={desktopNodeRef}
              data-testid="orbit-node-desktop"
              draggable
              onPointerDown={(event) =>
                startPointerDrag("desktop", { kind: "desktop" }, event)
              }
              onDragStart={(event) => {
                event.dataTransfer.setData("text/plain", "desktop");
                setDraggingSource({ kind: "desktop" });
              }}
              onDragEnd={() => {
                setDraggingSource(null);
                setDropTarget(null);
              }}
              onDragOver={(event) => {
                event.preventDefault();
                if (dropTarget !== "desktop") setDropTarget("desktop");
              }}
              onDragLeave={() => {
                if (dropTarget === "desktop") setDropTarget(null);
              }}
              onDrop={(event) => void handleOrbitDrop("desktop", event)}
              style={
                pointerDrag?.key === "desktop" && pointerDrag.moved
                  ? {
                      transform: `translate(calc(-50% + ${pointerDrag.dx}px), calc(-50% + ${pointerDrag.dy}px)) scale(1.06)`,
                      zIndex: 30,
                    }
                  : undefined
              }
              title="本机桌面 · 接收手机磁吸开启协同双栏，或拖往客厅电视甩屏"
              className={cn(
                "absolute left-1/2 top-[48%] z-20 flex size-[76px] -translate-x-1/2 -translate-y-1/2 cursor-grab flex-col items-center justify-center rounded-full bg-gradient-to-b from-slate-700 via-slate-900 to-slate-950 text-white ring-2 ring-white/30 shadow-[inset_0_2px_5px_rgba(255,255,255,0.42),0_14px_30px_-8px_rgba(14,165,233,0.5)] transition-transform active:cursor-grabbing",
                dropTarget === "desktop" &&
                  "scale-110 ring-emerald-400 shadow-[0_0_28px_rgba(16,185,129,0.55)]",
              )}
            >
              <MonitorSmartphoneIcon className="size-5 text-sky-300" />
              <span className="mt-0.5 text-[10px] font-bold tracking-wide">
                ECHO OS
              </span>
            </div>

            {/* 左上球体：ECHO AI */}
            <button
              ref={aiNodeRef}
              type="button"
              data-testid="orbit-node-ai"
              aria-label="ECHO AI 协同球"
              onDragOver={(event) => {
                event.preventDefault();
                if (dropTarget !== "ai") setDropTarget("ai");
              }}
              onDragLeave={() => {
                if (dropTarget === "ai") setDropTarget(null);
              }}
              onDrop={(event) => void handleOrbitDrop("ai", event)}
              onClick={() => {
                if (clipboard.state.latest) {
                  handleRelayLatest();
                } else if (primaryPhone) {
                  setOpen(false);
                  onRelayToWorkbench({
                    title: `手机协同 · ${formatDeviceTitle(primaryPhone)}`,
                    prompt: `我正在使用「${formatDeviceTitle(primaryPhone)}」，请协助我处理跨端任务。`,
                  });
                } else {
                  setContextTab("hub");
                }
              }}
              className={cn(
                "absolute left-[26px] top-[18px] z-10 flex flex-col items-center gap-1 transition-transform cursor-pointer",
                dropTarget === "ai" && "scale-115",
              )}
            >
              <span
                className={cn(
                  "grid size-[52px] place-items-center rounded-full bg-gradient-to-br from-violet-400 via-purple-500 to-fuchsia-600 text-white shadow-[inset_0_2px_4px_rgba(255,255,255,0.55),0_10px_24px_-6px_rgba(168,85,247,0.55)] ring-1 ring-white/35",
                  dropTarget === "ai" &&
                    "ring-4 ring-violet-300/75 shadow-[0_0_24px_rgba(168,85,247,0.8)]",
                )}
              >
                <SparklesIcon className="size-5" />
              </span>
              <span className="text-[10px] font-semibold text-foreground drop-shadow-xs">
                ECHO AI
              </span>
            </button>

            {/* 右上球体：客厅电视 */}
            <button
              ref={tvNodeRef}
              type="button"
              data-testid="orbit-node-tv"
              aria-label="客厅电视协同球"
              onDragOver={(event) => {
                event.preventDefault();
                if (dropTarget !== "tv") setDropTarget("tv");
              }}
              onDragLeave={() => {
                if (dropTarget === "tv") setDropTarget(null);
              }}
              onDrop={(event) => void handleOrbitDrop("tv", event)}
              onClick={() => setContextTab("tv")}
              className={cn(
                "absolute right-[26px] top-[18px] z-10 flex flex-col items-center gap-1 transition-transform cursor-pointer",
                dropTarget === "tv" && "scale-115",
              )}
            >
              <span
                className={cn(
                  "grid size-[52px] place-items-center rounded-full bg-gradient-to-br from-sky-400 via-blue-500 to-cyan-600 text-white shadow-[inset_0_2px_4px_rgba(255,255,255,0.55),0_10px_24px_-6px_rgba(14,165,233,0.55)] ring-1 ring-white/35",
                  dropTarget === "tv" &&
                    "ring-4 ring-sky-300/80 shadow-[0_0_24px_rgba(14,165,233,0.85)]",
                )}
              >
                <TvIcon className="size-5" />
              </span>
              <span className="text-[10px] font-semibold text-foreground drop-shadow-xs">
                客厅电视
              </span>
            </button>

            {/* 左下球体：手机节点（环形电量弧线） */}
            {primaryPhone ? (
              <button
                type="button"
                data-testid={`orbit-node-phone-${primaryPhone.id}`}
                draggable={primaryPhone.online}
                onPointerDown={(event) => {
                  if (primaryPhone.online) {
                    startPointerDrag(
                      `phone:${primaryPhone.id}`,
                      { kind: "phone", device: primaryPhone },
                      event,
                    );
                  }
                }}
                onDragStart={(event) => {
                  event.dataTransfer.setData(
                    "text/plain",
                    `phone:${primaryPhone.id}`,
                  );
                  setDraggingSource({ kind: "phone", device: primaryPhone });
                }}
                onDragEnd={() => {
                  setDraggingSource(null);
                  setDropTarget(null);
                }}
                onClick={() => {
                  if (suppressNextClickRef.current) return;
                  setContextTab("phone");
                }}
                style={
                  pointerDrag?.key === `phone:${primaryPhone.id}` &&
                  pointerDrag.moved
                    ? {
                        transform: `translate3d(${pointerDrag.dx}px, ${pointerDrag.dy}px, 0) scale(1.08)`,
                        zIndex: 30,
                      }
                    : undefined
                }
                title={
                  primaryPhone.online
                    ? "拖向 ECHO OS 或 客厅电视 一拉即合，或点击切换手机面板"
                    : "设备离线"
                }
                className="absolute bottom-[28px] left-[22px] z-10 flex w-[76px] flex-col items-center gap-1 transition-transform cursor-grab active:cursor-grabbing"
              >
                <span className="relative grid size-[52px] place-items-center">
                  {primaryPhone.battery !== null && (
                    <svg
                      aria-hidden
                      viewBox="0 0 60 60"
                      className="pointer-events-none absolute -inset-1 size-[60px] -rotate-90"
                    >
                      <circle
                        cx="30"
                        cy="30"
                        r="27"
                        fill="none"
                        stroke="currentColor"
                        strokeOpacity="0.14"
                        strokeWidth="2.5"
                      />
                      <circle
                        cx="30"
                        cy="30"
                        r="27"
                        fill="none"
                        stroke="#10b981"
                        strokeWidth="2.5"
                        strokeLinecap="round"
                        strokeDasharray={`${Math.round((primaryPhone.battery / 100) * 169.6)} 170`}
                      />
                    </svg>
                  )}
                  <span
                    className={cn(
                      "grid size-[50px] place-items-center rounded-full text-white shadow-[inset_0_2px_4px_rgba(255,255,255,0.5),0_10px_22px_-6px_rgba(16,185,129,0.55)] ring-1 ring-white/35",
                      primaryPhone.online
                        ? "bg-gradient-to-br from-emerald-400 via-teal-500 to-cyan-600"
                        : "bg-slate-500/75 opacity-70",
                    )}
                  >
                    <SmartphoneIcon className="size-5" />
                  </span>
                  <span
                    aria-hidden
                    className={cn(
                      "absolute bottom-0.5 right-0.5 size-2.5 rounded-full border-2 border-background",
                      primaryPhone.online ? "bg-emerald-400" : "bg-slate-400",
                    )}
                  />
                </span>
                <span className="max-w-full truncate text-[10px] font-semibold text-foreground">
                  {formatDeviceTitle(primaryPhone)}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onOpenDeviceLink("phone-mirror");
                }}
                className="absolute bottom-[28px] left-[22px] z-10 flex w-[76px] flex-col items-center gap-1 cursor-pointer"
              >
                <span className="grid size-[50px] place-items-center rounded-full border border-dashed border-emerald-500/50 bg-emerald-500/10 text-emerald-600 backdrop-blur-md transition hover:bg-emerald-500/20 dark:text-emerald-300">
                  <SmartphoneIcon className="size-4" />
                </span>
                <span className="text-[10px] font-medium text-foreground">
                  + 配对手机
                </span>
              </button>
            )}

            {/* 右下球体：AI 超级中转站 */}
            <button
              type="button"
              data-testid="orbit-node-clipboard"
              draggable={hubCount > 0}
              onPointerDown={(event) => {
                if (hubCount > 0) {
                  startPointerDrag("clipboard", { kind: "clipboard" }, event);
                }
              }}
              onDragStart={(event) => {
                event.dataTransfer.setData("text/plain", "clipboard");
                setDraggingSource({ kind: "clipboard" });
              }}
              onDragEnd={() => {
                setDraggingSource(null);
                setDropTarget(null);
              }}
              onClick={() => {
                if (suppressNextClickRef.current) return;
                setContextTab("hub");
              }}
              style={
                pointerDrag?.key === "clipboard" && pointerDrag.moved
                  ? {
                      transform: `translate3d(${pointerDrag.dx}px, ${pointerDrag.dy}px, 0) scale(1.08)`,
                      zIndex: 30,
                    }
                  : undefined
              }
              title="拖动到 ECHO AI 或客厅电视，或点击查看快捷中转与右侧抽屉"
              className="absolute bottom-[28px] right-[26px] z-10 flex w-[68px] flex-col items-center gap-1 transition-transform cursor-grab active:cursor-grabbing"
            >
              <span className="relative grid size-[50px] place-items-center rounded-full bg-gradient-to-br from-amber-400 via-orange-500 to-rose-500 text-white shadow-[inset_0_2px_4px_rgba(255,255,255,0.55),0_10px_22px_-6px_rgba(245,158,11,0.55)] ring-1 ring-white/35">
                <PackageIcon className="size-5" />
                {hubCount > 0 && (
                  <span className="absolute -right-0.5 -top-0.5 grid min-w-[16px] h-4 place-items-center rounded-full bg-background px-1 text-[9px] font-bold text-amber-600 shadow-xs ring-1 ring-amber-400/50 dark:text-amber-300">
                    {hubCount}
                  </span>
                )}
              </span>
              <span className="text-[10px] font-semibold text-foreground">
                中转站
              </span>
            </button>

            {/* 顶部中央外圈：附近无感发现设备胶囊 */}
            {nearbyDevices.length > 0 && (
              <div className="absolute left-1/2 top-2 z-10 flex -translate-x-1/2 items-center gap-1">
                {nearbyDevices.map((nearby) => (
                  <button
                    key={nearby.id}
                    type="button"
                    data-testid={`orbit-node-nearby-${nearby.id}`}
                    onClick={() => {
                      setOpen(false);
                      onOpenDeviceLink("devices");
                    }}
                    className="inline-flex items-center gap-1 rounded-full border border-dashed border-sky-400/75 bg-sky-500/18 px-2 py-0.5 text-[9px] font-medium text-sky-700 backdrop-blur-md hover:bg-sky-500/28 dark:text-sky-200 cursor-pointer"
                    title={
                      nearby.address
                        ? `局域网自动发现 ${nearby.address} · 点击秒连`
                        : "附近发现设备 · 点击秒连"
                    }
                  >
                    <WifiIcon className="size-2.5 animate-pulse" />
                    附近 · {nearby.name} · 秒连
                  </button>
                ))}
              </div>
            )}

            <p
              data-testid="super-device-orbit-hint"
              className="pointer-events-none absolute inset-x-3 bottom-1.5 z-10 truncate text-center text-[10px] text-muted-foreground"
            >
              {orbitHint}
            </p>
          </div>

          {/* 精简上下文胶囊控制台（告别重复三卡片堆叠） */}
          <div
            data-testid="super-device-context-bar"
            className="mt-2 rounded-2xl border border-white/25 bg-background/55 p-2 backdrop-blur-xl dark:border-white/10 dark:bg-white/[0.04]"
          >
            <div className="mb-2 flex items-center gap-1 rounded-xl bg-black/[0.04] p-0.5 dark:bg-white/[0.05]">
              {(
                [
                  ["phone", "手机"],
                  ["tv", "客厅电视"],
                  ["hub", `中转站${hubCount ? ` · ${hubCount}` : ""}`],
                ] as const
              ).map(([tabKey, label]) => (
                <button
                  key={tabKey}
                  type="button"
                  onClick={() => setContextTab(tabKey)}
                  className={cn(
                    "flex-1 rounded-lg py-1 text-[10px] font-semibold transition cursor-pointer",
                    contextTab === tabKey
                      ? "bg-background text-foreground shadow-xs dark:bg-white/15"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>

            {contextTab === "phone" && (
              <div>
                {primaryPhone ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between px-1 text-[10px] text-muted-foreground">
                      <span className="truncate font-semibold text-foreground">
                        {formatDeviceTitle(primaryPhone)}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <span>{primaryPhone.online ? "在线" : "离线"}</span>
                        {primaryPhone.battery !== null && (
                          <span className="inline-flex items-center gap-0.5">
                            {primaryPhone.charging ? (
                              <BatteryChargingIcon className="size-3 text-emerald-500" />
                            ) : (
                              <BatteryFullIcon className="size-3" />
                            )}
                            {primaryPhone.battery}%
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        disabled={!primaryPhone.online}
                        onClick={() => {
                          setOpen(false);
                          onOpenPhoneMirror(primaryPhone);
                        }}
                        className="inline-flex items-center gap-1 rounded-xl bg-primary/14 px-2.5 py-1 text-[11px] font-semibold text-primary hover:bg-primary/22 disabled:opacity-45 cursor-pointer"
                      >
                        <SmartphoneIcon className="size-3" />
                        镜像操控
                      </button>
                      <button
                        type="button"
                        disabled={!primaryPhone.online}
                        onClick={() => {
                          setOpen(false);
                          onOpenPhoneCollab(primaryPhone);
                        }}
                        className={pillClass}
                      >
                        <Columns2Icon className="size-3" />
                        协同双栏
                      </button>
                      <button
                        type="button"
                        disabled={
                          !primaryPhone.online ||
                          busyAction === `cast-phone:${primaryPhone.id}`
                        }
                        onClick={() => void handleCastPhoneToTV(primaryPhone)}
                        className={pillClass}
                      >
                        <TvIcon className="size-3" />
                        投电视
                      </button>
                      <button
                        type="button"
                        data-testid="super-device-edge-control-btn"
                        disabled={!primaryPhone.online}
                        onClick={() => {
                          setOpen(false);
                          window.dispatchEvent(
                            new CustomEvent(TOGGLE_UNIVERSAL_EDGE_CONTROL_EVENT, {
                              detail: {
                                enabled: true,
                                engage: true,
                                deviceId: primaryPhone.id,
                              },
                            }),
                          );
                        }}
                        className={pillClass}
                      >
                        <MousePointerClickIcon className="size-3" />
                        键鼠穿越
                      </button>
                      <button
                        type="button"
                        data-testid="super-device-snap-phone-btn"
                        disabled={
                          !primaryPhone.online ||
                          busyAction === `snap-phone:${primaryPhone.id}`
                        }
                        onClick={() => void handleSnapPhoneToHub(primaryPhone)}
                        className={pillClass}
                      >
                        <CameraIcon className="size-3" />
                        抓屏入中转站
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2 px-1 py-0.5">
                    <span className="text-[11px] text-muted-foreground">
                      配对手机后可镜像、拖文件、验证码直通
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onOpenDeviceLink("phone-mirror");
                      }}
                      className="shrink-0 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 px-2.5 py-1 text-[11px] font-semibold text-white shadow-xs hover:opacity-90 cursor-pointer"
                    >
                      扫码配对
                    </button>
                  </div>
                )}
              </div>
            )}

            {contextTab === "tv" && (
              <div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onOpenTV();
                    }}
                    className={pillClass}
                  >
                    <TvIcon className="size-3" />
                    进入大屏
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenCastInput}
                    className={cn(
                      pillClass,
                      castBoxOpen && "bg-primary text-primary-foreground",
                    )}
                  >
                    <CastIcon className="size-3" />
                    甩屏播片
                  </button>
                  <button
                    type="button"
                    disabled={busyAction === "cast-notice"}
                    onClick={() => void handleCastNoticeToTV()}
                    className={pillClass}
                  >
                    <SendIcon className="size-3" />
                    发提醒
                  </button>
                </div>
                {castBoxOpen && (
                  <div className="mt-2 flex items-center gap-1.5">
                    <input
                      type="url"
                      aria-label="甩屏播放链接"
                      placeholder="输入 http/https 视频或直播链接…"
                      value={castUrlDraft}
                      onChange={(e) => setCastUrlDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void handleCastUrl();
                      }}
                      className="min-w-0 flex-1 rounded-xl border border-border bg-background/85 px-2.5 py-1 text-[11px] text-foreground outline-none focus:border-primary"
                    />
                    <button
                      type="button"
                      disabled={busyAction === "cast-url"}
                      onClick={() => void handleCastUrl()}
                      className="shrink-0 rounded-xl bg-primary px-2.5 py-1 text-[11px] font-medium text-primary-foreground hover:opacity-90 disabled:opacity-45 cursor-pointer"
                    >
                      播放
                    </button>
                  </div>
                )}
              </div>
            )}

            {contextTab === "hub" && (
              <div className="space-y-1.5">
                {clipboard.state.latest ? (
                  <>
                    <p className="line-clamp-1 break-all px-1 text-[11px] text-foreground">
                      <span className="mr-1 text-[10px] text-muted-foreground">
                        [{clipboard.state.latest.sourceDevice}]
                      </span>
                      {clipboard.state.latest.text}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleCopyLatest()}
                        className={pillClass}
                      >
                        <ClipboardCopyIcon className="size-3" />
                        复制
                      </button>
                      <button
                        type="button"
                        onClick={handleRelayLatest}
                        className="inline-flex items-center gap-1 rounded-xl bg-primary/14 px-2.5 py-1 text-[11px] font-semibold text-primary hover:bg-primary/22 cursor-pointer"
                      >
                        <SparklesIcon className="size-3" />
                        带入 AI
                      </button>
                      <button
                        type="button"
                        onClick={handleExpandEdgeHub}
                        className={cn(pillClass, "ml-auto")}
                      >
                        <PackageIcon className="size-3 text-amber-500" />
                        展开贴边中转站
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="flex items-center justify-between gap-2 px-1 py-0.5">
                    <span className="text-[11px] text-muted-foreground">
                      中转站暂无内容，右侧边栏可拖放暂存
                    </span>
                    <button
                      type="button"
                      onClick={handleExpandEdgeHub}
                      className={pillClass}
                    >
                      <PackageIcon className="size-3 text-amber-500" />
                      打开中转站
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
