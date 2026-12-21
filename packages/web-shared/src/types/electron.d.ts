/**
 * Implementation note.
 *
 * Implementation note.
 * Implementation note.
 * Implementation note.
 */

import type { DevicePreset } from "@/components/workspace/embedded-browser/browser-context";
import type {
  NativeLiquidGlassSurface,
  NativeLiquidGlassWallpaper,
} from "./liquid-glass-surfaces";

export interface DesktopMoveOutcome {
  srcPath: string;
  destPath?: string;
  status: "moved" | "skipped" | "conflict" | "failed" | "uncertain" | "undone";
  code?: string;
  committed?: boolean | null;
  recoveryPaths?: string[];
}

export interface DesktopMoveResult {
  ok: boolean;
  operationId?: string;
  moved?: number;
  undone?: number;
  skipped?: number | boolean;
  failed?: number;
  conflicts?: number;
  uncertain?: number;
  outcomes?: DesktopMoveOutcome[];
  destPath?: string;
  error?: string;
}

/** One back / forward history entry of a browser tab. */
export interface BrowserNavigationEntry {
  url: string;
  title: string;
}

export interface BrowserExtensionInfo {
  id: string;
  name: string;
  version: string;
  description: string;
  manifestVersion: number;
  path: string;
  enabled: boolean;
  installedAt: string;
  /** "folder", or the store it was installed from ("chrome" / "edge"). */
  source?: string;
  /** Shown on the toolbar rather than only in the extensions menu. */
  pinned?: boolean;
}

/** An extension's toolbar button as it stands for one tab. */
export interface BrowserExtensionAction {
  id: string;
  name: string;
  title: string;
  /** data: URL, or null when the extension ships no icon. */
  icon: string | null;
  badgeText: string;
  badgeColor?: string;
  badgeTextColor?: string;
  /** The manifest declares a toolbar action. */
  hasAction: boolean;
  hasPopup: boolean;
  hasOptions: boolean;
  enabled: boolean;
  pinned: boolean;
}

/** Toolbar button position, in the app window's CSS pixels. */
export interface ExtensionActionAnchor {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface ExtensionSidePanelState {
  id: string;
  name: string;
  path: string;
}

export interface NativeDesktopItem {
  id: string;
  name: string;
  subtitle: string;
  path: string;
  kind: "folder" | "file" | "app";
  extension: string;
}

/** 本地已装应用(原生 shell 系统手层枚举的 freedesktop .desktop)。 */
export interface NativeApp {
  id: string;
  name: string;
  exec: string;
  /** 解析出的图标文件绝对路径;解析不到为 null。 */
  icon: string | null;
  /** 图标 data URL(渲染端 <img> 直接用);读不了/过大/非 png-svg 为 null。 */
  iconDataUrl: string | null;
  categories: string[];
  startupWmClass?: string | null;
  source: "native" | "flatpak";
}

export interface NativeApplicationLaunchResult {
  ok: boolean;
  pid?: number;
  error?: string;
}

export interface NativeWindow {
  id: string;
  title: string;
  wmClass: string;
  pid?: number | null;
  active?: boolean;
}

export interface NativeNotification {
  id: number;
  appName: string;
  summary: string;
  body: string;
  updatedAt: number;
}

export interface SystemActionCapabilities {
  nativeShell: boolean;
  lock: boolean;
  logout: boolean;
  suspend: boolean;
  restart: boolean;
  shutdown: boolean;
  reason?: string;
}

export interface SystemControlState {
  nativeShell: boolean;
  wifi: {
    available: boolean;
    enabled: boolean | null;
    connection: string | null;
  };
  bluetooth: {
    available: boolean;
    present: boolean;
    enabled: boolean | null;
    controller: string | null;
  };
  audio: { available: boolean; volume: number | null; muted: boolean | null };
  display: { available: boolean; brightness: number | null };
  cec?: { available: boolean };
  battery: {
    available: boolean;
    present: boolean;
    percentage: number | null;
    state: string | null;
  };
  reason?: string;
}

export interface SystemUpdateCapabilities {
  nativeShell: boolean;
  status: boolean;
  apply: boolean;
  reason?: string;
}

export interface SystemUpdateStatus {
  schema: number;
  state:
    | "idle"
    | "checking"
    | "ready"
    | "installing"
    | "reboot-required"
    | "failed"
    | "unavailable";
  version?: string;
  error?: string;
}

/** ``window.echo.notifications.show`` input (validated in main). */
export interface DesktopNotificationPayload {
  title: string;
  body?: string;
  /** Same tag replaces the previous notification instead of stacking. */
  tag?: string;
  /** In-app route (``/workspace/...``) to open on click. */
  href?: string;
  threadId?: string;
  silent?: boolean;
}

/** ``notification:clicked`` event payload. */
export interface DesktopNotificationClick {
  href: string | null;
  threadId: string | null;
  tag: string | null;
}

/** ``window.echo.auth.desktopOwnerLogin`` result. */
export type DesktopOwnerLoginResult =
  | {
      ok: true;
      access_token: string;
      expires_in?: number;
      user?: {
        actor_id?: string;
        username?: string;
        display_name?: string | null;
        provider?: string;
      };
    }
  | {
      ok: false;
      reason:
        | "forbidden"
        | "backend-not-owned"
        | "backend-unreachable"
        | "rejected";
      status?: number;
      detail?: string;
    };

export interface ExtensionSidePanelState {
  id: string;
  name: string;
  path: string;
}

export interface EchoElectronAPI {
  auth?: {
    desktopOwnerLogin: () => Promise<DesktopOwnerLoginResult>;
  };
  isElectron: boolean;
  isEchoShell?: boolean;
  runtime?: "electron" | "echo-shell";
  platform: NodeJS.Platform;
  /** The native title bar overlaps web content only in the main shell window. */
  windowControlsOverlay?: boolean;
  /** The verified development launcher provides the same-origin Vite API proxy. */
  useDevApiProxy?: boolean;
  /** Synchronous backend URL injected by Electron preload for packaged builds. */
  backendBaseURL?: string;

