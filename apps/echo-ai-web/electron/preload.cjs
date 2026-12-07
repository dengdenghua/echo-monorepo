/**
 * Echo desktop shell — preload bridge.
 *
 * Exposes window.echo implementing the EchoElectronAPI contract
 * declared in src/types/electron.d.ts. Every method maps 1:1 onto an
 * ipcMain.handle channel in main.cjs.
 */
const { contextBridge, ipcRenderer } = require("electron");

const invoke =
  (channel) =>
  (...args) =>
    ipcRenderer.invoke(channel, ...args);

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
  "backend:bootstrap-progress",
  "window:fullscreen-changed",
  "notification:clicked",
];

const api = {
  isElectron: true,
  platform: process.platform,
  windowControlsOverlay: process.argv.includes("--echo-titlebar-overlay"),
  useDevApiProxy: process.argv.includes("--echo-dev-api-proxy"),
  backendBaseURL: ipcRenderer.sendSync("backend:getBaseURLSync"),

  clipboard: { writeText: invoke("clipboard:writeText") },

  browser: {
    setDevice: invoke("browser:setDevice"),
    executeJS: invoke("browser:executeJS"),
    executeIsolated: invoke("browser:executeIsolated"),
    reload: invoke("browser:reload"),
    goBack: invoke("browser:goBack"),
    goForward: invoke("browser:goForward"),
    openDevTools: invoke("browser:openDevTools"),
    capturePage: invoke("browser:capturePage"),
    extractText: invoke("browser:extractText"),
    click: invoke("browser:click"),
    type: invoke("browser:type"),
    hover: invoke("browser:hover"),
    scroll: invoke("browser:scroll"),
    waitFor: invoke("browser:waitFor"),
    pressKey: invoke("browser:pressKey"),
    getAriaTree: invoke("browser:getAriaTree"),
    getCurrentUrl: invoke("browser:getCurrentUrl"),
    clearSiteData: invoke("browser:clearSiteData"),
    clearBrowsingData: invoke("browser:clearBrowsingData"),
    listPasswords: invoke("browser:listPasswords"),
    savePassword: invoke("browser:savePassword"),
    deletePassword: invoke("browser:deletePassword"),
    fillPassword: invoke("browser:fillPassword"),
    resolvePasswordOffer: invoke("browser:resolvePasswordOffer"),
    listPasswordNeverSites: invoke("browser:listPasswordNeverSites"),
    removePasswordNeverSite: invoke("browser:removePasswordNeverSite"),
    listSitePermissions: invoke("browser:listSitePermissions"),
    setSitePermission: invoke("browser:setSitePermission"),
    showDownloadInFolder: invoke("browser:showDownloadInFolder"),
    openDownload: invoke("browser:openDownload"),
    pauseDownload: invoke("browser:pauseDownload"),
    resumeDownload: invoke("browser:resumeDownload"),
    cancelDownload: invoke("browser:cancelDownload"),
    retryDownload: invoke("browser:retryDownload"),
    print: invoke("browser:print"),
    importBookmarks: invoke("browser:importBookmarks"),
    getNavigationHistory: invoke("browser:getNavigationHistory"),
    queueNavigationRestore: invoke("browser:queueNavigationRestore"),
  },

  dialog: {
    open: invoke("dialog:open"),
    save: invoke("dialog:save"),
  },

  extensions: {
    list: invoke("extensions:list"),
    installFromFolder: invoke("extensions:installFromFolder"),
    installFromStore: invoke("extensions:installFromStore"),
    setEnabled: invoke("extensions:setEnabled"),
    remove: invoke("extensions:remove"),
    actions: invoke("extensions:actions"),
    clickAction: invoke("extensions:clickAction"),
    showActionMenu: invoke("extensions:showActionMenu"),
    setPinned: invoke("extensions:setPinned"),
    openOptions: invoke("extensions:openOptions"),
    sidePanelState: invoke("extensions:sidePanelState"),
    setSidePanelBounds: invoke("extensions:setSidePanelBounds"),
    closeSidePanel: invoke("extensions:closeSidePanel"),
  },

  app: {
    getVersion: invoke("app:getVersion"),
    openExternal: invoke("app:openExternal"),
    getPlatform: invoke("app:getPlatform"),
    // Auto-update (no-op when electron-updater is unavailable / non-packaged).
    checkForUpdate: () => ipcRenderer.send("app:check-for-update"),
    installUpdate: () => ipcRenderer.send("app:install-update"),
  },

  desktop: {
    getAutomationPermissions: invoke("desktop:getAutomationPermissions"),
    openAutomationPermission: invoke("desktop:openAutomationPermission"),
    listItems: invoke("desktop:listItems"),
    openItem: invoke("desktop:openItem"),
    revealItem: invoke("desktop:revealItem"),
    trashItem: invoke("desktop:trashItem"),
    installContextMenu: invoke("desktop:installContextMenu"),
    removeContextMenu: invoke("desktop:removeContextMenu"),
    moveItem: invoke("desktop:moveItem"),
    moveItemsBatch: invoke("desktop:moveItemsBatch"),
    undoMoves: invoke("desktop:undoMoves"),
    getSystemInfo: invoke("desktop:getSystemInfo"),
    captureAutomationPreview: invoke("desktop:captureAutomationPreview"),
  },

  backend: {
    getStatus: invoke("backend:getStatus"),
    getBaseURL: invoke("backend:getBaseURL"),
    restart: invoke("backend:restart"),
    ensureOptionalDeps: invoke("backend:ensureOptionalDeps"),
  },

  auth: {
    desktopOwnerLogin: invoke("auth:desktopOwnerLogin"),
  },

  notifications: {
    isSupported: invoke("notifications:isSupported"),
    show: invoke("notifications:show"),
  },

  window: {
    setDeviceBounds: invoke("window:setDeviceBounds"),
    setTitleBarOverlay: invoke("window:setTitleBarOverlay"),
    setMousePassthrough: invoke("window:setMousePassthrough"),
    openDevTools: invoke("window:openDevTools"),
    isFullScreen: invoke("window:isFullScreen"),
  },

  desktopCompanion: {
    getEnabled: invoke("desktopCompanion:getEnabled"),
    setEnabled: invoke("desktopCompanion:setEnabled"),
    setCovered: invoke("desktopCompanion:setCovered"),
    setTVHomeRegion: invoke("desktopCompanion:setTVHomeRegion"),
    getState: invoke("desktopCompanion:getState"),
    refresh: invoke("desktopCompanion:refresh"),
  },

  pet: {
    start: invoke("pet:start"),
    stop: invoke("pet:stop"),
    isRunning: invoke("pet:isRunning"),
    sendEvent: invoke("pet:sendEvent"),
    sendRaw: invoke("pet:sendRaw"),
  },

  bridge: {
    setActiveTab: (webContentsId) =>
      ipcRenderer.send("bridge:setActiveTab", webContentsId),
  },

  on: (channel, listener) => {
    if (!EVENT_CHANNELS.includes(channel)) {
      throw new Error(`unknown event channel: ${channel}`);
    }
    const wrapped = (_event, ...args) => listener(...args);
    ipcRenderer.on(channel, wrapped);
    return () => ipcRenderer.removeListener(channel, wrapped);
  },
};

contextBridge.exposeInMainWorld("echo", api);
contextBridge.exposeInMainWorld("__ECHO_DESKTOP__", true);
