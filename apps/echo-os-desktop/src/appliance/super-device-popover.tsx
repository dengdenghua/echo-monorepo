import { useEffect, useRef, useState } from "react";
import { MonitorSmartphoneIcon, RadioIcon, XIcon } from "lucide-react";
import { toast } from "sonner";
import { playSystemSound } from "@/appliance/desktop-audio-feedback";
import type { LinkedDevice } from "@/appliance/device-link";
import { useDeviceDirectory } from "@/appliance/device-directory";
import { OPEN_EDGE_SUPERHUB_EVENT } from "@/appliance/edge-superhub-drawer";
import { phoneRequest, type PhoneFrame } from "@/appliance/phone-mirror-api";
import { useCrossDeviceClipboard } from "@/appliance/super-device-clipboard";
import { base64ToJpegFile } from "@/appliance/universal-edge-control";
import { dispatchTVCommand } from "@/core/tv/tv-os";
import { cn } from "@/lib/utils";
import {
  SuperDeviceContextBar,
  SuperDeviceQuickGuide,
} from "./super-device-popover-context";
import { SuperDeviceOrbitStage } from "./super-device-popover-orbit";
import {
  computeOrbitHint,
  formatDeviceTitle,
  useNearbyDiscovery,
  type ContextTab,
  type DragSource,
  type OrbitTarget,
  type PointerDragState,
} from "./super-device-popover-types";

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
  const onlinePhones = phones.filter((item) => item.online);
  const primaryPhone = onlinePhones[0] ?? phones[0];
  const hubCount =
    clipboard.state.items.length > 0
      ? clipboard.state.items.length
      : clipboard.state.latest
        ? 1
        : 0;
  const { nearbyDevices, discoveryScanning } = useNearbyDiscovery(open, phones);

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

  const orbitHint = computeOrbitHint(
    draggingSource,
    dropTarget,
    castUrlCandidate,
  );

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
            <SuperDeviceQuickGuide
              hostConnectUrl={hostConnectUrl}
              copiedHostUrl={copiedHostUrl}
              onlineCount={onlinePhones.length}
              discoveryScanning={discoveryScanning}
              onCopyHostUrl={() => {
                setCopiedHostUrl(true);
                window.setTimeout(() => setCopiedHostUrl(false), 1800);
              }}
            />
          )}

          {/* 3D 液态玻璃立体星图舞台（244px C位主舞台） */}
          <SuperDeviceOrbitStage
            stageRef={stageRef}
            desktopNodeRef={desktopNodeRef}
            aiNodeRef={aiNodeRef}
            tvNodeRef={tvNodeRef}
            discoveryScanning={discoveryScanning}
            dropTarget={dropTarget}
            onlinePhones={onlinePhones}
            hubCount={hubCount}
            liveTetherPath={liveTetherPath}
            pointerDrag={pointerDrag}
            primaryPhone={primaryPhone}
            nearbyDevices={nearbyDevices}
            orbitHint={orbitHint}
            hasLatestClipboard={!!clipboard.state.latest}
            suppressNextClickRef={suppressNextClickRef}
            onStartPointerDrag={startPointerDrag}
            onSetDraggingSource={setDraggingSource}
            onSetDropTarget={setDropTarget}
            onOrbitDrop={handleOrbitDrop}
            onRelayLatest={handleRelayLatest}
            onOpenAiPhoneRelay={(phone) => {
              setOpen(false);
              onRelayToWorkbench({
                title: `手机协同 · ${formatDeviceTitle(phone)}`,
                prompt: `我正在使用「${formatDeviceTitle(phone)}」，请协助我处理跨端任务。`,
              });
            }}
            onSelectTab={setContextTab}
            onCloseAndOpenDeviceLink={(intent) => {
              setOpen(false);
              onOpenDeviceLink(intent);
            }}
          />

          {/* 精简上下文胶囊控制台（告别重复三卡片堆叠） */}
          <SuperDeviceContextBar
            contextTab={contextTab}
            onSelectTab={setContextTab}
            hubCount={hubCount}
            primaryPhone={primaryPhone}
            busyAction={busyAction}
            castBoxOpen={castBoxOpen}
            castUrlDraft={castUrlDraft}
            latestClipboard={clipboard.state.latest}
            onSetCastUrlDraft={setCastUrlDraft}
            onClose={() => setOpen(false)}
            onOpenPhoneMirror={onOpenPhoneMirror}
            onOpenPhoneCollab={onOpenPhoneCollab}
            onOpenDeviceLink={onOpenDeviceLink}
            onCastPhoneToTV={handleCastPhoneToTV}
            onSnapPhoneToHub={handleSnapPhoneToHub}
            onOpenTV={onOpenTV}
            onOpenCastInput={handleOpenCastInput}
            onCastNoticeToTV={handleCastNoticeToTV}
            onCastUrl={handleCastUrl}
            onCopyLatest={handleCopyLatest}
            onRelayLatest={handleRelayLatest}
            onExpandEdgeHub={handleExpandEdgeHub}
          />
        </section>
      )}
    </div>
  );
}