  /**
   * 原生 shell(A 路线):本地已装应用 枚举/启动。会话 shell 模式下,Dock/启动器
   * 渲染真实已装应用(freedesktop .desktop)。非 Electron 端为 undefined。
   */
  apps?: {
    /** 枚举本地已装应用(原生 .desktop;Docker 应用仍走后端 app_registry)。 */
    list: () => Promise<NativeApp[]>;
    /** 启动一个应用(传 exec)。 */
    launch: (appId: string) => Promise<NativeApplicationLaunchResult>;
  };

  windows?: {
    getCapabilities: () => Promise<{
      nativeShell: boolean;
      provider?: string | null;
      list: boolean;
      focus: boolean;
      minimize: boolean;
      close: boolean;
      reason?: string;
    }>;
    list: () => Promise<{
      ok: boolean;
      provider?: string | null;
      windows: NativeWindow[];
      error?: string;
    }>;
    focus: (id: string) => Promise<{ ok: boolean; error?: string }>;
    minimize: (id: string) => Promise<{ ok: boolean; error?: string }>;
    close: (id: string) => Promise<{ ok: boolean; error?: string }>;
  };

  browser: {
    setDevice: (
      webContentsId: number,
      mode: DevicePreset,
    ) => Promise<{ ok: boolean; mode: DevicePreset }>;
    executeJS: (webContentsId: number, code: string) => Promise<unknown>;
    reload: (webContentsId: number) => Promise<void>;
    goBack: (webContentsId: number) => Promise<void>;
    goForward: (webContentsId: number) => Promise<void>;
    openDevTools: (
      webContentsId: number,
    ) => Promise<{ ok: boolean; error?: string }>;
    capturePage: (
      webContentsId: number,
    ) => Promise<{ dataUrl: string; width: number; height: number }>;
    extractText: (webContentsId: number) => Promise<{
      url: string;
      title: string;
      text: string;
      truncated: boolean;
      textLength: number;
    }>;

    // Implementation note.
    click: (
      webContentsId: number,
      selector: string,
    ) => Promise<{
      ok: boolean;
      error?: string;
      tag?: string;
      text?: string;
    }>;
    type: (
      webContentsId: number,
      selector: string,
      text: string,
      opts?: { clear?: boolean },
    ) => Promise<{ ok: boolean; error?: string; value?: string }>;
    hover: (
      webContentsId: number,
      selector: string,
    ) => Promise<{ ok: boolean; error?: string }>;
    scroll: (
      webContentsId: number,
      opts: { selector?: string; deltaX?: number; deltaY?: number },
    ) => Promise<{ ok: boolean; error?: string; y?: number }>;
    waitFor: (
      webContentsId: number,
      selector: string,
      timeout?: number,
    ) => Promise<{ ok: boolean; error?: string; elapsed?: number }>;
    pressKey: (
      webContentsId: number,
      key: string,
    ) => Promise<{ ok: boolean; key: string }>;
    getAriaTree: (
      webContentsId: number,
      opts?: { maxDepth?: number },
    ) => Promise<{
      ok: boolean;
      error?: string;
      nodes?: Array<{
        id: string;
        role: string;
        name: string;
        value: string;
        backendDOMNodeId?: number;
        childIds: string[];
        ignored: boolean;
      }>;
    }>;
    getCurrentUrl: (
      webContentsId: number,
    ) => Promise<{ ok: boolean; url: string; title: string }>;
    clearSiteData: (
      webContentsId: number,
    ) => Promise<{ ok: boolean; origin?: string; error?: string }>;
    clearBrowsingData: () => Promise<{ ok: boolean; error?: string }>;
    listPasswords: (origin?: string) => Promise<{
      ok: boolean;
      available: boolean;
      entries: Array<{
        id: string;
        origin: string;
        username: string;
        updatedAt: number;
      }>;
      error?: string;
    }>;
    savePassword: (entry: {
      origin: string;
      username: string;
      password: string;
    }) => Promise<{ ok: boolean; error?: string }>;
    deletePassword: (id: string) => Promise<{ ok: boolean; error?: string }>;
    fillPassword: (
      webContentsId: number,
      id: string,
    ) => Promise<{ ok: boolean; error?: string }>;
    listSitePermissions: () => Promise<{
      ok: boolean;
      entries: Array<{
        origin: string;
        permission:
          | "camera"
          | "microphone"
          | "camera-microphone"
          | "location"
          | "notifications"
          | "clipboard";
        decision: "allow" | "block";
        updatedAt: number;
      }>;
      error?: string;
    }>;
    setSitePermission: (
      origin: string,
      permission:
        | "camera"
        | "microphone"
        | "camera-microphone"
        | "location"
        | "notifications"
        | "clipboard",
      decision: "ask" | "allow" | "block",
    ) => Promise<{ ok: boolean; error?: string }>;
    showDownloadInFolder: (
      id: string,
    ) => Promise<{ ok: boolean; error?: string }>;
    openDownload: (id: string) => Promise<{ ok: boolean; error?: string }>;
    pauseDownload: (id: string) => Promise<{ ok: boolean; error?: string }>;
    resumeDownload: (id: string) => Promise<{ ok: boolean; error?: string }>;
    cancelDownload: (id: string) => Promise<{ ok: boolean; error?: string }>;
    retryDownload: (id: string) => Promise<{ ok: boolean; error?: string }>;

    // The AI browser shared with ECHO AI also uses the calls below. The
    // ECHO OS shell does not provide them yet, so they are optional and every
    // caller checks for them: without one, its feature stays hidden.
    /** Runs `code` in Echo's isolated world: the page's DOM, not its JS. */
    executeIsolated?: (webContentsId: number, code: string) => Promise<unknown>;
    print: (webContentsId: number) => Promise<{ ok: boolean; error?: string }>;
    /** Answer a "save password?" offer; the password never leaves main. */
    resolvePasswordOffer: (
      token: string,
      /** "never": don't save and never ask again for this site. */
      save: boolean | "never",
    ) => Promise<{ ok: boolean; saved?: boolean; error?: string }>;
    listPasswordNeverSites: () => Promise<{ ok: boolean; origins: string[] }>;
    removePasswordNeverSite: (origin: string) => Promise<{ ok: boolean }>;
    getNavigationHistory: (webContentsId: number) => Promise<{
      ok: boolean;
      entries: BrowserNavigationEntry[];
      index: number;
      error?: string;
    }>;
    /** History for the next webview that attaches with this src. */
    queueNavigationRestore: (
      src: string,
      entries: BrowserNavigationEntry[],
      index: number,
    ) => Promise<{ ok: boolean; error?: string }>;
    importBookmarks: (browser: "chrome" | "edge") => Promise<{
      ok: boolean;
      entries: { title: string; url: string }[];
      error?: string;
    }>;
  };

