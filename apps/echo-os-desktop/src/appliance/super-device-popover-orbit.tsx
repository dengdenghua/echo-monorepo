import type { DragEvent, PointerEvent, RefObject } from "react";
import {
  MonitorSmartphoneIcon,
  PackageIcon,
  SmartphoneIcon,
  SparklesIcon,
  TvIcon,
  WifiIcon,
} from "lucide-react";

import type { LinkedDevice } from "@/appliance/device-link";
import { cn } from "@/lib/utils";
import {
  formatDeviceTitle,
  type ContextTab,
  type DragSource,
  type NearbyDiscoveredDevice,
  type OrbitTarget,
  type PointerDragState,
} from "./super-device-popover-types";

export function SuperDeviceOrbitStage({
  stageRef,
  desktopNodeRef,
  aiNodeRef,
  tvNodeRef,
  discoveryScanning,
  dropTarget,
  onlinePhones,
  hubCount,
  liveTetherPath,
  pointerDrag,
  primaryPhone,
  nearbyDevices,
  orbitHint,
  hasLatestClipboard,
  suppressNextClickRef,
  onStartPointerDrag,
  onSetDraggingSource,
  onSetDropTarget,
  onOrbitDrop,
  onRelayLatest,
  onOpenAiPhoneRelay,
  onSelectTab,
  onCloseAndOpenDeviceLink,
}: {
  stageRef: RefObject<HTMLDivElement | null>;
  desktopNodeRef: RefObject<HTMLDivElement | null>;
  aiNodeRef: RefObject<HTMLButtonElement | null>;
  tvNodeRef: RefObject<HTMLButtonElement | null>;
  discoveryScanning: boolean;
  dropTarget: OrbitTarget | null;
  onlinePhones: LinkedDevice[];
  hubCount: number;
  liveTetherPath: string | null;
  pointerDrag: PointerDragState | null;
  primaryPhone: LinkedDevice | undefined;
  nearbyDevices: NearbyDiscoveredDevice[];
  orbitHint: string;
  hasLatestClipboard: boolean;
  suppressNextClickRef: RefObject<boolean>;
  onStartPointerDrag: (
    key: string,
    source: DragSource,
    event: PointerEvent<HTMLElement>,
  ) => void;
  onSetDraggingSource: (source: DragSource | null) => void;
  onSetDropTarget: (target: OrbitTarget | null) => void;
  onOrbitDrop: (target: OrbitTarget, event: DragEvent) => Promise<void>;
  onRelayLatest: () => void;
  onOpenAiPhoneRelay: (phone: LinkedDevice) => void;
  onSelectTab: (tab: ContextTab) => void;
  onCloseAndOpenDeviceLink: (intent: "devices" | "phone-mirror") => void;
}) {
  return (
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
          stroke={dropTarget === "ai" ? "url(#orbitAiGrad)" : "currentColor"}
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
          stroke={dropTarget === "tv" ? "url(#orbitTvGrad)" : "currentColor"}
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
          onStartPointerDrag("desktop", { kind: "desktop" }, event)
        }
        onDragStart={(event) => {
          event.dataTransfer.setData("text/plain", "desktop");
          onSetDraggingSource({ kind: "desktop" });
        }}
        onDragEnd={() => {
          onSetDraggingSource(null);
          onSetDropTarget(null);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          if (dropTarget !== "desktop") onSetDropTarget("desktop");
        }}
        onDragLeave={() => {
          if (dropTarget === "desktop") onSetDropTarget(null);
        }}
        onDrop={(event) => void onOrbitDrop("desktop", event)}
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
          if (dropTarget !== "ai") onSetDropTarget("ai");
        }}
        onDragLeave={() => {
          if (dropTarget === "ai") onSetDropTarget(null);
        }}
        onDrop={(event) => void onOrbitDrop("ai", event)}
        onClick={() => {
          if (hasLatestClipboard) {
            onRelayLatest();
          } else if (primaryPhone) {
            onOpenAiPhoneRelay(primaryPhone);
          } else {
            onSelectTab("hub");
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
          if (dropTarget !== "tv") onSetDropTarget("tv");
        }}
        onDragLeave={() => {
          if (dropTarget === "tv") onSetDropTarget(null);
        }}
        onDrop={(event) => void onOrbitDrop("tv", event)}
        onClick={() => onSelectTab("tv")}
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
              onStartPointerDrag(
                `phone:${primaryPhone.id}`,
                { kind: "phone", device: primaryPhone },
                event,
              );
            }
          }}
          onDragStart={(event) => {
            event.dataTransfer.setData("text/plain", `phone:${primaryPhone.id}`);
            onSetDraggingSource({ kind: "phone", device: primaryPhone });
          }}
          onDragEnd={() => {
            onSetDraggingSource(null);
            onSetDropTarget(null);
          }}
          onClick={() => {
            if (suppressNextClickRef.current) return;
            onSelectTab("phone");
          }}
          style={
            pointerDrag?.key === `phone:${primaryPhone.id}` && pointerDrag.moved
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
          onClick={() => onCloseAndOpenDeviceLink("phone-mirror")}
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
            onStartPointerDrag("clipboard", { kind: "clipboard" }, event);
          }
        }}
        onDragStart={(event) => {
          event.dataTransfer.setData("text/plain", "clipboard");
          onSetDraggingSource({ kind: "clipboard" });
        }}
        onDragEnd={() => {
          onSetDraggingSource(null);
          onSetDropTarget(null);
        }}
        onClick={() => {
          if (suppressNextClickRef.current) return;
          onSelectTab("hub");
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
        <span className="text-[10px] font-semibold text-foreground">中转站</span>
      </button>

      {/* 顶部中央外圈：附近无感发现设备胶囊 */}
      {nearbyDevices.length > 0 && (
        <div className="absolute left-1/2 top-2 z-10 flex -translate-x-1/2 items-center gap-1">
          {nearbyDevices.map((nearby) => (
            <button
              key={nearby.id}
              type="button"
              data-testid={`orbit-node-nearby-${nearby.id}`}
              onClick={() => onCloseAndOpenDeviceLink("devices")}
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
  );
}
