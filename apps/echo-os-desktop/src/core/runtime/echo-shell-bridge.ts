/**
 * Frontend Mojo IPC adapter for running Echo OS / Echo AI directly inside
 * Echo-Chromium (`echo_shell.exe` / `echo_shell`) without Electron.
 *
 * When launched under `echo_shell`, `echo_render_frame_observer.cc` freezes
 * `window.echoIPC` (`invoke`, `send`, `on`, `once`, `off`) on trusted origins.
 * Calling `installEchoShellBridge()` adapts that primitive onto `window.echo`
 * matching the `EchoElectronAPI` contract.
 */

export interface EchoIPCPrimitive {
  invoke: (channel: string, ...args: unknown[]) => Promise<unknown>;
  send: (channel: string, ...args: unknown[]) => void;
  on: (channel: string, listener: (...args: unknown[]) => void) => () => void;
  once?: (channel: string, listener: (...args: unknown[]) => void) => () => void;
  off?: (channel: string, listener: (...args: unknown[]) => void) => void;
}

const EVENT_CHANNELS = [
  "app:update-downloaded",
  "app:deep-link",
  "browser:open-tab",
  "browser:tab-crashed",
  "browser:keyboard-shortcut",
  "browser:download-event",
  "browser:ask-selection",
  "browser:webview-pointer",
  "browser:password-offer",
  "browser:extension-actions-changed",
  "browser:extension-side-panel-changed",
  "browser:open-extensions",
  "browser:focus-webcontents",
  "browser:close-webcontents",
  "desktop:organize-now",
  "desktop:items-changed",
  "shell:open-quick-ask",
  "shell:open-voice-pill",
  "shell:focus-main-window",
  "shell:open-spotlight",
  "backend:bootstrap-progress",
  "window:fullscreen-changed",
  "notification:clicked",
] as const;

export function isEchoShellRuntime(): boolean {
  if (typeof window === "undefined") return false;
  const win = window as unknown as Record<string, unknown>;
  return Boolean(win.echoIPC && !win.echo);
}

function createChannelMap(
  ipc: EchoIPCPrimitive,
  methods: Record<string, string>,
): Record<string, (...args: unknown[]) => Promise<unknown>> {
  const out: Record<string, (...args: unknown[]) => Promise<unknown>> = {};
  for (const [key, channel] of Object.entries(methods)) {
    out[key] = (...args: unknown[]) => ipc.invoke(channel, ...args);
  }
  return out;
}