  dialog: {
    open: (
      options?: Electron.OpenDialogOptions,
    ) => Promise<Electron.OpenDialogReturnValue>;
    save: (
      options?: Electron.SaveDialogOptions,
    ) => Promise<Electron.SaveDialogReturnValue>;
  };

  extensions: {
    list: () => Promise<{
      ok: boolean;
      extensions: BrowserExtensionInfo[];
      error?: string;
    }>;
    installFromFolder: () => Promise<{
      ok: boolean;
      canceled?: boolean;
      extension?: BrowserExtensionInfo;
      error?: string;
    }>;
    setEnabled: (
      id: string,
      enabled: boolean,
    ) => Promise<{
      ok: boolean;
      extension?: BrowserExtensionInfo;
      error?: string;
    }>;
    remove: (id: string) => Promise<{ ok: boolean; error?: string }>;

    // Store installs, toolbar actions and side panels come from ECHO AI's
    // extension host, which the ECHO OS shell does not ship: optional.
    /** Chrome Web Store / Edge Add-ons link or extension ID. */
    installFromStore: (input: string) => Promise<{
      ok: boolean;
      extension?: BrowserExtensionInfo;
      error?: string;
    }>;
    /** Toolbar buttons of the enabled extensions, for one tab. */
    actions: (
      tabWebContentsId: number | null,
    ) => Promise<{ ok: boolean; actions: BrowserExtensionAction[] }>;
    /** Open the popup / side panel, or tell the extension it was clicked. */
    clickAction: (
      id: string,
      tabWebContentsId: number | null,
      anchor: ExtensionActionAnchor,
    ) => Promise<{ ok: boolean; error?: string }>;
    showActionMenu: (
      id: string,
      tabWebContentsId: number | null,
    ) => Promise<{ ok: boolean }>;
    setPinned: (id: string, pinned: boolean) => Promise<{ ok: boolean }>;
    openOptions: (id: string) => Promise<{ ok: boolean; error?: string }>;
    sidePanelState: () => Promise<ExtensionSidePanelState | null>;
    setSidePanelBounds: (
      bounds: {
        left: number;
        top: number;
        width: number;
        height: number;
      } | null,
    ) => Promise<void>;
    closeSidePanel: (id: string) => Promise<void>;
  };

