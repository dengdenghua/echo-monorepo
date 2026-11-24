import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  BookmarkPlus,
  Bot,
  ExternalLink,
  MonitorPlay,
  RotateCw,
  Search,
  Tv,
} from "lucide-react";
import {
  addCinemaWatchlistItem,
  buildChannelSearchUrl,
  resolveCinemaUrl,
  type CinemaStreamingChannel,
} from "@/core/tv/cinema";
import { useTVAction } from "./settings-shared";
import { TVTextField } from "./text-field";
import { useTVDialogFocus } from "./use-tv-focus";

type WebviewHandle = HTMLElement & {
  src?: string;
  goBack?: () => void;
  reload?: () => void;
  getURL?: () => string;
};

function findMatchingNativeApp(
  apps: { id: string; name: string }[],
  hints: string[],
): { id: string; name: string } | null {
  if (!hints.length || !apps.length) return null;
  const lowered = hints.map((h) => h.toLowerCase());
  return (
    apps.find((app) => {
      const hay = `${app.id} ${app.name}`.toLowerCase();
      return lowered.some((hint) => hay.includes(hint));
    }) ?? null
  );
}

export function TVStreamingTheater({
  channels,
  initialChannel,
  initialUrl,
  initialTitle,
  onClose,
  onWatchlistChanged,
  onAskEcho,
}: {
  channels: CinemaStreamingChannel[];
  initialChannel: CinemaStreamingChannel;
  initialUrl?: string | null;
  initialTitle?: string | null;
  onClose: () => void;
  onWatchlistChanged?: () => void;
  onAskEcho?: (prompt: string) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const webviewRef = useRef<WebviewHandle>(null);
  const action = useTVAction();
  const isElectron = Boolean(typeof window !== "undefined" && window.echo?.isElectron);

  const [activeId, setActiveId] = useState(initialChannel.id);
  const activeChannel = useMemo(
    () => channels.find((c) => c.id === activeId) ?? initialChannel,
    [channels, activeId, initialChannel],
  );
  const [currentUrl, setCurrentUrl] = useState(
    () => initialUrl || initialChannel.home_url,
  );
  const [searchQuery, setSearchQuery] = useState(() => initialTitle || "");
  const [nativeApps, setNativeApps] = useState<{ id: string; name: string }[]>([]);

  useTVDialogFocus(root);

  useEffect(() => {
    setActiveId(initialChannel.id);
    setCurrentUrl(initialUrl || initialChannel.home_url);
    setSearchQuery(initialTitle || "");
  }, [initialChannel.id, initialChannel.home_url, initialUrl, initialTitle]);

  useEffect(() => {
    if (!isElectron || !window.echo?.apps?.list) return;
    let cancelled = false;
    void window.echo.apps
      .list()
      .then((list) => {
        if (!cancelled && Array.isArray(list)) {
          setNativeApps(list.map((a) => ({ id: a.id, name: a.name })));
        }
      })
      .catch(() => {
        /* Optional native app discovery */
      });
    return () => {
      cancelled = true;
    };
  }, [isElectron]);

  const matchedNativeApp = useMemo(
    () => findMatchingNativeApp(nativeApps, activeChannel.native_app_hints),
    [nativeApps, activeChannel.native_app_hints],
  );

  const switchChannel = (ch: CinemaStreamingChannel) => {
    setActiveId(ch.id);
    setCurrentUrl(
      searchQuery.trim() ? buildChannelSearchUrl(ch, searchQuery.trim()) : ch.home_url,
    );
  };

  const applyPlatformSearch = (raw: string) => {
    setSearchQuery(raw);
    const trimmed = raw.trim();
    if (!trimmed) {
      setCurrentUrl(activeChannel.home_url);
      return;
    }
    setCurrentUrl(buildChannelSearchUrl(activeChannel, trimmed));
  };

  const openExternalSafe = (url: string) => {
    if (isElectron && window.echo?.app?.openExternal) {
      void window.echo.app.openExternal(url);
      return;
    }
    window.open(url, "_blank", "noopener,noreferrer");
  };

  const bookmarkTitle =
    searchQuery.trim() || `${activeChannel.name} 追剧`;
  const bookmarkTargetUrl = webviewRef.current?.getURL?.() || currentUrl;

  return (
    <div
      className="tv-cinema-detail-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`${activeChannel.name} 大屏剧场`}
    >
      <div
        ref={root}
        data-tv-dialog
        className="tv-cinema-detail-dialog tv-streaming-theater"
      >
        <div className="tv-streaming-topbar">
          <div className="tv-streaming-topbar-left">
            <button
              type="button"
              data-tv-focus
              data-tv-back
              data-tv-initial
              onClick={onClose}
            >
              <ArrowLeft size={16} /> 返回影视库
            </button>
            <div className="tv-chip-row" role="group" aria-label="切换正版流媒体平台">
              {channels.map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  data-tv-focus
                  aria-pressed={ch.id === activeChannel.id}
                  onClick={() => switchChannel(ch)}
                >
                  {ch.name}
                </button>
              ))}
            </div>
          </div>

          <div className="tv-streaming-topbar-right">
            {isElectron && (
              <>
                <button
                  type="button"
                  data-tv-focus
                  onClick={() => webviewRef.current?.goBack?.()}
                >
                  网页后退
                </button>
                <button
                  type="button"
                  data-tv-focus
                  onClick={() => webviewRef.current?.reload?.()}
                >
                  <RotateCw size={15} /> 刷新
                </button>
              </>
            )}
            <button
              type="button"
              data-tv-focus
              disabled={action.busy}
              onClick={() =>
                void action.run(async () => {
                  await addCinemaWatchlistItem({
                    title: bookmarkTitle,
                    channel_id: activeChannel.id,
                    channel_name: activeChannel.name,
                    url: bookmarkTargetUrl,
                    note: activeChannel.badge,
                  });
                  onWatchlistChanged?.();
                }, `已将「${bookmarkTitle}」加入追剧单`)
              }
            >
              <BookmarkPlus size={15} /> 收藏到追剧单
            </button>
            {matchedNativeApp && (
              <button
                type="button"
                data-tv-focus
                onClick={() => void window.echo?.apps?.launch(matchedNativeApp.id)}
              >
                <MonitorPlay size={15} /> 打开本机客户端
              </button>
            )}
            {onAskEcho && (
              <button
                type="button"
                data-tv-focus
                onClick={() =>
                  onAskEcho(
                    searchQuery.trim()
                      ? `我想在${activeChannel.name}观看《${searchQuery.trim()}》，请介绍这部作品的看点与评分口碑，并推荐同类型高分佳作。`
                      : `请推荐${activeChannel.name}近期口碑最好的高分剧集、电影或纪录片。`,
                  )
                }
              >
                <Bot size={15} /> 问问 Echo
              </button>
            )}
            <button
              type="button"
              data-tv-focus
              onClick={() => openExternalSafe(currentUrl)}
            >
              <ExternalLink size={15} /> 浏览器打开
            </button>
          </div>
        </div>

        <div className="tv-streaming-searchbar">
          <div style={{ flex: 1, minWidth: "16em" }}>
            <TVTextField
              label={`在${activeChannel.name}站内搜索`}
              value={searchQuery}
              onChange={applyPlatformSearch}
              placeholder={`输入剧名或片名，一键直达${activeChannel.name}搜索`}
            />
          </div>
          <div className="tv-chip-row">
            {activeChannel.quick_links.map((ql) => (
              <button
                key={ql.url}
                type="button"
                data-tv-focus
                onClick={() => {
                  setCurrentUrl(ql.url);
                  if (!isElectron) openExternalSafe(ql.url);
                }}
              >
                {ql.label}
              </button>
            ))}
          </div>
        </div>

        {isElectron ? (
          <div className="tv-streaming-webview-wrap">
            <webview
              ref={webviewRef as never}
              key={activeChannel.id}
              src={currentUrl}
              partition={`persist:echo-tv-streaming-${activeChannel.id}`}
              allowpopups={true}
              className="tv-streaming-webview"
            />
          </div>
        ) : (
          <div className="tv-streaming-web-stage">
            <img
              src={resolveCinemaUrl(activeChannel.art_url) ?? ""}
              alt={activeChannel.name}
              className="tv-streaming-stage-art"
            />
            <div className="tv-streaming-stage-body">
              <span className="tv-cinema-badge">{activeChannel.badge}</span>
              <h3>{activeChannel.name}</h3>
              <p className="tv-setting-hint">{activeChannel.summary}</p>
              <p className="tv-setting-hint">
                当前目标地址：{currentUrl}
              </p>
              <div className="tv-cinema-actions">
                <button
                  type="button"
                  data-tv-focus
                  className="tv-btn-primary"
                  onClick={() => openExternalSafe(currentUrl)}
                >
                  <Tv size={16} /> 在新标签页打开 {activeChannel.name}
                </button>
                <button
                  type="button"
                  data-tv-focus
                  className="tv-btn-glass"
                  onClick={() =>
                    openExternalSafe(
                      buildChannelSearchUrl(
                        activeChannel,
                        searchQuery.trim() || "热门",
                      ),
                    )
                  }
                >
                  <Search size={16} /> 去站内搜「{searchQuery.trim() || "热门"}」
                </button>
              </div>
              <p className="tv-setting-hint" style={{ marginTop: "0.85em" }}>
                提示：正版流媒体受浏览器跨域安全策略及 DRM 版权保护限制，网页模式将安全唤起官网播放页；在 ECHO OS 桌面客户端中将自动启用内置持久会话容器并支持手机扫码免重复登录。
              </p>
            </div>
          </div>
        )}

        {action.feedback}
      </div>
    </div>
  );
}
