import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeftIcon,
  CameraIcon,
  CircleIcon,
  KeyboardIcon,
  MousePointerClickIcon,
  SmartphoneIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";
import { playSystemSound } from "@/appliance/desktop-audio-feedback";
import { useDeviceDirectory } from "@/appliance/device-directory";
import { OPEN_EDGE_SUPERHUB_EVENT } from "@/appliance/edge-superhub-drawer";
import { phoneRequest, type PhoneFrame } from "@/appliance/phone-mirror-api";
import {
  pushCrossDeviceClipboard,
  uploadCrossDeviceClipboardFile,
} from "@/appliance/super-device-clipboard";
import { cn } from "@/lib/utils";

export const UNIVERSAL_EDGE_CONTROL_STORAGE_KEY =
  "echo.universal-edge-control.v1";
export const TOGGLE_UNIVERSAL_EDGE_CONTROL_EVENT =
  "echo:toggle-universal-edge-control";

export type UniversalEdgeToggleDetail = {
  enabled?: boolean;
  edge?: "left" | "right";
  engage?: boolean;
  deviceId?: string;
};

type EdgeControlPrefs = {
  enabled: boolean;
  edge: "left" | "right";
};

function readPrefs(): EdgeControlPrefs {
  try {
    const raw = window.localStorage.getItem(UNIVERSAL_EDGE_CONTROL_STORAGE_KEY);
    if (!raw) return { enabled: true, edge: "left" };
    const parsed = JSON.parse(raw) as Partial<EdgeControlPrefs>;
    return {
      enabled: parsed.enabled !== false,
      edge: parsed.edge === "right" ? "right" : "left",
    };
  } catch {
    return { enabled: true, edge: "left" };
  }
}

export function base64ToJpegFile(base64: string, fileName: string): File {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new File([bytes], fileName, { type: "image/jpeg" });
}

/**
 * Universal Edge Control ("键鼠穿越"):
 * Hovering against the configured desktop edge (or pressing Alt+Shift+P / clicking "键鼠穿越"
 * in SuperDevice) hands mouse pointer + keyboard typing straight to the paired online phone.
 */