  clipboard?: {
    /** Copy application text without granting web pages clipboard read access. */
    writeText: (text: string) => Promise<{ ok: boolean; error?: string }>;
    readText?: () => Promise<string>;
    getHistory?: () => Promise<
      Array<{
        id: string;
        text: string;
        preview: string;
        hash: string;
        source: string;
        updatedAt: number;
      }>
    >;
    clearHistory?: () => Promise<{ ok: boolean; cleared?: number }>;
  };

  shell?: {
    getCapabilityPosture?: () => Promise<{
      runtime: string;
      platform: string;
      arch: string;
      nativeShell: boolean;
      nativeWindowBridge?: boolean;
      clipboardAutoSync: boolean;
      clipboardCount: number;
      kvmActive: boolean;
      timeMachineReady: boolean;
      trayActive: boolean;
      browserPipeReady: boolean;
      globalSpotlightReady: boolean;
      mediaPipeline?: {
        mpvAvailable: boolean;
        ffmpegAvailable: boolean;
        ffprobeAvailable: boolean;
        hwDecodeCapable: boolean;
      };
      hostCpuCount?: number;
      totalMemGb?: number;
    }>;
    windowControl?: (payload: {
      action: "bounds" | "alwaysOnTop" | "snap" | "focus";
      zone?: "left" | "right" | "maximize" | "restore" | "minimize";
      enabled?: boolean;
      bounds?: { x?: number; y?: number; width?: number; height?: number };
    }) => Promise<{ ok: boolean; error?: string; [key: string]: unknown }>;
    openQuickAsk?: () => Promise<{ ok: boolean }>;
    openVoicePill?: (opts?: { autoStart?: boolean }) => Promise<{
      ok: boolean;
      open?: boolean;
      windowId?: number | null;
      runtime?: string;
    }>;
    closeVoicePill?: () => Promise<{ ok: boolean; open?: boolean; runtime?: string }>;
    toggleVoicePill?: (opts?: { autoStart?: boolean }) => Promise<{
      ok: boolean;
      open?: boolean;
      windowId?: number | null;
      runtime?: string;
    }>;
    getVoicePillState?: () => Promise<{
      open: boolean;
      windowId?: number | null;
      runtime?: string;
    }>;
    focusMainWindow?: (opts?: { route?: string | null }) => Promise<{
      ok: boolean;
      runtime?: string;
    }>;
  };

