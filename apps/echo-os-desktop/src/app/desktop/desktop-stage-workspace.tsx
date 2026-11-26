import {
  DesktopStartGuide,
} from "@/appliance/desktop-start-guide";
import {
  taskWorkspaceRoute,
} from "@/core/router/task-workspace-route";
import {
  isLocalDatabaseRoute,
} from "@/core/workbench/apps";
import {
  IntentDesktopSurface,
} from "@/appliance/intent-desktop-surface";
import {
  AppWindowIcon,
  ArchiveIcon,
  ExternalLinkIcon,
  FileTextIcon,
  FolderIcon,
  FolderInputIcon,
  ImageIcon,
  Loader2Icon,
  RotateCcwIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import {
  toast,
} from "sonner";
import {
  OrganizerResult,
} from "./organizer-result";
import {
  dismissCrossScreenHandoff,
  type CrossScreenHandoff,
} from "@/core/ambient";
import {
  uploadFiles,
} from "@/core/uploads/api";
import {
  cn,
} from "@/lib/utils";
import {
  startEchoTask,
} from "@/appliance/task-space";
import {
  MacDesktopIcon,
} from "@/appliance/macos-shell";
import {
  DESKTOP_WORKBENCH_APP,
  ARCHIVE_FOLDER_MAP,
  DESKTOP_CATEGORIES,
  getDesktopItemCategory,
  stageWorkbenchComposerFiles,
} from "@/app/desktop/desktop-catalog";
import type { DesktopCoreState } from "@/app/desktop/use-desktop-core";
import type { DesktopWindowsState } from "@/app/desktop/use-desktop-windows";
import type { DesktopAppsAndApprovalsState } from "@/app/desktop/use-desktop-apps-and-approvals";
import type { DesktopItemsAndDockState } from "@/app/desktop/use-desktop-items-and-dock";

export function DesktopStageWorkspace({
  core,
  wins,
  apps,
  items,
}: {
  core: DesktopCoreState;
  wins: DesktopWindowsState;
  apps: DesktopAppsAndApprovalsState;
  items: DesktopItemsAndDockState;
}) {
  const {
    actor,
    desktopActiveRoom,
    desktopAgents,
    desktopDrawerOpen,
    desktopMode,
    desktopTheme,
    handleDismissTvHandoff,
    handleHandoffTaskToTV,
    handleSelectDesktopTheme,
    incomingTvHandoffs,
    intentInsertTextRef,
    isTvPreview,
    liquidGlassStyle,
    onlineAndroidDeviceCount,
    refreshTaskProjection,
    setDesktopActiveRoom,
    setDesktopDrawerOpen,
    setDesktopMode,
    setMemorySentinelOpen,
    setOverlay,
    taskProjection,
    taskProjectionError,
    trashEntries,
    trustedMcpCount,
    user,
    visibleDesktopApps,
  } = core;
  const {
    openApp,
    openLiquidGlass,
    openPhoneMirror,
    openSystemAgentSettings,
    openSystemSettingsSection,
    openWorkspace,
    setTaskSpaceOpen,
  } = wins;
  const {
    closeNativeWindow,
    desktopShortcuts,
    desktopSuggestions,
    focusNativeWindow,
    handleRequestDesktopApprovalDecision,
    minimizeNativeWindow,
    openAppStore,
    openTaskSpace,
    openTaskThread,
  } = apps;
  const {
    archiveDesktopFile,
    archiving,
    closeButtonRef,
    contextMenu,
    cycleWallpaper,
    desktopCategory,
    desktopMenu,
    desktopSearch,
    dragOverCategory,
    drawerRef,
    filteredDesktopItems,
    groupedDesktopItems,
    handleAutoArchive,
    handleContextMenuAction,
    handleEmptyTrash,
    handleOpenTrash,
    handleUndo,
    itemsError,
    loadingItems,
    nativeDesktopItems,
    nativeWindowMenu,
    openDesktopFile,
    organizer,
    refreshDesktopItems,
    setContextMenu,
    setDesktopCategory,
    setDesktopMenu,
    setDesktopSearch,
    setDragOverCategory,
    setNativeWindowMenu,
    setTrashMenu,
    trashMenu,
    undoing,
  } = items;
  return (
    <>
        <div className="relative z-10 min-h-0 flex-1 pt-[25px]">
          <IntentDesktopSurface
            onOpenPhoneMirror={openPhoneMirror}
            mode={desktopMode}
            onModeChange={setDesktopMode}
            theme={desktopTheme}
            onThemeChange={handleSelectDesktopTheme}
            activeRoom={desktopActiveRoom}
            onActiveRoomChange={setDesktopActiveRoom}
            hideTopControlBar={true}
            tasks={
              taskProjection?.tasks ?? (taskProjectionError ? [] : undefined)
            }
            tasksAvailable={
              taskProjection ? taskProjection.available : !taskProjectionError
            }
            agents={desktopAgents}
            suggestions={desktopSuggestions}
            trustedMcpCount={trustedMcpCount}
            onlineAndroidDeviceCount={onlineAndroidDeviceCount}
            onOpenMemorySentinel={() => setMemorySentinelOpen(true)}
            onHandoffTaskToTV={handleHandoffTaskToTV}
            incomingHandoffs={incomingTvHandoffs}
            onAcceptHandoff={(handoff: CrossScreenHandoff) => {
              dismissCrossScreenHandoff(handoff.id, actor);
              if (handoff.threadId) {
                openWorkspace(
                  taskWorkspaceRoute({
                    threadId: handoff.threadId,
                  }),
                  { title: `接力 · ${handoff.title}` },
                );
                return;
              }
              openApp(
                DESKTOP_WORKBENCH_APP,
                taskWorkspaceRoute({
                  prompt: handoff.prompt || handoff.summary || handoff.title,
                }),
              );
            }}
            onDismissHandoff={handleDismissTvHandoff}
            exposeInsertTextRef={intentInsertTextRef}
            onOpenTask={openTaskThread}
            onOpenTaskSpace={openTaskSpace}
            onRequestApprovalDecision={handleRequestDesktopApprovalDecision}
            onOpenWorkbench={(prompt, agentId, files) => {
              if (files && files.length > 0) {
                void stageWorkbenchComposerFiles(files).finally(() => {
                  openApp(
                    DESKTOP_WORKBENCH_APP,
                    taskWorkspaceRoute({ prompt, agentId }),
                  );
                });
                return;
              }
              openApp(
                DESKTOP_WORKBENCH_APP,
                taskWorkspaceRoute({ prompt, agentId }),
              );
            }}
            onDispatchIntent={(prompt, agentId, files) =>
              // 后台启动，不开工作台窗口。需要授权的操作由服务端挂起，停在
              // 任务空间等用户决定，不会因为没人看着而被超时拒绝。
              startEchoTask(prompt, agentId).then(
                async (result) => {
                  if (files && files.length > 0) {
                    try {
                      await uploadFiles(result.thread_id, files);
                    } catch {
                      toast.warning("任务已启动，但部分附件上传失败");
                    }
                  }
                  // 任务登记后尽快出现在桌面和任务轨上，不必等下一轮轮询。
                  refreshTaskProjection();
                  window.setTimeout(refreshTaskProjection, 2_000);
                  return true;
                },
                async (error: unknown) => {
                  toast.error(
                    error instanceof Error ? error.message : "无法启动任务",
                    {
                      description: "已在工作台里保留草稿，检查后可以手动发送。",
                    },
                  );
                  if (files && files.length > 0) {
                    await stageWorkbenchComposerFiles(files);
                  }
                  openApp(
                    DESKTOP_WORKBENCH_APP,
                    taskWorkspaceRoute({ prompt, agentId }),
                  );
                  return false;
                },
              )
            }
            onOpenApp={(appId) => {
              const app = visibleDesktopApps.find(
                (entry) => entry.route === appId,
              );
              if (app) openApp(app);
            }}
          >
            {!isTvPreview && (
              <DesktopStartGuide
                identity={user?.actor_id || user?.user_id || "local"}
                completedTasks={taskProjection?.counts.completed ?? 0}
                onStorage={() => openSystemSettingsSection("sharing")}
                onModel={() => openSystemAgentSettings("models")}
                onPermissions={() =>
                  openSystemAgentSettings("automationSecurity")
                }
                onStart={(prompt) =>
                  openApp(DESKTOP_WORKBENCH_APP, taskWorkspaceRoute({ prompt }))
                }
                onResults={() => setTaskSpaceOpen(true)}
                onDatabase={() => {
                  const app = visibleDesktopApps.find((entry) =>
                    isLocalDatabaseRoute(entry.route),
                  );
                  if (app) openApp(app);
                }}
                onApps={openAppStore}
              />
            )}
            {desktopMode !== "pure" && (
              <div className="mac-desktop-icons">
                {desktopShortcuts.map((app) => (
                  <MacDesktopIcon key={app.id} app={app} />
                ))}
              </div>
            )}
          </IntentDesktopSurface>
        </div>
        {window.echo?.desktop && (
          <div
            aria-hidden={!desktopDrawerOpen}
            className={cn(
              "absolute inset-0 z-[65] transition-all duration-300 ease-out",
              desktopDrawerOpen
                ? "pointer-events-auto opacity-100"
                : "pointer-events-none opacity-0",
            )}
          >
            <div
              data-desktop-interactive
              className={cn(
                "absolute inset-0 bg-black/18 px-8 pb-28 pt-14 backdrop-blur-sm transition-opacity duration-300",
                desktopDrawerOpen ? "opacity-100" : "opacity-0",
              )}
              onClick={() => setDesktopDrawerOpen(false)}
            />
            <section
              ref={drawerRef}
              role="dialog"
              aria-modal={desktopDrawerOpen || undefined}
              aria-labelledby="desktop-drawer-title"
              className={cn(
                "absolute inset-x-8 bottom-28 top-14 mx-auto max-w-[760px] rounded-[28px] border border-border bg-card/90 p-5 text-card-foreground shadow-[var(--echo-shadow-window)] backdrop-blur-2xl transition-all duration-300 ease-out",
                desktopDrawerOpen
                  ? "translate-y-0 opacity-100"
                  : "translate-y-4 opacity-0",
              )}
            >
              <div className="flex items-center justify-between">
                <div>
                  <h2
                    id="desktop-drawer-title"
                    className="text-base font-semibold"
                  >
                    桌面助手
                  </h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {loadingItems
                      ? "正在读取桌面文件..."
                      : itemsError
                        ? itemsError
                        : `${nativeDesktopItems.length} 个桌面项目已收纳`}
                  </p>
                </div>
                <div className="flex items-center gap-1.5">
                  {!itemsError && (
                    <button
                      type="button"
                      onClick={handleAutoArchive}
                      disabled={Boolean(organizer.busy) || loadingItems}
                      className="inline-flex h-7 items-center gap-1 rounded-lg bg-primary px-2.5 text-xs font-medium text-primary-foreground transition hover:bg-primary/90 disabled:opacity-50"
                      title="一键整理桌面文件"
                    >
                      <ArchiveIcon className="size-3" />
                      {archiving ? "整理中..." : "一键整理"}
                    </button>
                  )}
                  {!itemsError && (
                    <button
                      type="button"
                      onClick={handleUndo}
                      disabled={Boolean(organizer.busy) || loadingItems}
                      className="inline-flex h-7 items-center gap-1 rounded-lg border border-border px-2.5 text-xs font-medium text-foreground transition hover:bg-foreground/5 disabled:opacity-50"
                      title="撤销上一次整理"
                    >
                      <RotateCcwIcon className="size-3" />
                      {undoing ? "撤销中..." : "撤销"}
                    </button>
                  )}
                  <button
                    ref={closeButtonRef}
                    type="button"
                    onClick={() => setDesktopDrawerOpen(false)}
                    className="grid size-8 place-items-center rounded-full bg-foreground/8 text-muted-foreground transition hover:bg-foreground/14 hover:text-foreground"
                    aria-label="关闭桌面文件"
                  >
                    <XIcon className="size-4" />
                  </button>
                </div>
              </div>

              {organizer.receipt && (
                <OrganizerResult receipt={organizer.receipt} />
              )}

              {itemsError && (
                <div className="mt-4 rounded-2xl border border-breach/30 bg-breach/10 px-4 py-3 text-xs text-breach">
                  <div className="flex items-center gap-2">
                    <span className="font-medium">读取失败</span>
                    <button
                      type="button"
                      onClick={refreshDesktopItems}
                      className="ml-auto rounded-md border border-breach/30 px-2 py-0.5 text-xs font-medium text-breach transition hover:bg-breach/10"
                    >
                      重试
                    </button>
                  </div>
                  <p className="mt-1 opacity-80">{itemsError}</p>
                </div>
              )}

              {!itemsError && (
                <>
                  <div className="mt-4 flex items-center gap-2 rounded-2xl border border-border bg-muted/60 px-3 py-2">
                    <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
                    <input
                      value={desktopSearch}
                      onChange={(event) => setDesktopSearch(event.target.value)}
                      placeholder="搜索桌面文件、应用、图片"
                      className="min-w-0 flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
                    />
                    {desktopSearch && (
                      <button
                        type="button"
                        onClick={() => setDesktopSearch("")}
                        aria-label="清除搜索"
                        className="grid size-4 place-items-center rounded-full text-muted-foreground transition hover:text-foreground"
                      >
                        <XIcon className="size-3" />
                      </button>
                    )}
                  </div>

                  <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
                    {DESKTOP_CATEGORIES.map((category) => {
                      const count =
                        category.key === "all"
                          ? nativeDesktopItems.length
                          : nativeDesktopItems.filter(
                              (item) =>
                                getDesktopItemCategory(item) === category.key,
                            ).length;
                      return (
                        <button
                          key={category.key}
                          type="button"
                          onClick={() => setDesktopCategory(category.key)}
                          onDragOver={(e) => {
                            if (category.key === "all") return;
                            e.preventDefault();
                            e.dataTransfer.dropEffect = "move";
                            setDragOverCategory(category.key);
                          }}
                          onDragLeave={() => setDragOverCategory(null)}
                          onDrop={async (e) => {
                            e.preventDefault();
                            setDragOverCategory(null);
                            const srcPath =
                              e.dataTransfer.getData("text/plain");
                            if (!srcPath || !window.echo?.desktop?.moveItem)
                              return;
                            const folderName = ARCHIVE_FOLDER_MAP[category.key];
                            if (!folderName) return;
                            await archiveDesktopFile(srcPath, folderName);
                          }}
                          className={cn(
                            "shrink-0 rounded-full px-3 py-1.5 text-xs font-medium transition",
                            desktopCategory === category.key
                              ? "bg-primary text-primary-foreground"
                              : dragOverCategory === category.key
                                ? "bg-core/15 text-core ring-2 ring-core"
                                : "bg-foreground/5 text-muted-foreground hover:bg-foreground/10 hover:text-foreground",
                          )}
                        >
                          {category.label}
                          <span className="ml-1 opacity-65">{count}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-4 max-h-[calc(100%-132px)] overflow-auto pr-1">
                    {loadingItems ? (
                      <div className="grid h-56 place-items-center">
                        <div className="text-center">
                          <Loader2Icon className="mx-auto size-8 animate-spin text-muted-foreground" />
                          <p className="mt-3 text-sm font-medium text-muted-foreground">
                            正在读取桌面文件...
                          </p>
                        </div>
                      </div>
                    ) : filteredDesktopItems.length > 0 ? (
                      <div className="space-y-5">
                        {(desktopCategory === "all"
                          ? groupedDesktopItems
                          : [
                              {
                                key: desktopCategory,
                                title:
                                  DESKTOP_CATEGORIES.find(
                                    (item) => item.key === desktopCategory,
                                  )?.label || "文件",
                                items: filteredDesktopItems,
                              },
                            ]
                        ).map((group) => (
                          <div key={group.key}>
                            <div className="mb-2 text-xs font-semibold text-muted-foreground">
                              {group.title}
                            </div>
                            <div className="grid grid-cols-5 gap-3">
                              {group.items.map((item) => {
                                const category = getDesktopItemCategory(item);
                                const Icon =
                                  category === "folder"
                                    ? FolderIcon
                                    : category === "app"
                                      ? AppWindowIcon
                                      : category === "image"
                                        ? ImageIcon
                                        : FileTextIcon;
                                return (
                                  <button
                                    key={item.path}
                                    type="button"
                                    draggable={item.kind === "file"}
                                    onDragStart={(e) => {
                                      e.dataTransfer.setData(
                                        "text/plain",
                                        item.path,
                                      );
                                      e.dataTransfer.effectAllowed = "move";
                                    }}
                                    onClick={() => openDesktopFile(item)}
                                    onContextMenu={(e) => {
                                      e.preventDefault();
                                      setContextMenu({
                                        x: e.clientX,
                                        y: e.clientY,
                                        item,
                                      });
                                    }}
                                    title={item.path}
                                    className="group flex min-h-[92px] flex-col items-center justify-center gap-1.5 rounded-2xl p-2 text-center transition hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-core focus-visible:ring-offset-2 focus-visible:ring-offset-card"
                                  >
                                    {/* One graphite tile for every item: the
                                        glyph, not a colour, tells folders,
                                        apps, images and files apart. */}
                                    <span
                                      data-echo-theme="graphite"
                                      className="grid size-12 place-items-center rounded-[14px] bg-card text-foreground shadow-lg shadow-black/12 ring-1 ring-border transition-transform duration-150 group-hover:scale-105"
                                    >
                                      <Icon className="size-6" />
                                    </span>
                                    <span className="line-clamp-2 max-w-24 text-xs font-medium leading-tight text-foreground">
                                      {item.name}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="grid h-56 place-items-center rounded-3xl border border-dashed border-border bg-muted/40 text-center">
                        <div>
                          <SearchIcon className="mx-auto size-8 text-muted-foreground" />
                          <p className="mt-3 text-sm font-medium text-foreground">
                            {desktopSearch.trim()
                              ? "未找到匹配的文件"
                              : nativeDesktopItems.length === 0
                                ? "桌面暂无文件"
                                : "该分类下暂无文件"}
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {desktopSearch.trim()
                              ? "尝试更换搜索关键词"
                              : "将文件放到桌面即可在此管理"}
                          </p>
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}
            </section>
          </div>
        )}
        {desktopMenu && (
          <div
            data-desktop-interactive
            data-liquid-surface="thick"
            className="mac-desktop-context-menu"
            style={{
              left: Math.min(desktopMenu.x, window.innerWidth - 230),
              top: Math.min(desktopMenu.y, window.innerHeight - 260),
            }}
            onClick={(event) => {
              event.stopPropagation();
              setDesktopMenu(null);
            }}
          >
            <button
              type="button"
              onClick={() => toast.info("请在文件管理器中创建新文件夹")}
            >
              新建文件夹<span>Ctrl+Shift+N</span>
            </button>
            <div />
            <button type="button" onClick={() => setOverlay("about", true)}>
              显示简介<span>Ctrl+I</span>
            </button>
            <button type="button" onClick={cycleWallpaper}>
              更改墙纸…
            </button>
            <button type="button" onClick={openLiquidGlass}>
              流光玻璃…
              <span>{liquidGlassStyle === "crystal" ? "晶透" : "柔光"}</span>
            </button>
            <button type="button" onClick={() => setMemorySentinelOpen(true)}>
              记忆与安全守卫…
            </button>
            {window.echo?.desktop && (
              <>
                <div />
                <button
                  type="button"
                  onClick={() => setDesktopDrawerOpen(true)}
                >
                  整理<span>Ctrl+0</span>
                </button>
              </>
            )}
            <button type="button" onClick={() => setOverlay("launchpad", true)}>
              显示应用库
            </button>
            <button
              type="button"
              onClick={() => setOverlay("controlCenter", true)}
            >
              查看显示选项
            </button>
          </div>
        )}
        {nativeWindowMenu && (
          <div
            data-desktop-interactive
            data-liquid-surface="thick"
            className="mac-desktop-context-menu"
            style={{
              left: Math.min(nativeWindowMenu.x, window.innerWidth - 230),
              top: Math.min(nativeWindowMenu.y, window.innerHeight - 210),
            }}
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => {
                focusNativeWindow(nativeWindowMenu.window.id);
                setNativeWindowMenu(null);
              }}
            >
              显示 {nativeWindowMenu.appName}
            </button>
            <button
              type="button"
              onClick={() => {
                minimizeNativeWindow(nativeWindowMenu.window.id);
                setNativeWindowMenu(null);
              }}
            >
              最小化
            </button>
            <div />
            <button
              type="button"
              onClick={() => {
                closeNativeWindow(nativeWindowMenu.window.id);
                setNativeWindowMenu(null);
              }}
            >
              退出
            </button>
          </div>
        )}
        {trashMenu && (
          <div
            data-desktop-interactive
            data-liquid-surface="thick"
            className="mac-desktop-context-menu"
            style={{
              left: Math.min(trashMenu.x, window.innerWidth - 210),
              top: Math.max(10, trashMenu.y - 100),
            }}
            onClick={(event) => event.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => {
                handleOpenTrash();
                setTrashMenu(null);
              }}
            >
              打开废纸篓
            </button>
            <div />
            <button
              type="button"
              disabled={trashEntries.length === 0}
              onClick={() => {
                handleEmptyTrash();
                setTrashMenu(null);
              }}
            >
              清空废纸篓
            </button>
          </div>
        )}
        {contextMenu && (
          <div
            data-desktop-interactive
            className="fixed z-50 w-40 rounded-lg border border-border bg-popover py-1 text-popover-foreground shadow-[var(--echo-shadow-raised)]"
            style={{ left: contextMenu.x, top: contextMenu.y }}
          >
            <button
              type="button"
              onClick={() => handleContextMenuAction("open", contextMenu.item)}
              className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-popover-foreground transition hover:bg-foreground/5"
            >
              <ExternalLinkIcon className="size-3.5" />
              打开
            </button>
            {contextMenu.item.kind === "file" && (
              <button
                type="button"
                onClick={() =>
                  handleContextMenuAction("archive", contextMenu.item)
                }
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-popover-foreground transition hover:bg-foreground/5"
              >
                <FolderInputIcon className="size-3.5" />
                归档到分类
              </button>
            )}
          </div>
        )}
    </>
  );
}