export function UniversalEdgeControl() {
  const directory = useDeviceDirectory();
  const [prefs, setPrefs] = useState<EdgeControlPrefs>(() =>
    typeof window !== "undefined" ? readPrefs() : { enabled: true, edge: "left" },
  );
  const [preferredDeviceId, setPreferredDeviceId] = useState<string>("");
  const [engaged, setEngaged] = useState(false);
  const [busySnap, setBusySnap] = useState(false);
  const [kvmPeer, setKvmPeer] = useState<{ host: string; port: number; name: string } | null>(null);
  const dwellTimerRef = useRef<number>(0);
  const swipeStartRef = useRef<{ x: number; y: number; at: number } | null>(null);
  const imeInputRef = useRef<HTMLTextAreaElement>(null);
  const composingRef = useRef(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const kvm = (
      window as unknown as {
        echo?: {
          kvm?: {
            getState?: () => Promise<{ peer?: { host: string; port: number; name: string } | null }>;
          };
        };
      }
    ).echo?.kvm;
    if (!kvm?.getState) return;
    let alive = true;
    const syncKvm = () => {
      void kvm
        .getState?.()
        .then((st) => {
          if (alive) setKvmPeer(st?.peer ?? null);
        })
        .catch(() => {});
    };
    syncKvm();
    const timer = window.setInterval(syncKvm, 4000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  const onlinePhones =
    directory.status?.devices.filter(
      (item) => item.platform === "android" && item.online,
    ) ?? [];
  const activePhone =
    onlinePhones.find((item) => item.id === preferredDeviceId) ?? onlinePhones[0];
  const hasRemoteTarget = Boolean(activePhone || kvmPeer);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        UNIVERSAL_EDGE_CONTROL_STORAGE_KEY,
        JSON.stringify(prefs),
      );
    } catch {
      // Ignore storage quota errors in restricted WebViews.
    }
  }, [prefs]);

  useEffect(() => {
    if (!hasRemoteTarget && engaged) {
      setEngaged(false);
    }
  }, [hasRemoteTarget, engaged]);

  const sendControl = useCallback(
    async (args: Record<string, unknown>) => {
      if (kvmPeer && !activePhone) {
        const kvm = (
          window as unknown as {
            echo?: { kvm?: { sendEvent?: (evt: Record<string, unknown>) => Promise<{ ok?: boolean }> } };
          }
        ).echo?.kvm;
        if (kvm?.sendEvent) {
          await kvm.sendEvent(args).catch(() => {});
        }
        return;
      }
      if (!activePhone) return;
      try {
        await phoneRequest(activePhone.id, "control", {
          ...args,
          edge_control: true,
        });
      } catch (failure) {
        toast.error(
          failure instanceof Error ? failure.message : "手机操控发送失败",
        );
      }
    },
    [activePhone, kvmPeer],
  );

  const handleSnapToHub = useCallback(async () => {
    if (!activePhone || busySnap) return;
    setBusySnap(true);
    try {
      const snap = await phoneRequest<PhoneFrame>(activePhone.id, "frame", {
        quality: 85,
      });
      if (!snap.jpeg) {
        throw new Error("未获取到手机画面");
      }
      const deviceName =
        [activePhone.brand, activePhone.model].filter(Boolean).join(" ") ||
        activePhone.id;
      const file = base64ToJpegFile(
        snap.jpeg,
        `phone-snap-${Date.now()}.jpg`,
      );
      await uploadCrossDeviceClipboardFile(
        file,
        deviceName,
        "android",
        "来自键鼠穿越实时抓拍",
      );
      playSystemSound("pop");
      toast.success("已抓取手机当前画面到 AI 超级中转站");
      setEngaged(false);
      window.dispatchEvent(new CustomEvent(OPEN_EDGE_SUPERHUB_EVENT));
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "抓屏失败");
    } finally {
      setBusySnap(false);
    }
  }, [activePhone, busySnap]);

  useEffect(() => {
    const onToggle = (event: Event) => {
      const detail = (event as CustomEvent<UniversalEdgeToggleDetail>).detail;
      if (detail?.deviceId) setPreferredDeviceId(detail.deviceId);
      setPrefs((prev) => ({
        enabled: detail?.enabled ?? prev.enabled,
        edge: detail?.edge ?? prev.edge,
      }));
      if (detail?.engage !== undefined) {
        setEngaged(detail.engage);
        if (detail.engage) playSystemSound("whoosh");
      }
    };
    window.addEventListener(TOGGLE_UNIVERSAL_EDGE_CONTROL_EVENT, onToggle);
    return () =>
      window.removeEventListener(TOGGLE_UNIVERSAL_EDGE_CONTROL_EVENT, onToggle);
  }, []);

  useEffect(() => {
    if (!prefs.enabled || !hasRemoteTarget || engaged) return;
    const onPointerMove = (event: PointerEvent) => {
      const atEdge =
        prefs.edge === "left"
          ? event.clientX <= 4
          : event.clientX >= window.innerWidth - 5;
      if (atEdge) {
        if (!dwellTimerRef.current) {
          dwellTimerRef.current = window.setTimeout(() => {
            dwellTimerRef.current = 0;
            playSystemSound("whoosh");
            setEngaged(true);
          }, 220);
        }
      } else if (dwellTimerRef.current) {
        window.clearTimeout(dwellTimerRef.current);
        dwellTimerRef.current = 0;
      }
    };
    window.addEventListener("pointermove", onPointerMove);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      if (dwellTimerRef.current) {
        window.clearTimeout(dwellTimerRef.current);
        dwellTimerRef.current = 0;
      }
    };
  }, [prefs.enabled, prefs.edge, hasRemoteTarget, engaged]);

  useEffect(() => {
    if (!engaged) return;
    imeInputRef.current?.focus({ preventScroll: true });
  }, [engaged]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.altKey &&
        event.shiftKey &&
        event.key.toLowerCase() === "p" &&
        hasRemoteTarget
      ) {
        event.preventDefault();
        setEngaged((prev) => {
          playSystemSound(prev ? "snap" : "whoosh");
          return !prev;
        });
        return;
      }
      if (!engaged || !hasRemoteTarget) return;
      if (event.isComposing || event.key === "Process") return;
      if (event.key === "Escape") {
        event.preventDefault();
        playSystemSound("snap");
        setEngaged(false);
        return;
      }
      if (event.altKey && event.key === "ArrowLeft") {
        event.preventDefault();
        void sendControl({ action: "back" });
        return;
      }
      if (event.altKey && event.key.toLowerCase() === "h") {
        event.preventDefault();
        void sendControl({ action: "home" });
        return;
      }
      if (event.altKey && event.key === "Tab") {
        event.preventDefault();
        void sendControl({ action: "recents" });
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "v") {
        event.preventDefault();
        void (async () => {
          const text = navigator.clipboard?.readText
            ? (await navigator.clipboard.readText()).trim()
            : "";
          if (!text) return;
          await sendControl({ action: "edit", command: "insert", text });
          void pushCrossDeviceClipboard(text, "ECHO OS", "desktop").catch(() => {});
          toast.success("已粘贴到手机焦点输入框");
        })();
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        void sendControl({ action: "edit", command: "enter" });
        return;
      }
      if (event.key === "Backspace") {
        event.preventDefault();
        void sendControl({ action: "edit", command: "delete_backward" });
        return;
      }
      if (
        event.target !== imeInputRef.current &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        event.key.length === 1
      ) {
        event.preventDefault();
        void sendControl({ action: "edit", command: "insert", text: event.key });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [engaged, hasRemoteTarget, sendControl]);

  if (!prefs.enabled || !hasRemoteTarget) return null;

  const phoneName = activePhone
    ? [activePhone.brand, activePhone.model].filter(Boolean).join(" ") ||
      activePhone.id
    : `${kvmPeer?.name || kvmPeer?.host || "LAN Peer"} (KVM)`;

  if (!engaged) {
    return (
      <div
        data-testid="universal-edge-rail"
        title={`贴边停留或按 Alt+Shift+P 键鼠穿越至 ${phoneName}`}
        className={cn(
          "pointer-events-none fixed top-1/2 z-[84] h-28 w-1 -translate-y-1/2 rounded-full bg-gradient-to-b from-sky-400/75 via-indigo-400/80 to-violet-500/75 shadow-[0_0_12px_rgba(56,189,248,0.6)] opacity-60",
          prefs.edge === "left" ? "left-0" : "right-0",
        )}
      />
    );
  }

  return (
    <div
      data-testid="universal-edge-overlay"
      className="fixed inset-0 z-[92] flex flex-col items-center justify-between bg-black/35 p-4 backdrop-blur-[3px]"
    >
      <div
        data-liquid-surface="thick"
        className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/25 bg-background/90 px-3.5 py-2 text-xs text-foreground shadow-2xl backdrop-blur-2xl"
      >
        <span className="inline-flex items-center gap-1.5 font-semibold">
          <span className="size-2 animate-pulse rounded-full bg-emerald-400" />
          <SmartphoneIcon className="size-3.5 text-sky-500" />
          键鼠已穿越至 {phoneName}
        </span>
        <span className="hidden text-[11px] text-muted-foreground sm:inline">
          · Esc 切回桌面 · Alt+← 返回 · Alt+H 主页 · Ctrl+V 粘贴
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => void sendControl({ action: "back" })}
            className="inline-flex items-center gap-1 rounded-lg bg-black/[0.06] px-2 py-1 text-[11px] hover:bg-black/[0.1] dark:bg-white/10 cursor-pointer"
          >
            <ArrowLeftIcon className="size-3" />
            返回
          </button>
          <button
            type="button"
            onClick={() => void sendControl({ action: "home" })}
            className="inline-flex items-center gap-1 rounded-lg bg-black/[0.06] px-2 py-1 text-[11px] hover:bg-black/[0.1] dark:bg-white/10 cursor-pointer"
          >
            <CircleIcon className="size-3" />
            主页
          </button>
          <button
            type="button"
            onClick={() => void sendControl({ action: "recents" })}
            className="inline-flex items-center gap-1 rounded-lg bg-black/[0.06] px-2 py-1 text-[11px] hover:bg-black/[0.1] dark:bg-white/10 cursor-pointer"
          >
            <SquareIcon className="size-3" />
            最近
          </button>
          <button
            type="button"
            disabled={busySnap}
            onClick={() => void handleSnapToHub()}
            className="inline-flex items-center gap-1 rounded-lg bg-amber-500/15 px-2 py-1 text-[11px] font-medium text-amber-600 hover:bg-amber-500/25 dark:text-amber-300 cursor-pointer"
          >
            <CameraIcon className="size-3" />
            抓屏入中转站
          </button>
          <button
            type="button"
            onClick={() =>
              setPrefs((prev) => ({
                ...prev,
                edge: prev.edge === "left" ? "right" : "left",
              }))
            }
            className="inline-flex items-center gap-1 rounded-lg bg-black/[0.06] px-2 py-1 text-[11px] hover:bg-black/[0.1] dark:bg-white/10 cursor-pointer"
          >
            {prefs.edge === "left" ? "左侧触发" : "右侧触发"}
          </button>
          <button
            type="button"
            onClick={() => {
              playSystemSound("snap");
              setEngaged(false);
            }}
            className="inline-flex items-center gap-1 rounded-lg bg-rose-500/15 px-2 py-1 text-[11px] font-semibold text-rose-600 hover:bg-rose-500/25 dark:text-rose-300 cursor-pointer"
          >
            <XIcon className="size-3" />
            切回桌面
          </button>
        </div>
      </div>

      <textarea
        ref={imeInputRef}
        data-testid="universal-edge-ime-input"
        aria-label="键鼠穿越中文输入代理"
        className="sr-only"
        onCompositionStart={() => {
          composingRef.current = true;
        }}
        onCompositionEnd={(event) => {
          composingRef.current = false;
          const committed = event.currentTarget.value;
          event.currentTarget.value = "";
          if (committed) {
            void sendControl({ action: "edit", command: "insert", text: committed });
          }
        }}
        onChange={(event) => {
          if (composingRef.current) return;
          const text = event.currentTarget.value;
          if (!text) return;
          event.currentTarget.value = "";
          void sendControl({ action: "edit", command: "insert", text });
        }}
        onPaste={(event) => {
          const text = event.clipboardData?.getData("text/plain")?.trim() ?? "";
          if (!text) return;
          event.preventDefault();
          void sendControl({ action: "edit", command: "insert", text });
          void pushCrossDeviceClipboard(text, "ECHO OS", "desktop").catch(() => {});
        }}
      />

      <div
        data-testid="universal-edge-pad"
        aria-label={`键鼠穿越触控板：操作 ${phoneName}`}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          imeInputRef.current?.focus({ preventScroll: true });
          const rect = event.currentTarget.getBoundingClientRect();
          swipeStartRef.current = {
            x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
            y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
            at: performance.now(),
          };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerUp={(event) => {
          const start = swipeStartRef.current;
          swipeStartRef.current = null;
          if (!start) return;
          const rect = event.currentTarget.getBoundingClientRect();
          const x = Math.max(
            0,
            Math.min(1, (event.clientX - rect.left) / rect.width),
          );
          const y = Math.max(
            0,
            Math.min(1, (event.clientY - rect.top) / rect.height),
          );
          const duration = Math.round(performance.now() - start.at);
          void sendControl(
            Math.hypot(x - start.x, y - start.y) > 0.02
              ? {
                  action: "swipe",
                  x: start.x,
                  y: start.y,
                  end_x: x,
                  end_y: y,
                  duration,
                }
              : { action: "tap", x, y, duration },
          );
        }}
        className="flex h-[min(540px,68vh)] w-[min(320px,82vw)] flex-col items-center justify-center gap-3 rounded-[36px] border-2 border-dashed border-sky-400/55 bg-background/25 p-6 text-center text-white shadow-[0_24px_80px_-15px_rgba(14,165,233,0.45)] backdrop-blur-xl select-none cursor-crosshair"
      >
        <div className="grid size-12 place-items-center rounded-2xl bg-sky-500/20 text-sky-300 ring-1 ring-sky-400/40">
          <MousePointerClickIcon className="size-6" />
        </div>
        <p className="text-sm font-semibold">触控与键盘直通区域</p>
        <p className="text-xs leading-relaxed text-white/80">
          点击或拖拽直接操控「{phoneName}」屏幕
          <br />
          直接打字可输入手机当前焦点输入框
        </p>
        <span className="inline-flex items-center gap-1 rounded-full bg-black/35 px-3 py-1 text-[11px] text-white/85">
          <KeyboardIcon className="size-3" />
          按 Esc 随时回到 ECHO OS 桌面
        </span>
      </div>

      <div className="h-2" aria-hidden />
    </div>
  );
}