  app: {
    getVersion: () => Promise<string>;
    openExternal: (url: string) => Promise<void>;
    getPlatform: () => Promise<NodeJS.Platform>;
    checkForUpdate?: () => void;
    installUpdate?: () => void;
  };

  nativeGlass?: {
    getCapabilities: () => Promise<{
      supported: boolean;
      backend?: string;
      reason?: string;
    }>;
    sync: (payload: {
      wallpaper: NativeLiquidGlassWallpaper;
      surfaces: NativeLiquidGlassSurface[];
    }) => Promise<{
      active: boolean;
      material?: string;
      backend?: string;
      surfaceCount: number;
    }>;
    deactivate: () => Promise<{ ok: boolean; error?: string }>;
  };

  desktopCompanion?: {
    getEnabled: () => Promise<boolean | null>;
    setEnabled: (enabled: boolean) => Promise<boolean | null>;
    setCovered: (covered: boolean) => Promise<null>;
    setTVHomeRegion?: (region: {
      x: number; y: number; width: number; height: number;
    } | null) => Promise<null>;
    getState?: () => Promise<Record<string, unknown> | null>;
    refresh?: () => Promise<Record<string, unknown> | null>;
  };

  system?: {
    getCapabilities: () => Promise<SystemActionCapabilities>;
    runAction: (
      action: "lock" | "logout" | "suspend" | "restart" | "shutdown",
    ) => Promise<{ ok: boolean; action?: string; error?: string }>;
  };

  updates?: {
    getCapabilities: () => Promise<SystemUpdateCapabilities>;
    getStatus: () => Promise<SystemUpdateStatus>;
    apply: () => Promise<{ ok: boolean; cancelled?: boolean; error?: string }>;
  };

  systemControls?: {
    getState: () => Promise<SystemControlState>;
    setWifiEnabled: (
      enabled: boolean,
    ) => Promise<{ ok: boolean; error?: string }>;
    setBluetoothEnabled: (
      enabled: boolean,
    ) => Promise<{ ok: boolean; error?: string }>;
    setAudioVolume: (
      percentage: number,
    ) => Promise<{ ok: boolean; error?: string }>;
    setAudioMuted?: (
      muted: boolean,
    ) => Promise<{ ok: boolean; error?: string }>;
    setDisplayBrightness: (
      percentage: number,
    ) => Promise<{ ok: boolean; error?: string }>;
    listAudioSinks?: () => Promise<{
      ok: boolean;
      sinks: Array<{ id: number; name: string; isDefault: boolean }>;
      error?: string;
    }>;
    setDefaultAudioSink?: (
      sinkId: number,
    ) => Promise<{ ok: boolean; sinkId?: number; error?: string }>;
    sendCecAction?: (
      action:
        | "power_on"
        | "standby"
        | "active_source"
        | "volume_up"
        | "volume_down"
        | "mute",
    ) => Promise<{ ok: boolean; action?: string; error?: string }>;
  };

  nativePlayer?: {
    getCapabilities: () => Promise<{
      available: boolean;
      binaryPath: string | null;
      backend: string | null;
      features: {
        hdrPassthrough: boolean;
        audioPassthrough: boolean;
        assSubtitles: boolean;
      };
    }>;
    launch: (options: {
      mediaId?: string;
      title?: string;
      url: string;
      startSeconds?: number;
      subtitleUrls?: string[];
      httpHeaders?: Record<string, string>;
      hdrPassthrough?: boolean;
      audioPassthrough?: boolean;
    }) => Promise<{
      ok: boolean;
      pid?: number | null;
      mediaId?: string;
      running?: boolean;
      error?: string;
    }>;
    command: (
      action:
        | "pause"
        | "resume"
        | "toggle_pause"
        | "seek"
        | "mute"
        | "cycle_sub"
        | "cycle_audio"
        | "sub_delay_delta"
        | "screenshot"
        | "quit",
      value?: number,
    ) => Promise<{ ok: boolean; dataUrl?: string; error?: string }>;
    getStatus: () => Promise<{
      running: boolean;
      mediaId: string;
      position: number;
      duration: number;
      paused: boolean;
    }>;
    screenshot: () => Promise<{
      ok: boolean;
      dataUrl?: string;
      error?: string;
    }>;
    stop: () => Promise<{ ok: boolean; stopped?: boolean }>;
  };

