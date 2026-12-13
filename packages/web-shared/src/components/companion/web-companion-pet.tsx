import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { useIsMobile } from "@/hooks/use-mobile";
import { DEFAULT_MODEL_ROUTE_EVENT } from "@/core/realtime/default-model-route";
import { useVoiceDictation } from "@/core/ambient/use-voice-dictation";
import {
  COMPANION_PREFS_EVENT,
  emitCompanionPrefsChange,
} from "./companion-preferences";
import {
  COMPANION_FILE_DROP_EVENT,
  enqueueCompanionFiles,
  peekCompanionFiles,
  subscribeCompanionFiles,
  type CompanionFileDropDetail,
} from "./companion-file-queue";
import {
  findPortalDropTarget,
  isEmbeddedCompanionFrame,
  setPortalHoverTarget,
} from "./companion-portal";
import {
  HIDDEN_ROUTES,
  HIDDEN_STORAGE_KEY,
  PORTAL_KEYFRAMES_CSS,
  POS_STORAGE_KEY,
  TV_POS_STORAGE_KEY,
  VALID_ENGINES,
  clampPosition,
  defaultPosition,
  formatEngineTag,
  hasPetDraggedPayload,
  isElectronShell,
  isRecord,
  loadSavedPosition,
  positionKeyForPath,
  readScope,
} from "./companion-pet-model";
import { CompanionPetMenu } from "./companion-pet-menu";
import {
  CompanionHandoffCard,
  CompanionOrganBar,
  CompanionPortalOrb,
  CompanionStatusBubble,
  CompanionWakeButton,
} from "./companion-pet-overlays";
import { useCompanionPolling } from "./use-companion-polling";
import { useCompanionPortal } from "./use-companion-portal";
import { useCompanionSprite } from "./use-companion-sprite";