export async function installEchoShellBridge(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  const win = window as unknown as Record<string, unknown>;

  // Preserve Electron preload bridge when present.
  if (win.echo) return false;

  const ipc = win.echoIPC as EchoIPCPrimitive | undefined;
  if (!ipc || typeof ipc.invoke !== "function") return false;

  let backendBaseURL = "";
  try {
    const resolved = await ipc.invoke("backend:getBaseURL");
    if (typeof resolved === "string") {
      backendBaseURL = resolved;
    }
  } catch {
    backendBaseURL = "";
  }

  let platform = "win32";
  try {
    const resolvedPlatform = await ipc.invoke("app:getPlatform");
    if (typeof resolvedPlatform === "string" && resolvedPlatform) {
      platform = resolvedPlatform;
    }
  } catch {
    platform = "win32";
  }

  const invoke =
    (channel: string) =>
    (...args: unknown[]) =>
      ipc.invoke(channel, ...args);

  const api = {
    isElectron: false,
    isEchoShell: true,
    runtime: "echo-shell" as const,
    platform,
    windowControlsOverlay: false,
    backendBaseURL,
    auth: createChannelMap(ipc, {
      desktopOwnerLogin: "auth:desktopOwnerLogin",
    }),
    clipboard: createChannelMap(ipc, {
      readText: "clipboard:readText",
      writeText: "clipboard:writeText",
      getHistory: "clipboard:getHistory",
      getAutoSyncState: "clipboard:getAutoSyncState",
      setAutoSync: "clipboard:setAutoSync",
    }),
    apps: createChannelMap(ipc, {
      list: "apps:list",
      launch: "apps:launch",
    }),
    windows: createChannelMap(ipc, {
      getCapabilities: "windows:getCapabilities",
      list: "windows:list",
      focus: "windows:focus",
      minimize: "windows:minimize",
      close: "windows:close",
    }),
    browser: createChannelMap(ipc, {
      setDevice: "browser:setDevice",
      executeJS: "browser:executeJS",
      executeIsolated: "browser:executeIsolated",
      reload: "browser:reload",
      goBack: "browser:goBack",
      goForward: "browser:goForward",
      openDevTools: "browser:openDevTools",
      capturePage: "browser:capturePage",
      extractText: "browser:extractText",
      click: "browser:click",
      type: "browser:type",
      hover: "browser:hover",
      scroll: "browser:scroll",
      waitFor: "browser:waitFor",
      pressKey: "browser:pressKey",
      getAriaTree: "browser:getAriaTree",
      getCurrentUrl: "browser:getCurrentUrl",
      clearSiteData: "browser:clearSiteData",
      clearBrowsingData: "browser:clearBrowsingData",
      listPasswords: "browser:listPasswords",
      savePassword: "browser:savePassword",
      deletePassword: "browser:deletePassword",
      fillPassword: "browser:fillPassword",
      resolvePasswordOffer: "browser:resolvePasswordOffer",
      listPasswordNeverSites: "browser:listPasswordNeverSites",
      removePasswordNeverSite: "browser:removePasswordNeverSite",
      listSitePermissions: "browser:listSitePermissions",
      setSitePermission: "browser:setSitePermission",
      showDownloadInFolder: "browser:showDownloadInFolder",
      openDownload: "browser:openDownload",
      pauseDownload: "browser:pauseDownload",
      resumeDownload: "browser:resumeDownload",
      cancelDownload: "browser:cancelDownload",
      retryDownload: "browser:retryDownload",
      print: "browser:print",
      importBookmarks: "browser:importBookmarks",
      getNavigationHistory: "browser:getNavigationHistory",
      queueNavigationRestore: "browser:queueNavigationRestore",
    }),
    dialog: createChannelMap(ipc, {
      open: "dialog:open",
      save: "dialog:save",
    }),
    extensions: createChannelMap(ipc, {
      list: "extensions:list",
      installFromFolder: "extensions:installFromFolder",
      installFromStore: "extensions:installFromStore",
      setEnabled: "extensions:setEnabled",
      remove: "extensions:remove",
      actions: "extensions:actions",
      clickAction: "extensions:clickAction",
      showActionMenu: "extensions:showActionMenu",
      setPinned: "extensions:setPinned",
      openOptions: "extensions:openOptions",
      sidePanelState: "extensions:sidePanelState",
      setSidePanelBounds: "extensions:setSidePanelBounds",
      closeSidePanel: "extensions:closeSidePanel",
    }),
    app: {
      getVersion: invoke("app:getVersion"),
      openExternal: invoke("app:openExternal"),
      getPlatform: invoke("app:getPlatform"),
      checkForUpdate: () => ipc.send("app:check-for-update"),
      installUpdate: () => ipc.send("app:install-update"),
    },
    nativeGlass: createChannelMap(ipc, {
      getCapabilities: "nativeGlass:getCapabilities",
      sync: "nativeGlass:sync",
      deactivate: "nativeGlass:deactivate",
    }),
    system: createChannelMap(ipc, {
      getCapabilities: "system:getCapabilities",
      runAction: "system:runAction",
    }),
    updates: createChannelMap(ipc, {
      getCapabilities: "updates:getCapabilities",
      getStatus: "updates:getStatus",
      apply: "updates:apply",
    }),
    systemControls: createChannelMap(ipc, {
      getState: "controls:getState",
      setWifiEnabled: "controls:setWifiEnabled",
      setBluetoothEnabled: "controls:setBluetoothEnabled",
      setAudioVolume: "controls:setAudioVolume",
      setAudioMuted: "controls:setAudioMuted",
      setDisplayBrightness: "controls:setDisplayBrightness",
      listAudioSinks: "controls:listAudioSinks",
      setDefaultAudioSink: "controls:setDefaultAudioSink",
      sendCecAction: "controls:sendCecAction",
    }),
    nativePlayer: createChannelMap(ipc, {
      getCapabilities: "nativePlayer:getCapabilities",
      launch: "nativePlayer:launch",
      command: "nativePlayer:command",
      getStatus: "nativePlayer:getStatus",
      screenshot: "nativePlayer:screenshot",
      stop: "nativePlayer:stop",
    }),
    notifications: createChannelMap(ipc, {
      getCapabilities: "notifications:getCapabilities",
      list: "notifications:list",
      close: "notifications:close",
      clear: "notifications:clear",
      isSupported: "notifications:isSupported",
      show: "notifications:show",
    }),
    desktop: createChannelMap(ipc, {
      getAutomationPermissions: "desktop:getAutomationPermissions",
      openAutomationPermission: "desktop:openAutomationPermission",
      listItems: "desktop:listItems",
      searchFiles: "desktop:searchFiles",
      readFilePreview: "desktop:readFilePreview",
      openItem: "desktop:openItem",
      trashItem: "desktop:trashItem",
      installContextMenu: "desktop:installContextMenu",
      removeContextMenu: "desktop:removeContextMenu",
      moveItem: "desktop:moveItem",
      moveItemsBatch: "desktop:moveItemsBatch",
      undoMoves: "desktop:undoMoves",
      getSystemInfo: "desktop:getSystemInfo",
      captureAutomationPreview: "desktop:captureAutomationPreview",
    }),
    backend: createChannelMap(ipc, {
      getStatus: "backend:getStatus",
      getBaseURL: "backend:getBaseURL",
      restart: "backend:restart",
      ensureOptionalDeps: "backend:ensureOptionalDeps",
    }),
    window: createChannelMap(ipc, {
      setDeviceBounds: "window:setDeviceBounds",
      setTitleBarOverlay: "window:setTitleBarOverlay",
      setMousePassthrough: "window:setMousePassthrough",
      openDevTools: "window:openDevTools",
      isFullScreen: "window:isFullScreen",
      getScreenBounds: "window:getScreenBounds",
    }),
    desktopCompanion: createChannelMap(ipc, {
      getEnabled: "desktopCompanion:getEnabled",
      setEnabled: "desktopCompanion:setEnabled",
      setCovered: "desktopCompanion:setCovered",
      setTVHomeRegion: "desktopCompanion:setTVHomeRegion",
      getState: "desktopCompanion:getState",
      refresh: "desktopCompanion:refresh",
    }),
    pet: createChannelMap(ipc, {
      start: "pet:start",
      stop: "pet:stop",
      isRunning: "pet:isRunning",
      sendEvent: "pet:sendEvent",
      sendRaw: "pet:sendRaw",
    }),
    echoBrowser: createChannelMap(ipc, {
      getStatus: "echoBrowser:getStatus",
      launch: "echoBrowser:launch",
      stop: "echoBrowser:stop",
      listTabs: "echoBrowser:listTabs",
      captureSnapshot: "echoBrowser:captureSnapshot",
      startRecording: "echoBrowser:startRecording",
      recordStep: "echoBrowser:recordStep",
      stopRecording: "echoBrowser:stopRecording",
      listRecordings: "echoBrowser:listRecordings",
    }),
    timeMachine: createChannelMap(ipc, {
      createSnapshot: "timeMachine:createSnapshot",
      listSnapshots: "timeMachine:listSnapshots",
      restoreSnapshot: "timeMachine:restoreSnapshot",
      deleteSnapshot: "timeMachine:deleteSnapshot",
    }),
    kvm: createChannelMap(ipc, {
      getState: "kvm:getState",
      startServer: "kvm:startServer",
      stopServer: "kvm:stopServer",
      connectPeer: "kvm:connectPeer",
      disconnect: "kvm:disconnect",
      sendEvent: "kvm:sendEvent",
      pingPeer: "kvm:pingPeer",
    }),
    shell: createChannelMap(ipc, {
      openQuickAsk: "shell:openQuickAsk",
      getCapabilityPosture: "shell:getCapabilityPosture",
      windowControl: "shell:windowControl",
      openVoicePill: "shell:openVoicePill",
      closeVoicePill: "shell:closeVoicePill",
      toggleVoicePill: "shell:toggleVoicePill",
      getVoicePillState: "shell:getVoicePillState",
      focusMainWindow: "shell:focusMainWindow",
    }),
    bridge: {
      setActiveTab: (webContentsId: unknown) =>
        ipc.send("bridge:setActiveTab", webContentsId),
    },
    on: (channel: string, listener: (...args: unknown[]) => void) => {
      if (!EVENT_CHANNELS.includes(channel as (typeof EVENT_CHANNELS)[number])) {
        throw new Error(`unknown event channel: ${channel}`);
      }
      const wrapped = (_event: unknown, ...args: unknown[]) => listener(...args);
      const off = ipc.on(channel, wrapped);
      return typeof off === "function"
        ? off
        : () => {
            ipc.off?.(channel, wrapped);
          };
    },
  };

  win.echo = api;
  win.__ECHO_DESKTOP__ = true;
  win.__ECHO_SHELL__ = true;
  return true;
}