  notifications?: {
    getCapabilities: () => Promise<{ ok: boolean; reason?: string }>;
    list: () => Promise<{
      ok: boolean;
      notifications: NativeNotification[];
      error?: string;
    }>;
    close: (id: number) => Promise<{ ok: boolean; error?: string }>;
    clear: () => Promise<{ ok: boolean; error?: string }>;
    isSupported: () => Promise<boolean>;
    show: (payload: DesktopNotificationPayload) => Promise<{
      ok: boolean;
      id?: string;
      reason?: "invalid" | "unsupported" | "forbidden";
    }>;
  };

  desktop: {
    getAutomationPermissions: () => Promise<{
      supported: boolean;
      platform: NodeJS.Platform;
      screenRecording: "granted" | "denied" | "restricted" | "unknown";
      accessibility: "granted" | "denied" | "unknown";
    }>;
    openAutomationPermission: (
      permission: "screen-recording" | "accessibility",
    ) => Promise<{ ok: boolean; error?: string }>;
    listItems: () => Promise<{
      ok: boolean;
      desktopPath?: string;
      items: NativeDesktopItem[];
      error?: string;
    }>;
    openItem: (path: string) => Promise<{ ok: boolean; error?: string }>;
    revealItem?: (path: string) => Promise<{ ok: boolean; error?: string }>;
    /** Moves one direct Desktop item to the operating system trash. */
    trashItem: (path: string) => Promise<{ ok: boolean; error?: string }>;
    installContextMenu: () => Promise<{ ok: boolean; error?: string }>;
    removeContextMenu: () => Promise<{ ok: boolean; error?: string }>;
    moveItem: (srcPath: string, destDir: string) => Promise<DesktopMoveResult>;
    moveItemsBatch: (
      items: Array<{ srcPath: string; category: string }>,
    ) => Promise<DesktopMoveResult & { moved: number; skipped: number }>;
    undoMoves: (
      operationId?: string,
    ) => Promise<DesktopMoveResult & { undone: number }>;
    getSystemInfo: () => Promise<{
      ok: boolean;
      cpu?: {
        model: string;
        cores: number;
        usage: number;
      };
      memory?: {
        total: number;
        used: number;
        percent: number;
      };
      uptime?: number;
      platform?: string;
      error?: string;
    }>;
    /** Capture a read-only thumbnail of the selected browser/app window for
     * the automation picture-in-picture surface. */
    captureAutomationPreview: (request: {
      kind: "browser_tab" | "desktop_window";
      id: string;
      title: string;
      appId?: string;
      appName?: string;
      width?: number;
      height?: number;
    }) => Promise<{
      ok: boolean;
      dataUrl?: string;
      width?: number;
      height?: number;
      sourceId?: string;
      sourceName?: string;
      iconUrl?: string;
      matched?: boolean;
      error?: string;
    }>;
  };

  backend: {
    /** Owned process evidence; HTTP readiness is probed separately. */
    getStatus?: () => Promise<{
      state: "starting" | "running" | "failed";
      reason?: "spawn-error" | "process-exit";
      exitCode?: number | null;
    }>;
    /** Return the actual desktop backend URL selected by the Electron main process. */
    getBaseURL: () => Promise<string>;
    /* Implementation note. */
    restart: () => Promise<{ ok: boolean; reason?: string }>;
    /** Lazily install a heavy optional capability group (browser/vision/code-intel…). */
    ensureOptionalDeps?: (
      group: string,
    ) => Promise<{ ok: boolean; reason?: string }>;
  };

