import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from "react";
import { ArrowLeft, AudioLines, LayoutGrid, Shield, SlidersHorizontal, Smartphone, Film, Grid2X2, Home, Mic, Monitor, Search, Settings } from "lucide-react";
import { chooseShellMode } from "@/core/router/shell-mode";
import type { OSComponentId, useOSProfile } from "@/core/appliance/profile";
import type { CrossScreenHandoff } from "@/core/ambient";
import type { CinemaCatalog, CinemaEpisode, CinemaItem } from "@/core/tv/cinema";
import type { ContinueItem } from "@/core/tv/continuity";
import { isRemoteBack } from "@/core/tv/navigation";
import {
  normalizeTVPicture,
  readTVPreferences,
  saveTVPreferences,
  type TVPreferences,
} from "@/core/tv/preferences";
import {
  updateTVProfile,
  verifyParentPin,
  type TVAction,
  type TVCapturedFrame,
} from "@/core/tv/tv-os";
import { TVAgentPanel } from "./agent-panel";
import { TVCinemaView, type CinemaFilter } from "./cinema-view";
import { TVComponentInstallDialog } from "./component-install-dialog";
import { TVComputer } from "./computer";
import { TVHome, type TVHomeAction, type TVShelfItem, type TVShortcutAction } from "./home";
import { TVPhoneCastOverlay } from "./phone-cast-overlay";
import { TVPhotoGallery } from "./photo-gallery";
import {
  TVPlayer,
  resolveNextPlayerMedia,
  type TVMedia,
  type TVPlayerController,
} from "./player";
import { TVPluginStore, type StoreTab, type TVBuiltinAppItem } from "./plugin-store";
import { TVRecentPhotos, type RecentPhoto } from "./recent-photos";
import { TVRemotePairModal } from "./remote-pair-modal";
import { TVReceiveButton } from "./report-inbox";
import { TVQuickControlDrawer } from "./tv-quick-control-drawer";
import { TVScreensaver, type TVScreensaverSlide } from "./screensaver";
import { TVSettings, type TVSettingsSection } from "./settings";
import { TVConfirm } from "./settings-shared";
import { TVVoiceHud } from "./tv-voice-hud";
import type { TVCompanionScene } from "./use-tv-companion";
import type { useTVVoiceAssistant } from "./use-tv-voice";
import type {
  CastNoticeState,
  CastPrivacyState,
  GlobalParentGateState,
  PhoneCastState,
} from "./tv-workspace-actions";

export type TVSection = "home" | "library" | "apps" | "search";

export const TV_NAVIGATION = [
  { id: "home", title: "首页", icon: Home },
  { id: "library", title: "影视库", icon: Film },
  { id: "apps", title: "应用", icon: Grid2X2 },
  { id: "search", title: "搜索", icon: Search },
] as const;

const PICTURE_PRESET_LABEL: Record<string, string> = {
  standard: "标准",
  cinema: "影院",
  vivid: "鲜艳",
  warm: "护眼",
  custom: "自定义",
};

