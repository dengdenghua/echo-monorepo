import {
  BatteryChargingIcon,
  BatteryFullIcon,
  CameraIcon,
  CastIcon,
  ClipboardCopyIcon,
  Columns2Icon,
  MousePointerClickIcon,
  PackageIcon,
  SendIcon,
  SmartphoneIcon,
  SparklesIcon,
  TvIcon,
} from "lucide-react";
import { toast } from "sonner";

import type { LinkedDevice } from "@/appliance/device-link";
import { TOGGLE_UNIVERSAL_EDGE_CONTROL_EVENT } from "@/appliance/universal-edge-control";
import { cn } from "@/lib/utils";
import {
  formatDeviceTitle,
  SUPER_DEVICE_PILL_CLASS,
  type ContextTab,
} from "./super-device-popover-types";

export function SuperDeviceQuickGuide({
  hostConnectUrl,
  copiedHostUrl,
  onlineCount,
  discoveryScanning,
  onCopyHostUrl,
}: {
  hostConnectUrl: string;
  copiedHostUrl: boolean;
  onlineCount: number;
  discoveryScanning: boolean;
  onCopyHostUrl: () => void;
}) {
  return (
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
            onCopyHostUrl();
            toast.success("已复制主机连接地址");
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
          <span className="font-semibold text-foreground">② 扫码/信标</span>
          <div className="truncate">
            {onlineCount > 0
              ? `已连接 ${onlineCount} 台`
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
  );
}

export function SuperDeviceContextBar({
  contextTab,
  onSelectTab,
  hubCount,
  primaryPhone,
  busyAction,
  castBoxOpen,
  castUrlDraft,
  latestClipboard,
  onSetCastUrlDraft,
  onClose,
  onOpenPhoneMirror,
  onOpenPhoneCollab,
  onOpenDeviceLink,
  onCastPhoneToTV,
  onSnapPhoneToHub,
  onOpenTV,
  onOpenCastInput,
  onCastNoticeToTV,
  onCastUrl,
  onCopyLatest,
  onRelayLatest,
  onExpandEdgeHub,
}: {
  contextTab: ContextTab;
  onSelectTab: (tab: ContextTab) => void;
  hubCount: number;
  primaryPhone: LinkedDevice | undefined;
  busyAction: string | null;
  castBoxOpen: boolean;
  castUrlDraft: string;
  latestClipboard: { sourceDevice: string; text: string } | null | undefined;
  onSetCastUrlDraft: (value: string) => void;
  onClose: () => void;
  onOpenPhoneMirror: (device: LinkedDevice) => void;
  onOpenPhoneCollab: (device?: LinkedDevice) => void;
  onOpenDeviceLink: (intent?: "devices" | "phone-mirror") => void;
  onCastPhoneToTV: (device: LinkedDevice) => Promise<void>;
  onSnapPhoneToHub: (device: LinkedDevice) => Promise<void>;
  onOpenTV: () => void;
  onOpenCastInput: () => void;
  onCastNoticeToTV: () => Promise<void>;
  onCastUrl: () => Promise<void>;
  onCopyLatest: () => Promise<void>;
  onRelayLatest: () => void;
  onExpandEdgeHub: () => void;
}) {
  return (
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
            onClick={() => onSelectTab(tabKey)}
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
                    onClose();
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
                    onClose();
                    onOpenPhoneCollab(primaryPhone);
                  }}
                  className={SUPER_DEVICE_PILL_CLASS}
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
                  onClick={() => void onCastPhoneToTV(primaryPhone)}
                  className={SUPER_DEVICE_PILL_CLASS}
                >
                  <TvIcon className="size-3" />
                  投电视
                </button>
                <button
                  type="button"
                  data-testid="super-device-edge-control-btn"
                  disabled={!primaryPhone.online}
                  onClick={() => {
                    onClose();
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
                  className={SUPER_DEVICE_PILL_CLASS}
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
                  onClick={() => void onSnapPhoneToHub(primaryPhone)}
                  className={SUPER_DEVICE_PILL_CLASS}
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
                  onClose();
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
                onClose();
                onOpenTV();
              }}
              className={SUPER_DEVICE_PILL_CLASS}
            >
              <TvIcon className="size-3" />
              进入大屏
            </button>
            <button
              type="button"
              onClick={onOpenCastInput}
              className={cn(
                SUPER_DEVICE_PILL_CLASS,
                castBoxOpen && "bg-primary text-primary-foreground",
              )}
            >
              <CastIcon className="size-3" />
              甩屏播片
            </button>
            <button
              type="button"
              disabled={busyAction === "cast-notice"}
              onClick={() => void onCastNoticeToTV()}
              className={SUPER_DEVICE_PILL_CLASS}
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
                onChange={(e) => onSetCastUrlDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void onCastUrl();
                }}
                className="min-w-0 flex-1 rounded-xl border border-border bg-background/85 px-2.5 py-1 text-[11px] text-foreground outline-none focus:border-primary"
              />
              <button
                type="button"
                disabled={busyAction === "cast-url"}
                onClick={() => void onCastUrl()}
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
          {latestClipboard ? (
            <>
              <p className="line-clamp-1 break-all px-1 text-[11px] text-foreground">
                <span className="mr-1 text-[10px] text-muted-foreground">
                  [{latestClipboard.sourceDevice}]
                </span>
                {latestClipboard.text}
              </p>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => void onCopyLatest()}
                  className={SUPER_DEVICE_PILL_CLASS}
                >
                  <ClipboardCopyIcon className="size-3" />
                  复制
                </button>
                <button
                  type="button"
                  onClick={onRelayLatest}
                  className="inline-flex items-center gap-1 rounded-xl bg-primary/14 px-2.5 py-1 text-[11px] font-semibold text-primary hover:bg-primary/22 cursor-pointer"
                >
                  <SparklesIcon className="size-3" />
                  带入 AI
                </button>
                <button
                  type="button"
                  onClick={onExpandEdgeHub}
                  className={cn(SUPER_DEVICE_PILL_CLASS, "ml-auto")}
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
                onClick={onExpandEdgeHub}
                className={SUPER_DEVICE_PILL_CLASS}
              >
                <PackageIcon className="size-3 text-amber-500" />
                打开中转站
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