  window: {
    // Resize the native shell to match the selected device preview.
    setDeviceBounds: (
      mode: DevicePreset,
      width?: number,
      height?: number,
    ) => Promise<{ ok: boolean; mode?: DevicePreset; reason?: string }>;
    // Update the native title bar overlay colors.
    setTitleBarOverlay: (opts: {
      color: string;
      symbolColor: string;
    }) => Promise<{ ok: boolean; error?: string }>;
    /** Desktop organizer overlay: when enabled, transparent empty areas pass
     * mouse events through to the real Windows desktop. */
    setMousePassthrough: (
      enabled: boolean,
    ) => Promise<{ ok: boolean; enabled?: boolean; error?: string }>;
    /** Open DevTools for the host renderer (used by the preview panel's
     * inspector button so the user can examine runtime errors). */
    openDevTools: () => Promise<{ ok: boolean; error?: string }>;
    isFullScreen: () => Promise<{ ok: boolean; fullScreen?: boolean }>;
    getScreenBounds?: () => Promise<{
      ok: boolean;
      windowBounds?: { x: number; y: number; width: number; height: number };
      /** 内容区（网页视口）在屏幕上的位置，用于把屏幕坐标换算成页面坐标。 */
      contentBounds?: { x: number; y: number; width: number; height: number };
      bounds?: { x: number; y: number; width: number; height: number };
      workArea?: { x: number; y: number; width: number; height: number };
      scaleFactor?: number;
      error?: string;
    }>;
  };

  /** Optional compatibility hook. Echo OS does not bundle the legacy pet
   * sidecar; callers must degrade to a no-op when this bridge is absent. */
  pet?: {
    /** Start the Godot desktop pet sidecar process. */
    start?: () => Promise<{
      ok: boolean;
      reason?: string;
      alreadyRunning?: boolean;
    }>;
    /** Stop the Godot desktop pet sidecar process. */
    stop?: () => Promise<{ ok: boolean }>;
    isRunning?: () => Promise<{ ok: boolean; running: boolean }>;
    sendEvent: (
      state:
        | "idle"
        | "thinking"
        | "working"
        | "waiting_user"
        | "success"
        | "error",
    ) => Promise<{ ok: boolean; running?: boolean; reason?: string }>;
    /** Send a raw agent event type (e.g. "agent.thinking"). */
    sendRaw?: (
      type: string,
      extra?: Record<string, unknown>,
    ) => Promise<{ ok: boolean; running?: boolean; reason?: string }>;
  };

  /* Implementation note. */
  bridge: {
    // Active browser tab bridge used by the Electron main process.
    setActiveTab: (webContentsId: number | null) => void;
  };

  on: (
    channel:
      | "app:update-downloaded"
      | "app:deep-link"
      | "browser:open-tab"
      | "browser:tab-crashed"
      | "browser:keyboard-shortcut"
      | "browser:download-event"
      // Sent by ECHO AI's shell; the ECHO OS shell does not emit them yet,
      // so listening is harmless and the features they drive stay idle.
      | "browser:ask-selection"
      | "browser:webview-pointer"
      | "browser:password-offer"
      | "browser:extension-actions-changed"
      | "browser:extension-side-panel-changed"
      | "browser:open-extensions"
      | "browser:focus-webcontents"
      | "browser:close-webcontents"
      | "desktop:organize-now"
      | "desktop:items-changed"
      | "backend:bootstrap-progress"
      | "window:fullscreen-changed"
      | "notification:clicked"
      | "shell:open-quick-ask"
      | "shell:open-voice-pill"
      | "shell:focus-main-window"
      | "shell:open-spotlight",
    listener: (...args: unknown[]) => void,
  ) => () => void;
}

declare global {
  interface Window {
    echo?: EchoElectronAPI;
    __ECHO_DESKTOP__?: boolean;
  }

  // Implementation note.
  // Implementation note.
  // Implementation note.
  namespace JSX {
    interface IntrinsicElements {
      webview: Omit<
        React.DetailedHTMLProps<React.HTMLAttributes<HTMLElement>, HTMLElement>,
        "allowpopups"
      > & {
        src?: string;
        partition?: string;
        allowpopups?: string;
        useragent?: string;
        preload?: string;
        httpreferrer?: string;
        disablewebsecurity?: string;
        nodeintegration?: string;
        plugins?: string;
        webpreferences?: string;
      };
    }
  }
}

export {};