export function TVWorkspaceHeader({
  section,
  clock,
  profile,
  picturePreset,
  voiceWakeEnabled,
  voiceMode,
  onNavigate,
  onOpenAppsMarket,
  onOpenSettings,
  onOpenRemotePair,
  onReceiveReport,
  onToggleVoice,
  onCyclePicturePreset,
  onOpenQuickControl,
  onOpenDesktopMode,
}: {
  section: TVSection;
  clock: Date;
  profile?: "owner" | "elder" | "kids";
  picturePreset?: string;
  voiceWakeEnabled?: boolean;
  voiceMode: string;
  onNavigate: (section: "home" | "library" | "search") => void;
  onOpenAppsMarket: (tab: StoreTab) => void;
  onOpenSettings: (category?: TVSettingsSection, direct?: boolean) => void;
  onOpenRemotePair: () => void;
  onReceiveReport?: () => void;
  onToggleVoice: () => void;
  onCyclePicturePreset?: () => void;
  onOpenQuickControl?: () => void;
  onOpenDesktopMode: () => void;
}) {
  return (
    <header className="tv-header">
      <span className="tv-brand">
        Echo<span>娱乐模式</span>
      </span>
      {section !== "home" && (
        <nav aria-label="娱乐模式导航">
          {TV_NAVIGATION.map(({ id, title, icon: Icon }) => (
            <button
              key={id}
              data-tv-focus
              data-tv-initial={section === "library" && id === "library" ? true : undefined}
              data-tv-home={id === "home" || undefined}
              aria-current={section === id ? "page" : undefined}
              onClick={() => {
                if (id === "apps") {
                  onOpenAppsMarket("featured");
                  return;
                }
                onNavigate(id);
              }}
            >
              <Icon />
              {title}
            </button>
          ))}
        </nav>
      )}
      <div
        className="tv-header-end"
        data-tv-status={section === "home" || undefined}
        onKeyDown={(event) => {
          if (section !== "home" || event.defaultPrevented) return;
          if (event.key === "ArrowDown" || isRemoteBack(event.key)) {
            const home = event.currentTarget
              .closest(".echo-tv")
              ?.querySelector<HTMLElement>(".tv-home");
            if (!home) return;
            const buttons = home.querySelectorAll<HTMLButtonElement>(
              ".tv-launcher > button[data-home-id]",
            );
            const previous = Array.from(buttons).find(
              (button) => button.dataset.homeId === home.dataset.selectedApp,
            );
            event.preventDefault();
            (previous ?? buttons[0])?.focus();
          }
        }}
      >
        <time>
          {clock.toLocaleTimeString("zh-CN", {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </time>
        {profile && profile !== "owner" && (
          <button
            type="button"
            data-tv-focus
            className="tv-header-profile-pill"
            aria-label="切换家庭成员模式"
            data-status-label={profile === "elder" ? "长辈关怀" : "儿童守护"}
            onClick={() => onOpenSettings("general", true)}
          >
            <Shield aria-hidden="true" />
            <span>
              {profile === "elder" ? "长辈关怀" : "儿童守护"}
            </span>
          </button>
        )}
        {onReceiveReport && <TVReceiveButton onClick={onReceiveReport} />}
        <button
          type="button"
          data-tv-focus
          data-testid="tv-header-remote"
          className="tv-header-voice-btn tv-header-remote-btn"
          aria-label="手机遥控"
          title="手机扫码伴侣遥控"
          onClick={onOpenRemotePair}
        >
          <Smartphone aria-hidden="true" />
        </button>
        <button
          type="button"
          data-tv-focus
          data-testid="tv-header-voice"
          className="tv-header-voice-btn"
          aria-label="语音控制"
          aria-pressed={voiceMode === "listening" || voiceMode === "awake"}
          data-wake={voiceWakeEnabled ? "true" : "false"}
          title={
            voiceWakeEnabled
              ? "免手唤醒已开启（你好回芽）· 点击快速语音指令 (V)"
              : "点击发起语音指令 (快捷键 V)"
          }
          onClick={onToggleVoice}
        >
          {voiceMode === "listening" || voiceMode === "awake" ? (
            <AudioLines aria-hidden="true" />
          ) : (
            <Mic aria-hidden="true" />
          )}
        </button>
        <button
          data-tv-focus
          className="tv-switch-mode"
          aria-label="办公模式"
          title="切到工作模式"
          onClick={onOpenDesktopMode}
        >
          <Monitor aria-hidden="true" />
          <span className="tv-mode-label">切到工作模式</span>
        </button>
        {onOpenQuickControl && (
          <button
            type="button"
            data-tv-focus
            data-testid="tv-header-quick-control"
            className="tv-header-voice-btn"
            aria-label="快速控制中心"
            title="打开快速控制中心（场景 / CEC / 屏保）"
            onClick={onOpenQuickControl}
          >
            <LayoutGrid aria-hidden="true" />
          </button>
        )}
        {onCyclePicturePreset && (
          <button
            type="button"
            data-tv-focus
            data-testid="tv-header-picture-preset"
            className="tv-header-profile-pill"
            aria-label="切换客厅画质模式"
            data-status-label={`画质 · ${PICTURE_PRESET_LABEL[picturePreset || "standard"] ?? "标准"}`}
            title="一键切换客厅画质 / 观影氛围"
            onClick={onCyclePicturePreset}
          >
            <SlidersHorizontal aria-hidden="true" />
            <span>
              画质：{PICTURE_PRESET_LABEL[picturePreset || "standard"] ?? "标准"}
            </span>
          </button>
        )}
        <button
          data-tv-focus
          aria-label="控制中心"
          onClick={() => onOpenSettings()}
        >
          <Settings aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}

export function TVWorkspaceOverlays({
  actor,
  osProfile,
  pendingComponent,
  pendingComponentIntent,
  setPendingComponent,
  computer,
  setComputer,
  setComputerMinimized,
  photoGalleryOpen,
  setPhotoGalleryOpen,
  photoSelection,
  setPhotoSelection,
  photoGalleryList,
  setPhotoGalleryList,
  photoInitialSlideshow,
  setPhotoInitialSlideshow,
  continued,
  media,
  setMedia,
  controls,
  setControls,
  settingsSection,
  directSettings,
  settingsFocusTarget,
  setSettingsFocusTarget,
  agent,
  setAgent,
  agentPrompt,
  agentFrame,
  setAgentFrame,
  requestedThread,
  selectThread,
  remotePairOpen,
  setRemotePairOpen,
  quickControlOpen = false,
  setQuickControlOpen,
  screensaverVisible,
  setScreensaverVisible,
  screensaverSlides,
  preferences,
  setPreferences,
  globalParentGate,
  setGlobalParentGate,
  globalParentAnswer,
  setGlobalParentAnswer,
  globalParentError,
  setGlobalParentError,
  globalParentBusy,
  setGlobalParentBusy,
  hasParentPin,
  phoneCast,
  setPhoneCast,
  castPrivacy,
  setCastPrivacy,
  castNotice,
  catalogItems,
  voiceAssistant,
  playerControllerRef,
  closePlayer,
  closeAgent,
  openAgent,
  openSettings,
  openAppsMarket,
  openDesktopMode,
  manageSources,
  executeTVAction,
  onHandoffToDesktop,
  handlePlaybackStateChange,
  onNavigatePath,
  onRefreshCatalog,
}: {
  actor: string;
  osProfile: ReturnType<typeof useOSProfile>;
  pendingComponent: OSComponentId | null;
  pendingComponentIntent: "desktop" | "computer" | "plugins";
  setPendingComponent: Dispatch<SetStateAction<OSComponentId | null>>;
  computer: boolean;
  setComputer: Dispatch<SetStateAction<boolean>>;
  setComputerMinimized: Dispatch<SetStateAction<boolean>>;
  photoGalleryOpen: boolean;
  setPhotoGalleryOpen: Dispatch<SetStateAction<boolean>>;
  photoSelection: RecentPhoto | null;
  setPhotoSelection: Dispatch<SetStateAction<RecentPhoto | null>>;
  photoGalleryList: RecentPhoto[] | null;
  setPhotoGalleryList: Dispatch<SetStateAction<RecentPhoto[] | null>>;
  photoInitialSlideshow: boolean;
  setPhotoInitialSlideshow: Dispatch<SetStateAction<boolean>>;
  continued: ContinueItem[];
  media: TVMedia | null;
  setMedia: Dispatch<SetStateAction<TVMedia | null>>;
  controls: boolean;
  setControls: Dispatch<SetStateAction<boolean>>;
  settingsSection: TVSettingsSection;
  directSettings: boolean;
  settingsFocusTarget: "scenes" | "picture" | null;
  setSettingsFocusTarget: Dispatch<SetStateAction<"scenes" | "picture" | null>>;
  agent: boolean;
  setAgent: Dispatch<SetStateAction<boolean>>;
  agentPrompt: string;
  agentFrame: TVCapturedFrame | null;
  setAgentFrame: Dispatch<SetStateAction<TVCapturedFrame | null>>;
  requestedThread: string | null;
  selectThread: (id: string | null) => void;
  remotePairOpen: boolean;
  setRemotePairOpen: Dispatch<SetStateAction<boolean>>;
  quickControlOpen?: boolean;
  setQuickControlOpen?: Dispatch<SetStateAction<boolean>>;
  screensaverVisible: boolean;
  setScreensaverVisible: Dispatch<SetStateAction<boolean>>;
  screensaverSlides: TVScreensaverSlide[];
  preferences: TVPreferences;
  setPreferences: Dispatch<SetStateAction<TVPreferences>>;
  globalParentGate: GlobalParentGateState | null;
  setGlobalParentGate: Dispatch<SetStateAction<GlobalParentGateState | null>>;
  globalParentAnswer: string;
  setGlobalParentAnswer: Dispatch<SetStateAction<string>>;
  globalParentError: string;
  setGlobalParentError: Dispatch<SetStateAction<string>>;
  globalParentBusy: boolean;
  setGlobalParentBusy: Dispatch<SetStateAction<boolean>>;
  hasParentPin: boolean;
  phoneCast: PhoneCastState | null;
  setPhoneCast: Dispatch<SetStateAction<PhoneCastState | null>>;
  castPrivacy: CastPrivacyState | null;
  setCastPrivacy: Dispatch<SetStateAction<CastPrivacyState | null>>;
  castNotice: CastNoticeState | null;
  catalogItems: CinemaItem[];
  voiceAssistant: ReturnType<typeof useTVVoiceAssistant>;
  playerControllerRef: MutableRefObject<TVPlayerController | null>;
  closePlayer: () => void;
  closeAgent: () => void;
  openAgent: (prompt?: string, frame?: TVCapturedFrame | null) => void;
  openSettings: (
    category?: TVSettingsSection,
    direct?: boolean,
    focusTarget?: "scenes" | "picture" | null,
  ) => void;
  openAppsMarket: (tab?: StoreTab) => void;
  openDesktopMode: () => void;
  manageSources: () => void;
  executeTVAction: (action: TVAction) => Promise<string | null>;
  onHandoffToDesktop?: (payload: { prompt: string; threadId?: string | null }) => void;
  handlePlaybackStateChange: (status: "playing" | "paused" | "ended") => void;
  onNavigatePath: (path: string) => void;
  onRefreshCatalog: () => void;
}) {
  return (
    <>
      {pendingComponent && osProfile.findComponent(pendingComponent) && (
        <TVComponentInstallDialog
          component={osProfile.findComponent(pendingComponent)!}
          onClose={() => setPendingComponent(null)}
          onInstall={async () => {
            const target = pendingComponent;
            const intent = pendingComponentIntent;
            await osProfile.install(target);
            setPendingComponent(null);
            if (target === "desktop-env") {
              if (intent === "computer") {
                setComputerMinimized(false);
                setComputer(true);
              } else if (intent === "plugins") {
                onNavigatePath("/workspace/agents?tab=applications&view=all");
              } else {
                onNavigatePath(chooseShellMode("desktop"));
              }
            } else if (target === "computer-session") {
              setComputerMinimized(false);
              setComputer(true);
            }
          }}
        />
      )}
      {computer && (
        <TVComputer
          covered={agent || controls || Boolean(media || photoSelection)}
          onClose={() => {
            setComputer(false);
            setComputerMinimized(false);
          }}
          onMinimizedChange={setComputerMinimized}
          onOpenDesktop={openDesktopMode}
          onThread={(id) => {
            selectThread(id);
            setAgent(true);
          }}
        />
      )}
      {photoGalleryOpen && (
        <TVPhotoGallery
          recentPhotos={continued.filter(
            (item): item is RecentPhoto => item.kind === "photo",
          )}
          covered={
            agent ||
            controls ||
            remotePairOpen ||
            screensaverVisible ||
            Boolean(globalParentGate) ||
            Boolean(photoSelection)
          }
          onOpenPhoto={(photo, all, slideshow) => {
            setPhotoGalleryList(all);
            setPhotoInitialSlideshow(Boolean(slideshow));
            setPhotoSelection(photo);
          }}
          onManageSources={() => {
            setPhotoGalleryOpen(false);
            manageSources();
          }}
          onAskEcho={(prompt) => {
            setPhotoGalleryOpen(false);
            openAgent(prompt);
          }}
          onClose={() => setPhotoGalleryOpen(false)}
        />
      )}
      {photoSelection && (
        <TVRecentPhotos
          photo={photoSelection}
          photos={
            photoGalleryList ??
            continued.filter(
              (item): item is RecentPhoto => item.kind === "photo",
            )
          }
          initialSlideshow={photoInitialSlideshow}
          covered={
            agent || controls || remotePairOpen || Boolean(globalParentGate)
          }
          actor={actor}
          onSelect={setPhotoSelection}
          onClose={() => {
            setPhotoSelection(null);
            setPhotoInitialSlideshow(false);
            setPhotoGalleryList(null);
          }}
        />
      )}
      {media && (
        <TVPlayer
          media={media}
          actor={actor}
          onClose={closePlayer}
          onSelectMedia={(next) =>
            setMedia((prev) => resolveNextPlayerMedia(prev, next))
          }
          onAgent={(prompt) => openAgent(prompt ?? "")}
          onXRayCapture={(frame) => openAgent(media.agentPrompt ?? "", frame)}
          onTriggerCinemaScene={() => {
            void executeTVAction({ type: "scene.trigger", sceneId: "cinema" });
          }}
          onOpenPictureSettings={() =>
            openSettings("general", true, "picture")
          }
          onPlaybackStateChange={handlePlaybackStateChange}
          onRegisterController={(ctrl) => {
            playerControllerRef.current = ctrl;
          }}
          ambience={preferences.ambience ?? "normal"}
          preferNativePlayer={Boolean(preferences.preferNativePlayer)}
          covered={agent || controls || remotePairOpen || Boolean(globalParentGate)}
        />
      )}
      {controls && (
        <TVSettings
          initialSection={settingsSection}
          direct={directSettings}
          focusTarget={settingsFocusTarget}
          onClose={() => {
            setControls(false);
            setSettingsFocusTarget(null);
          }}
          onOpenPluginStore={() => openAppsMarket("categories")}
          onCatalogRefresh={onRefreshCatalog}
          onOpenRemotePair={() => setRemotePairOpen(true)}
          onEnterScreensaver={() => setScreensaverVisible(true)}
        />
      )}
      {agent && (
        <TVAgentPanel
          initialPrompt={agentPrompt}
          initialFrame={agentFrame}
          onClearFrame={() => setAgentFrame(null)}
          onClose={closeAgent}
          onSettings={() => openSettings("models")}
          onOpenRemotePair={() => setRemotePairOpen(true)}
          initialThread={requestedThread}
          onThreadChange={selectThread}
          onExecuteTVAction={executeTVAction}
          onHandoffToDesktop={onHandoffToDesktop}
          voiceTtsEnabled={preferences.voiceTtsEnabled !== false}
          catalogItems={catalogItems}
          isPlaying={Boolean(media)}
        />
      )}
      {remotePairOpen && (
        <TVRemotePairModal onClose={() => setRemotePairOpen(false)} />
      )}
      {quickControlOpen && setQuickControlOpen && (
        <TVQuickControlDrawer
          open={quickControlOpen}
          onClose={() => setQuickControlOpen(false)}
          profile={preferences.profile ?? "owner"}
          picturePreset={normalizeTVPicture(preferences.picture).preset}
          onSelectPicturePreset={(preset) => {
            const next = {
              ...preferences,
              picture: { ...normalizeTVPicture(preferences.picture), preset },
            };
            saveTVPreferences(next);
            setPreferences(next);
          }}
          onSwitchProfile={(nextProfile) => {
            const next = { ...preferences, profile: nextProfile };
            saveTVPreferences(next);
            setPreferences(next);
            void updateTVProfile({ profile_id: nextProfile }).catch(() => undefined);
          }}
          onStartScreensaver={() => setScreensaverVisible(true)}
        />
      )}
      {screensaverVisible && (
        <TVScreensaver
          slides={screensaverSlides}
          reduceMotion={preferences.reduceMotion}
          profile={preferences.profile ?? "owner"}
          activeSceneLabel={
            preferences.ambience === "cinema"
              ? "观影模式"
              : preferences.ambience === "night"
                ? "深夜护眼"
                : "明亮会客"
          }
          onWake={() => setScreensaverVisible(false)}
        />
      )}
      {globalParentGate && (
        <div className="tv-dialog-backdrop">
          <TVConfirm
            title={globalParentGate.title}
            busy={globalParentBusy}
            onCancel={() => {
              setGlobalParentGate(null);
              setGlobalParentError("");
            }}
            onConfirm={() => {
              const raw = globalParentAnswer.trim();
              const finishUnlock = () => {
                const targetProfile = globalParentGate.targetProfile;
                setGlobalParentGate(null);
                setGlobalParentError("");
                if (targetProfile) {
                  const cur = readTVPreferences();
                  const next = {
                    ...cur,
                    profile: targetProfile,
                    ...(targetProfile === "elder"
                      ? { largeText: true, voiceTtsEnabled: true }
                      : {}),
                  };
                  saveTVPreferences(next);
                  setPreferences(next);
                  void updateTVProfile({ profile_id: targetProfile }).catch(() => {});
                } else {
                  playerControllerRef.current?.resume();
                }
              };
              if (hasParentPin) {
                setGlobalParentBusy(true);
                void verifyParentPin(raw)
                  .then((res) => {
                    if (!res.verified) {
                      setGlobalParentError("家长 PIN 码不正确，请重试");
                      return;
                    }
                    finishUnlock();
                  })
                  .catch(() => setGlobalParentError("验证服务暂不可用"))
                  .finally(() => setGlobalParentBusy(false));
                return;
              }
              if (raw !== globalParentGate.expectedAnswer) {
                setGlobalParentError("验证答案错误，请重新计算");
                return;
              }
              finishUnlock();
            }}
          >
            <p>
              {hasParentPin
                ? "请输入家长 PIN 码以确认："
                : `请计算以确认：${globalParentGate.question}`}
            </p>
            <input
              type={hasParentPin ? "password" : "text"}
              inputMode="numeric"
              data-tv-focus
              aria-label="全局家长验证码"
              className="tv-parent-gate-input"
              value={globalParentAnswer}
              onChange={(e) => {
                setGlobalParentAnswer(e.target.value);
                setGlobalParentError("");
              }}
            />
            {globalParentError && (
              <p role="alert" className="tv-error">
                {globalParentError}
              </p>
            )}
          </TVConfirm>
        </div>
      )}
      {phoneCast && (
        <TVPhoneCastOverlay
          deviceId={phoneCast.deviceId}
          deviceName={phoneCast.deviceName}
          mode={phoneCast.mode}
          remotePrivacyActive={castPrivacy?.active ?? false}
          remotePrivacyApp={castPrivacy?.appLabel || castPrivacy?.packageName || ""}
          onToggleMode={() =>
            setPhoneCast((cur) =>
              cur
                ? { ...cur, mode: cur.mode === "full" ? "pip" : "full" }
                : null,
            )
          }
          onClose={() => {
            setPhoneCast(null);
            setCastPrivacy(null);
          }}
        />
      )}
      {castNotice && (
        <aside
          role="status"
          data-testid="tv-cast-notice"
          className="fixed right-6 top-6 z-50 max-w-sm rounded-2xl border border-white/20 bg-slate-950/88 px-4 py-3 text-white shadow-2xl backdrop-blur-xl"
        >
          <div className="flex items-center justify-between gap-3">
            <strong className="text-sm font-semibold">{castNotice.title}</strong>
            {castNotice.sourceDevice && (
              <span className="rounded-full bg-white/12 px-2 py-0.5 text-micro text-white/80">
                {castNotice.sourceDevice}
              </span>
            )}
          </div>
          {castNotice.body && (
            <p className="mt-1 text-xs leading-5 text-white/80">
              {castNotice.body}
            </p>
          )}
        </aside>
      )}
      <TVVoiceHud voice={voiceAssistant} />
    </>
  );
}

export function TVWorkspaceMain({
  section,
  homeGeneration,
  homeWallpaper,
  onCompanionScene,
  returnTile,
  actor,
  preferences,
  clock,
  healthUnavailable,
  recent,
  movies,
  movie,
  homeCovered,
  effectiveCatalog,
  loading,
  error,
  partial,
  resumeMessage,
  returnToDesktop,
  query,
  libraryFilter,
  libraryFrames,
  builtinApps,
  appsInitialTab,
  appsTabSeq,
  fileInput,
  localURL,
  onOpenHomeApp,
  onOpenShortcut,
  onAcceptHandoff,
  onReceiveReport,
  onAskEchoVoice,
  onQuickPicturePreset,
  onReturnToDesktop,
  onQueryChange,
  onFilterChange,
  onPlayCinemaItem,
  onManageSources,
  onRefreshCatalog,
  onAskEchoAgent,
  onOpenDesktopPlugins,
  onOpenSmartHome,
  onOpenLocalMedia,
}: {
  section: TVSection;
  homeGeneration: number;
  homeWallpaper?: string | null;
  onCompanionScene?: (scene: TVCompanionScene) => void;
  returnTile: string;
  actor: string;
  preferences: TVPreferences;
  clock: Date;
  healthUnavailable: boolean;
  recent: TVShelfItem[];
  movies: TVShelfItem[];
  movie: TVShelfItem | undefined;
  homeCovered: boolean;
  effectiveCatalog: CinemaCatalog;
  loading: boolean;
  error: string | null;
  partial: boolean;
  resumeMessage: string;
  returnToDesktop: boolean;
  query: string;
  libraryFilter: CinemaFilter;
  libraryFrames: ReadonlyMap<string, string>;
  builtinApps: TVBuiltinAppItem[];
  appsInitialTab: StoreTab;
  appsTabSeq: number;
  fileInput: RefObject<HTMLInputElement | null>;
  localURL: MutableRefObject<string | null>;
  onOpenHomeApp: (app: TVHomeAction) => void;
  onOpenShortcut: (shortcut: TVShortcutAction) => void;
  onAcceptHandoff: (handoff: CrossScreenHandoff) => void;
  onReceiveReport?: () => void;
  onAskEchoVoice: () => void;
  onQuickPicturePreset: (presetId: "standard" | "cinema") => void;
  onReturnToDesktop: () => void;
  onQueryChange: (next: string) => void;
  onFilterChange: (next: CinemaFilter) => void;
  onPlayCinemaItem: (item: CinemaItem, episode?: CinemaEpisode | null) => void;
  onManageSources: () => void;
  onRefreshCatalog: () => void;
  onAskEchoAgent: (prompt: string) => void;
  onOpenDesktopPlugins: () => void;
  onOpenSmartHome?: () => void;
  onOpenLocalMedia: (media: TVMedia) => void;
}) {
  return (
    <>
      <main className="tv-content">
        {section === "home" && (
          <TVHome
            key={homeGeneration}
            wallpaperUrl={homeWallpaper}
            onCompanionScene={onCompanionScene}
            returnTile={returnTile}
            actor={actor}
            reduceMotion={preferences.reduceMotion}
            onOpen={onOpenHomeApp}
            onShortcut={onOpenShortcut}
            onAcceptHandoff={onAcceptHandoff}
            onReceiveReport={onReceiveReport}
            onAskEcho={onAskEchoVoice}
            activePicturePreset={normalizeTVPicture(preferences.picture).preset}
            onQuickPicturePreset={onQuickPicturePreset}
            clock={clock}
            unavailable={healthUnavailable}
            recent={recent}
            movies={movies}
            movie={movie}
            covered={homeCovered}
          />
        )}
        {(section === "library" || section === "search") && (
          <TVCinemaView
            section={section}
            catalog={effectiveCatalog}
            loading={loading}
            error={error}
            partial={partial}
            resumeMessage={resumeMessage}
            returnToDesktop={returnToDesktop}
            onReturnToDesktop={onReturnToDesktop}
            query={query}
            onQueryChange={onQueryChange}
            filter={libraryFilter}
            onFilterChange={onFilterChange}
            onPlay={onPlayCinemaItem}
            onOpenSettings={onManageSources}
            onRefresh={onRefreshCatalog}
            onOpenFile={() => fileInput.current?.click()}
            onAskEcho={onAskEchoAgent}
            onCatalogRefresh={onRefreshCatalog}
            frames={libraryFrames}
            kidsMode={preferences.profile === "kids"}
          />
        )}
        {section === "apps" && (
          <TVPluginStore
            builtinApps={builtinApps}
            initialTab={appsInitialTab}
            initialTabSeq={appsTabSeq}
            onOpenWorkbenchHub={onOpenDesktopPlugins}
            onOpenSmartHome={onOpenSmartHome}
          />
        )}
      </main>
      <input
        ref={fileInput}
        hidden
        type="file"
        accept="video/*,.mkv"
        aria-label="选择视频文件"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (!file) return;
          if (localURL.current) URL.revokeObjectURL(localURL.current);
          localURL.current = URL.createObjectURL(file);
          onOpenLocalMedia({
            id: `file:${file.name}:${file.size}:${file.lastModified}`,
            title: file.name,
            url: localURL.current,
          });
          event.target.value = "";
        }}
      />
      <footer className="tv-footer">
        <span>↑ ↓ ← → 移动</span>
        <span>Enter 确认</span>
        <span>
          <ArrowLeft /> Esc 返回
        </span>
      </footer>
    </>
  );
}