export function WebCompanionPet({
  brand = "Echo OS",
  forceVisible = false,
}: {
  brand?: string;
  forceVisible?: boolean;
}) {
  const location = useLocation();
  const navigate = useNavigate();

  const embeddedFrame = useMemo(
    () =>
      isEmbeddedCompanionFrame(
        location.search,
        typeof window !== "undefined" ? window.location.hash : "",
      ),
    [location.search, location.pathname],
  );

  const shouldSuppress =
    isElectronShell() ||
    (import.meta.env.MODE === "test" && !forceVisible) ||
    (!forceVisible && location.pathname.startsWith("/workspace")) ||
    location.pathname === "/" ||
    HIDDEN_ROUTES.some((prefix) => location.pathname.startsWith(prefix));

  const mobile = useIsMobile();
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const [userCollapsed, setCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(HIDDEN_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  });
  const collapsed = userCollapsed || (mobile && !mobileExpanded);
  const [pos, setPos] = useState<{ x: number; y: number }>(() =>
    loadSavedPosition(location.pathname),
  );
  const [dragging, setDragging] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [fullscreenQuiet, setFullscreenQuiet] = useState(false);
  const [fileDropHover, setFileDropHover] = useState(false);
  const [queuedFiles, setQueuedFiles] = useState<File[]>(() => peekCompanionFiles());

  const submitVoicePrompt = useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      if (location.pathname.startsWith("/workspace/realtime")) {
        window.dispatchEvent(
          new CustomEvent("echo:inject-composer-images", {
            detail: { text: clean },
          }),
        );
      } else {
        navigate(`/workspace/realtime/new?prompt=${encodeURIComponent(clean.slice(0, 1200))}`);
      }
    },
    [location.pathname, navigate],
  );

  const handleQuickCapture = useCallback(() => {
    const detail = { action: "region-capture", claimed: false };
    window.dispatchEvent(
      new CustomEvent("echo:companion-quick-action", { detail }),
    );
    if (!detail.claimed && !location.pathname.startsWith("/workspace/realtime")) {
      navigate("/workspace/realtime/new");
    }
  }, [location.pathname, navigate]);

  const voice = useVoiceDictation({
    onTranscript: submitVoicePrompt,
    onVoiceCommand: (cmd) => {
      if (cmd === "region_capture") {
        handleQuickCapture();
        return true;
      }
      if (cmd === "open_superhub") {
        window.dispatchEvent(new Event("echo:open-edge-superhub"));
        return true;
      }
      return false;
    },
  });

  const rootRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);
  const oneShotRef = useRef<{ clip: string; since: number } | null>(null);
  const fileDragDepthRef = useRef(0);

  // Use a ref for live projection mood/label in portal transfer without circular hook dependencies
  const projectionSummaryRef = useRef<{ mood: "idle" | "thinking" | "working" | "waiting" | "success" | "error" | "offline"; label: string }>({
    mood: "idle",
    label: "我在，点我聊聊",
  });

  const {
    ownsPresence,
    portalPhase,
    portalRemote,
    setPortalRemote,
    hoverTargetLabel,
    setHoverTargetLabel,
    availableTargets,
    returnPosRef,
    enterPortalTarget,
    recallFromPortal,
    exitEmbeddedPortal,
  } = useCompanionPortal({
    embeddedFrame,
    shouldSuppress,
    collapsed,
    menuOpen,
    pathname: location.pathname,
    pos,
    setPos,
    setMenuOpen,
    projectionMood: projectionSummaryRef.current.mood,
    projectionLabel: projectionSummaryRef.current.label,
    oneShotRef,
  });

  const effectiveActive = !shouldSuppress && !collapsed && ownsPresence && !portalRemote;
  const { projection, setProjection } = useCompanionPolling(effectiveActive);
  projectionSummaryRef.current = { mood: projection.mood, label: projection.label };

  const canvasReady = useCompanionSprite({
    effectiveActive,
    fullscreenQuiet,
    mood: projection.mood,
    canvasRef,
    oneShotRef,
  });

  useEffect(() => {
    setQueuedFiles(peekCompanionFiles());
    return subscribeCompanionFiles(setQueuedFiles);
  }, []);

  // Sync visibility and position resets triggered from Settings or other tabs
  useEffect(() => {
    if (embeddedFrame) return;
    const onPrefsChange = (event: Event) => {
      const detail = event instanceof CustomEvent ? event.detail : null;
      if (!isRecord(detail)) return;
      if (detail.action === "visibility" && typeof detail.visible === "boolean") {
        setMenuOpen(false);
        setPortalHoverTarget(null);
        setHoverTargetLabel("");
        if (!detail.visible) setPortalRemote(null);
        setCollapsed(!detail.visible);
      } else if (detail.action === "reset-position") {
        setMenuOpen(false);
        returnPosRef.current = null;
        setPortalRemote(null);
        setPos(defaultPosition(location.pathname));
      }
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === HIDDEN_STORAGE_KEY) {
        const nextCollapsed = event.newValue === "1";
        if (nextCollapsed) setPortalRemote(null);
        setMobileExpanded(!nextCollapsed);
      setCollapsed(nextCollapsed);
      } else if (
        (event.key === POS_STORAGE_KEY || event.key === TV_POS_STORAGE_KEY) &&
        event.newValue === null
      ) {
        setPos(defaultPosition(location.pathname));
      }
    };
    window.addEventListener(COMPANION_PREFS_EVENT, onPrefsChange);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(COMPANION_PREFS_EVENT, onPrefsChange);
      window.removeEventListener("storage", onStorage);
    };
  }, [embeddedFrame, location.pathname, returnPosRef, setHoverTargetLabel, setPortalRemote]);

  // Re-clamp when TV launcher dock appears/moves/resizes or viewport resizes
  useEffect(() => {
    if (shouldSuppress) return;
    const syncBounds = () => {
      setPos((prev) => {
        const next = clampPosition(prev.x, prev.y, location.pathname);
        return next.x === prev.x && next.y === prev.y ? prev : next;
      });
    };
    let syncRaf: number | null = null;
    const scheduleSync = () => {
      if (typeof window === "undefined" || typeof window.requestAnimationFrame !== "function") {
        syncBounds();
        return;
      }
      if (syncRaf !== null) return;
      syncRaf = window.requestAnimationFrame(() => {
        syncRaf = null;
        syncBounds();
      });
    };
    syncBounds();
    window.addEventListener("resize", scheduleSync);

    const isTvOuter = location.pathname.startsWith("/tv") && !embeddedFrame && typeof document !== "undefined";
    let resizeObs: ResizeObserver | null = null;
    let attrObs: MutationObserver | null = null;
    let mutObs: MutationObserver | null = null;
    const attachLauncherObserver = () => {
      const launcher = document.querySelector<HTMLElement>(".tv-launcher");
      if (!launcher) return false;
      syncBounds();
      if (typeof ResizeObserver !== "undefined") {
        resizeObs = new ResizeObserver(scheduleSync);
        resizeObs.observe(launcher);
      }
      const tvHome = launcher.closest<HTMLElement>(".tv-home");
      if (tvHome && typeof MutationObserver !== "undefined") {
        attrObs = new MutationObserver(scheduleSync);
        attrObs.observe(tvHome, {
          attributes: true,
          attributeFilter: ["data-ambient", "data-preview-expanded"],
        });
      }
      return true;
    };

    if (isTvOuter) {
      window.addEventListener("scroll", scheduleSync, { capture: true, passive: true });
      window.addEventListener("transitionend", scheduleSync, { capture: true, passive: true });
      if (!attachLauncherObserver() && typeof MutationObserver !== "undefined" && document.body) {
        mutObs = new MutationObserver(() => {
          if (attachLauncherObserver()) {
            mutObs?.disconnect();
            mutObs = null;
          }
        });
        mutObs.observe(document.body, { childList: true, subtree: true });
      }
    }

    return () => {
      if (syncRaf !== null && typeof window !== "undefined" && typeof window.cancelAnimationFrame === "function") {
        window.cancelAnimationFrame(syncRaf);
        syncRaf = null;
      }
      window.removeEventListener("resize", scheduleSync);
      if (isTvOuter) {
        window.removeEventListener("scroll", scheduleSync, { capture: true });
        window.removeEventListener("transitionend", scheduleSync, { capture: true });
      }
      resizeObs?.disconnect();
      attrObs?.disconnect();
      mutObs?.disconnect();
    };
  }, [shouldSuppress, location.pathname, embeddedFrame]);

  // Track fullscreen / TV overlay / TV video player suppression
  useEffect(() => {
    if (shouldSuppress || !ownsPresence) return;
    const check = () => {
      const isTvOuter = location.pathname.startsWith("/tv") && !embeddedFrame;
      const tvOverlayOpen =
        isTvOuter && document.documentElement.dataset.tvOverlayOpen === "1";
      setFullscreenQuiet(
        Boolean(
          document.fullscreenElement ||
            document.querySelector(".tv-player") ||
            tvOverlayOpen,
        ),
      );
    };
    check();
    document.addEventListener("fullscreenchange", check);
    window.addEventListener("echo:tv-overlay-change", check);
    return () => {
      document.removeEventListener("fullscreenchange", check);
      window.removeEventListener("echo:tv-overlay-change", check);
    };
  }, [shouldSuppress, ownsPresence, location.pathname, embeddedFrame]);

  // Dismiss context menu on outside click / Escape
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && e.target instanceof Node && !rootRef.current.contains(e.target)) {
        setMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const openTarget = useCallback(
    (target: { threadId?: string; agentId?: string; engine?: string; route?: string }) => {
      setMenuOpen(false);
      oneShotRef.current = { clip: "greet", since: performance.now() };
      const scope = readScope();
      if (target.engine && VALID_ENGINES.has(target.engine)) {
        const nextEngine = target.engine;
        try {
          localStorage.setItem(`echo:execution-engine-last:${scope}`, nextEngine);
          const tidMatch = /^\/workspace\/realtime\/([^?]+)/.exec(location.pathname);
          const tid = tidMatch?.[1] || target.threadId || "new";
          localStorage.setItem(`echo:execution-engine:${scope}:${tid}`, nextEngine);
          window.dispatchEvent(new CustomEvent(DEFAULT_MODEL_ROUTE_EVENT, { detail: { principal: scope } }));
        } catch {
          /* ignore */
        }
        setProjection((prev) => ({
          ...prev,
          defaultEngine: nextEngine,
          executionEngine: nextEngine,
          meta: [prev.agentName, formatEngineTag(nextEngine)].filter(Boolean).join(" · "),
        }));
        if (!target.agentId && !target.route && !target.threadId) return;
      }
      if (target.route) {
        navigate(target.route.startsWith("/") ? target.route : "/workspace/devices");
        return;
      }
      if (location.pathname.startsWith("/tv") && !target.agentId) {
        window.dispatchEvent(new CustomEvent("echo:companion-chat", { detail: { threadId: target.threadId || "" } }));
        return;
      }
      const base = `/workspace/realtime/${target.threadId || "new"}`;
      navigate(target.agentId ? `${base}?agent=${encodeURIComponent(target.agentId)}` : base);
    },
    [location.pathname, navigate, setProjection],
  );

  const handlePrimaryClick = useCallback(() => {
    if (projection.continuityApprovalCount > 0 && !projection.threadId) {
      openTarget({ route: projection.continuityRoute || "/workspace/devices" });
      return;
    }
    openTarget({ threadId: projection.threadId });
  }, [openTarget, projection.continuityApprovalCount, projection.continuityRoute, projection.threadId]);

  const handleToggleCollapse = useCallback(
    (nextCollapsed: boolean) => {
      setMenuOpen(false);
      setPortalHoverTarget(null);
      setHoverTargetLabel("");
      if (nextCollapsed) {
        setPortalRemote(null);
      }
      setCollapsed(nextCollapsed);
      try {
        if (nextCollapsed) localStorage.setItem(HIDDEN_STORAGE_KEY, "1");
        else localStorage.removeItem(HIDDEN_STORAGE_KEY);
      } catch {
        /* ignore */
      }
      emitCompanionPrefsChange({ action: "visibility", visible: !nextCollapsed });
    },
    [setHoverTargetLabel, setPortalRemote],
  );

  if (shouldSuppress || fullscreenQuiet || !ownsPresence) return null;

  if (collapsed) {
    return <CompanionWakeButton brand={brand} onWake={() => handleToggleCollapse(false)} />;
  }

  if (portalRemote) {
    return (
      <CompanionPortalOrb
        portalRemote={portalRemote}
        orbPos={clampPosition(pos.x, pos.y, location.pathname)}
        onRecall={() => recallFromPortal(false)}
      />
    );
  }

  const portalActive = portalPhase !== "idle" || Boolean(hoverTargetLabel);
  const isTvRoute = location.pathname.startsWith("/tv");
  const isDesktopRoute = location.pathname.startsWith("/desktop");
  const compactWebMascot = !isTvRoute && !isDesktopRoute;
  const mascotZClass = dragging || portalActive || menuOpen ? "z-[95]" : isTvRoute ? "z-[90]" : "z-[35]";
  const mascotAnimClass =
    portalPhase === "portal-out"
      ? "echo-companion-portal-out"
      : portalPhase === "portal-in"
        ? "echo-companion-portal-in"
        : "";

  const handlePetDragEnter = (e: ReactDragEvent<HTMLDivElement>) => {
    if (!hasPetDraggedPayload(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    fileDragDepthRef.current += 1;
    setFileDropHover(true);
  };

  const handlePetDragOver = (e: ReactDragEvent<HTMLDivElement>) => {
    if (!hasPetDraggedPayload(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    if (!fileDropHover) setFileDropHover(true);
  };

  const handlePetDragLeave = (e: ReactDragEvent<HTMLDivElement>) => {
    if (!fileDropHover && !hasPetDraggedPayload(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    fileDragDepthRef.current = Math.max(0, fileDragDepthRef.current - 1);
    const next = e.relatedTarget;
    if (fileDragDepthRef.current === 0 || (next instanceof Node && !e.currentTarget.contains(next))) {
      fileDragDepthRef.current = 0;
      setFileDropHover(false);
    }
  };

  const handlePetDrop = (e: ReactDragEvent<HTMLDivElement>) => {
    const dt = e.dataTransfer;
    const dropped = Array.from(dt?.files ?? []);
    const getData = dt && typeof dt.getData === "function" ? (type: string) => dt.getData(type) : () => "";
    const droppedText = (getData("text/uri-list") || getData("text/plain") || "").trim();
    fileDragDepthRef.current = 0;
    setFileDropHover(false);
    if (dropped.length === 0 && !droppedText) return;
    e.preventDefault();
    e.stopPropagation();
    if (dropped.length > 0) {
      const detail: CompanionFileDropDetail = { files: dropped, claimed: false };
      window.dispatchEvent(new CustomEvent<CompanionFileDropDetail>(COMPANION_FILE_DROP_EVENT, { detail }));
      if (!detail.claimed) enqueueCompanionFiles(dropped);
      return;
    }
    const textDetail = { text: droppedText.slice(0, 4000), claimed: false };
    window.dispatchEvent(new CustomEvent("echo:companion-text-drop", { detail: textDetail }));
    if (!textDetail.claimed) {
      navigate(`/workspace/realtime/new?prompt=${encodeURIComponent(textDetail.text.slice(0, 1200))}`);
    }
  };

  return (
    <>
      <style>{PORTAL_KEYFRAMES_CSS}</style>
      <div
        ref={rootRef}
        data-testid="web-companion-pet"
        data-mood={projection.mood}
        data-attention={String(projection.attention)}
        data-portal-state={portalPhase}
        data-embedded={embeddedFrame ? "true" : "false"}
        data-file-drop={fileDropHover ? "true" : undefined}
        style={{ left: `${pos.x}px`, top: `${pos.y}px` }}
        className={`group fixed ${mascotZClass} flex ${compactWebMascot ? "w-[104px]" : "w-[136px]"} select-none flex-col items-center`}
        onDragEnter={handlePetDragEnter}
        onDragOver={handlePetDragOver}
        onDragLeave={handlePetDragLeave}
        onDrop={handlePetDrop}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenuOpen((v) => !v);
        }}
      >
        {queuedFiles.length > 0 ? (
          <CompanionHandoffCard fileCount={queuedFiles.length} onOpenDesktop={() => navigate("/desktop")} />
        ) : null}

        <CompanionStatusBubble
          hoverTargetLabel={hoverTargetLabel}
          fileDropHover={fileDropHover}
          projection={projection}
          menuOpen={menuOpen}
          voiceListening={voice.listening}
          onOpenAttention={handlePrimaryClick}
          onToggleMenu={() => setMenuOpen((v) => !v)}
        />

        {/* Droplet Mascot Button + Liquid-Glass Portal Ring */}
        <button
          type="button"
          data-testid="web-companion-trigger"
          aria-label={`和 ${brand} 聊聊，${projection.label}${projection.meta ? `，${projection.meta}` : ""}；可拖动移动`}
          title={`${projection.meta ? `${projection.meta} · ` : ""}点击对话 · 拖入预览窗可穿门 · 右键菜单`}
          className={`relative ${compactWebMascot ? "h-[76px] w-[76px]" : "h-[104px] w-[104px]"} appearance-none border-0 bg-transparent p-0 outline-none focus-visible:drop-shadow-[0_0_4px_#448a9f] ${
            dragging ? "cursor-grabbing" : "cursor-grab"
          }`}
          onPointerDown={(e) => {
            if (e.button !== 0 || portalPhase === "portal-out") return;
            dragRef.current = {
              startX: e.clientX,
              startY: e.clientY,
              origX: pos.x,
              origY: pos.y,
              moved: false,
            };
            e.currentTarget.setPointerCapture?.(e.pointerId);
          }}
          onPointerMove={(e) => {
            const d = dragRef.current;
            if (!d) return;
            const dx = e.clientX - d.startX;
            const dy = e.clientY - d.startY;
            if (!d.moved && Math.hypot(dx, dy) >= 5) {
              d.moved = true;
              setDragging(true);
            }
            if (d.moved) {
              setPos(clampPosition(d.origX + dx, d.origY + dy, location.pathname));
              if (!embeddedFrame) {
                const match = findPortalDropTarget(e.clientX, e.clientY);
                setPortalHoverTarget(match?.element ?? null);
                setHoverTargetLabel(match ? match.label : "");
              }
            }
          }}
          onPointerUp={(e) => {
            const d = dragRef.current;
            dragRef.current = null;
            setDragging(false);
            if (!d) return;
            if (d.moved) {
              const match = !embeddedFrame ? findPortalDropTarget(e.clientX, e.clientY) : null;
              setPortalHoverTarget(null);
              setHoverTargetLabel("");
              if (match) {
                returnPosRef.current = { x: d.origX, y: d.origY };
                enterPortalTarget(match.targetId, { nx: match.nx, ny: match.ny });
                return;
              }
              const next = clampPosition(
                d.origX + (e.clientX - d.startX),
                d.origY + (e.clientY - d.startY),
                location.pathname,
              );
              setPos(next);
              try {
                localStorage.setItem(positionKeyForPath(location.pathname), JSON.stringify(next));
              } catch {
                /* ignore */
              }
              return;
            }
            handlePrimaryClick();
          }}
          onPointerCancel={() => {
            dragRef.current = null;
            setDragging(false);
            setPortalHoverTarget(null);
            setHoverTargetLabel("");
          }}
          onClick={(e) => {
            if (e.detail === 0) handlePrimaryClick();
          }}
        >
          {portalActive ? (
            <div
              data-testid="web-companion-portal-vortex"
              aria-hidden="true"
              className="pointer-events-none absolute -bottom-2 left-1/2 flex h-9 w-[108px] -translate-x-1/2 items-center justify-center [transform:translateX(-50%)_perspective(220px)_rotateX(62deg)]"
            >
              <span className="echo-companion-portal-ripple absolute inset-0 rounded-full border-2 border-cyan-300/75" />
              <span className="echo-companion-portal-ring absolute inset-1 rounded-full opacity-95 blur-[0.5px]" />
              <span className="relative h-[68%] w-[78%] rounded-full bg-[#092738]/85 shadow-[inset_0_0_14px_rgba(103,232,249,0.85)]" />
            </div>
          ) : null}

          <div
            className={`relative h-full w-full transition-transform duration-150 ${mascotAnimClass} ${
              fileDropHover
                ? "scale-110 drop-shadow-[0_0_20px_rgba(34,211,238,0.72)]"
                : ""
            }`}
          >
            <img
              src="./companion-assets/droplet.png"
              alt={`${brand} 小怪兽`}
              draggable={false}
              hidden={canvasReady}
              className="h-full w-full object-contain drop-shadow-[0_6px_14px_rgba(24,62,74,0.2)]"
            />
            <canvas
              ref={canvasRef}
              width={320}
              height={320}
              aria-hidden="true"
              hidden={!canvasReady}
              className="h-full w-full object-contain drop-shadow-[0_6px_14px_rgba(24,62,74,0.2)]"
            />
          </div>
        </button>

        {projection.title ? (
          <div
            data-testid="web-companion-detail"
            className={`max-w-[168px] truncate rounded-md bg-white/88 px-1.5 py-0.5 text-micro text-[#315363] shadow-sm transition-opacity duration-150 ${
              projection.attention ? "opacity-100" : "opacity-0 group-hover:opacity-100"
            }`}
          >
            {projection.title}
          </div>
        ) : null}

        {projection.meta ? (
          <span
            data-testid="web-companion-meta"
            className={`mt-0.5 max-w-[168px] truncate rounded-md bg-[#f7fdfd]/90 px-1.5 py-0.5 text-micro font-medium text-[#456775] shadow-sm transition-opacity duration-150 ${
              projection.attention ? "opacity-100" : "opacity-0 group-hover:opacity-100"
            }`}
          >
            {projection.meta}
          </span>
        ) : null}

        {queuedFiles.length === 0 &&
        (projection.attention || projection.mood === "success") &&
        projection.title ? (
          <button
            type="button"
            data-testid="web-companion-action-card"
            onClick={(e) => {
              e.stopPropagation();
              handlePrimaryClick();
            }}
            className={`mt-1 inline-flex max-w-[172px] items-center gap-1 rounded-full border px-2.5 py-0.5 text-micro font-semibold shadow-sm backdrop-blur-md transition hover:scale-105 ${
              projection.attention
                ? "border-amber-300/85 bg-amber-50/95 text-amber-900"
                : "border-emerald-300/80 bg-emerald-50/95 text-emerald-900"
            }`}
          >
            <span>{projection.attention ? "立即处理" : "查看结果"}</span>
            <span aria-hidden="true">→</span>
          </button>
        ) : null}

        <CompanionOrganBar
          attention={projection.attention}
          menuOpen={menuOpen}
          pathname={location.pathname}
          voiceListening={voice.listening}
          onToggleVoice={voice.toggle}
          onQuickCapture={handleQuickCapture}
          onNavigateDesktop={() => navigate("/desktop")}
        />

        {menuOpen ? (
          <CompanionPetMenu
            brand={brand}
            embeddedFrame={embeddedFrame}
            availableTargets={availableTargets}
            projection={projection}
            onOpenTarget={openTarget}
            onEnterPortalTarget={(id) => enterPortalTarget(id)}
            onExitEmbeddedPortal={() => exitEmbeddedPortal()}
            onCollapse={() => handleToggleCollapse(true)}
          />
        ) : null}
      </div>
    </>
  );
}
