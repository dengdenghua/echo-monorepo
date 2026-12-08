import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";

import {
  COMPANION_PORTAL_CHANNEL,
  COMPANION_PORTAL_HOST_CLOSED_EVENT,
  isCompanionPortalMessage,
  isTrustedPortalOrigin,
  listPortalTargets,
  postPortalMessage,
  setPortalHoverTarget,
  type CompanionPortalEntryPoint,
  type CompanionPortalPhase,
  type CompanionPortalRemote,
} from "./companion-portal";
import {
  PET_HEIGHT,
  PET_WIDTH,
  clampPosition,
  isRecord,
  loadSavedPosition,
  prefersReducedMotion,
  type CompanionMood,
  type CompanionPortalTargetOption,
} from "./companion-pet-model";

interface UseCompanionPortalParams {
  embeddedFrame: boolean;
  shouldSuppress: boolean;
  collapsed: boolean;
  menuOpen: boolean;
  pathname: string;
  pos: { x: number; y: number };
  setPos: Dispatch<SetStateAction<{ x: number; y: number }>>;
  setMenuOpen: Dispatch<SetStateAction<boolean>>;
  projectionMood: CompanionMood;
  projectionLabel: string;
  oneShotRef: MutableRefObject<{ clip: string; since: number } | null>;
}

/**
 * Coordinates cross-frame portal transfers, realm-crossing animations,
 * and automatic recall when a portal target frame closes or disappears.
 */
export function useCompanionPortal({
  embeddedFrame,
  shouldSuppress,
  collapsed,
  menuOpen,
  pathname,
  pos,
  setPos,
  setMenuOpen,
  projectionMood,
  projectionLabel,
  oneShotRef,
}: UseCompanionPortalParams) {
  const [ownsPresence, setOwnsPresence] = useState<boolean>(() => !embeddedFrame);
  const [portalPhase, setPortalPhase] = useState<CompanionPortalPhase>("idle");
  const [portalRemote, setPortalRemote] = useState<CompanionPortalRemote | null>(null);
  const [hoverTargetLabel, setHoverTargetLabel] = useState<string>("");
  const [availableTargets, setAvailableTargets] = useState<CompanionPortalTargetOption[]>([]);

  const portalTimersRef = useRef<number[]>([]);
  const portalRemoteRef = useRef<CompanionPortalRemote | null>(portalRemote);
  portalRemoteRef.current = portalRemote;
  const ownsPresenceRef = useRef<boolean>(ownsPresence);
  ownsPresenceRef.current = ownsPresence;
  const returnPosRef = useRef<{ x: number; y: number } | null>(null);
  const transferSeqRef = useRef(0);
  const pendingEmbeddedTargetIdRef = useRef<string>("tv-work-preview");
  const prevRealmRef = useRef<"tv" | "work">(pathname.startsWith("/tv") ? "tv" : "work");

  const clearPortalTimers = useCallback(() => {
    for (const id of portalTimersRef.current) {
      window.clearTimeout(id);
    }
    portalTimersRef.current = [];
  }, []);

  const schedulePortalTimer = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    portalTimersRef.current.push(id);
    return id;
  }, []);

  useEffect(() => {
    return () => {
      clearPortalTimers();
      setPortalHoverTarget(null);
    };
  }, [clearPortalTimers]);

  // Ensure embedded iframes start dormant while top-level mounts own presence by default
  useEffect(() => {
    if (embeddedFrame) {
      setOwnsPresence(false);
      setPortalRemote(null);
    } else {
      setOwnsPresence(true);
    }
  }, [embeddedFrame]);

  const triggerArrivalPhase = useCallback(
    (nextPathname: string, nextPos?: { x: number; y: number }) => {
      if (nextPos) setPos(clampPosition(nextPos.x, nextPos.y, nextPathname));
      setPortalPhase("portal-in");
      oneShotRef.current = { clip: "portal_out", since: performance.now() };
      const inMs = prefersReducedMotion() ? 40 : 480;
      schedulePortalTimer(() => {
        setPortalPhase("idle");
      }, inMs);
    },
    [oneShotRef, schedulePortalTimer, setPos],
  );

  // Realm crossing animation when navigating between TV mode (/tv) and Work mode (/desktop, /workspace)
  useEffect(() => {
    const nextRealm: "tv" | "work" = pathname.startsWith("/tv") ? "tv" : "work";
    if (nextRealm === prevRealmRef.current) return;
    prevRealmRef.current = nextRealm;

    if (embeddedFrame || shouldSuppress || collapsed) {
      setPos(loadSavedPosition(pathname));
      return;
    }

    clearPortalTimers();
    const wasInsideWorkPreview = portalRemoteRef.current !== null;
    if (wasInsideWorkPreview) {
      setPortalRemote(null);
      if (nextRealm === "work") {
        // User already dropped pet into Work Mode preview, then opened Work Mode: emerge smoothly!
        triggerArrivalPhase(pathname, loadSavedPosition(pathname));
        return;
      }
    }

    setPortalPhase("portal-out");
    oneShotRef.current = { clip: "portal_in", since: performance.now() };
    const outMs = prefersReducedMotion() ? 40 : 220;
    schedulePortalTimer(() => {
      triggerArrivalPhase(pathname, loadSavedPosition(pathname));
    }, outMs);
  }, [
    pathname,
    embeddedFrame,
    shouldSuppress,
    collapsed,
    clearPortalTimers,
    schedulePortalTimer,
    triggerArrivalPhase,
    setPos,
    oneShotRef,
  ]);

  const enterPortalTarget = useCallback(
    (targetId: string, entryPoint?: CompanionPortalEntryPoint) => {
      if (embeddedFrame || portalPhase === "portal-out") return;
      const target = listPortalTargets().find((t) => t.targetId === targetId);
      if (!target) return;

      clearPortalTimers();
      setMenuOpen(false);
      setPortalHoverTarget(null);
      setHoverTargetLabel("");

      const restoreSpot = returnPosRef.current ?? pos;
      returnPosRef.current = restoreSpot;

      setPortalPhase("portal-out");
      oneShotRef.current = { clip: "portal_in", since: performance.now() };
      const outMs = prefersReducedMotion() ? 40 : 240;
      const transferId = `portal-${Date.now()}-${++transferSeqRef.current}`;

      schedulePortalTimer(() => {
        setPortalPhase("idle");
        setPortalRemote({ targetId: target.targetId, label: target.label });
        if (returnPosRef.current) {
          setPos(clampPosition(returnPosRef.current.x, returnPosRef.current.y, pathname));
          returnPosRef.current = null;
        }
        postPortalMessage(target.frame.contentWindow, {
          channel: COMPANION_PORTAL_CHANNEL,
          type: "portal:enter",
          targetId: target.targetId,
          transferId,
          entryPoint: entryPoint ?? { nx: 0.82, ny: 0.72 },
          mood: projectionMood,
          label: projectionLabel,
        });
      }, outMs);
    },
    [
      embeddedFrame,
      portalPhase,
      clearPortalTimers,
      setMenuOpen,
      pos,
      oneShotRef,
      schedulePortalTimer,
      setPos,
      pathname,
      projectionMood,
      projectionLabel,
    ],
  );

  const recallFromPortal = useCallback(
    (immediate = false) => {
      const currentRemote = portalRemoteRef.current;
      if (!currentRemote || embeddedFrame) return;

      const completeRecall = () => {
        clearPortalTimers();
        setPortalRemote(null);
        triggerArrivalPhase(pathname);
      };

      if (immediate) {
        completeRecall();
        return;
      }

      const target = listPortalTargets().find((t) => t.targetId === currentRemote.targetId);
      if (!target) {
        completeRecall();
        return;
      }

      const transferId = `recall-${Date.now()}-${++transferSeqRef.current}`;
      postPortalMessage(target.frame.contentWindow, {
        channel: COMPANION_PORTAL_CHANNEL,
        type: "portal:recall",
        targetId: currentRemote.targetId,
        transferId,
      });
      schedulePortalTimer(completeRecall, prefersReducedMotion() ? 60 : 340);
    },
    [embeddedFrame, clearPortalTimers, triggerArrivalPhase, pathname, schedulePortalTimer],
  );

  const exitEmbeddedPortal = useCallback(
    (targetId?: string, transferId?: string) => {
      if (!embeddedFrame || !ownsPresenceRef.current) return;
      clearPortalTimers();
      setMenuOpen(false);
      setPortalPhase("portal-out");
      oneShotRef.current = { clip: "portal_in", since: performance.now() };
      const outMs = prefersReducedMotion() ? 40 : 220;
      const resolvedTargetId = targetId || pendingEmbeddedTargetIdRef.current || "tv-work-preview";
      const resolvedTransferId = transferId || `exit-${Date.now()}-${++transferSeqRef.current}`;

      schedulePortalTimer(() => {
        setOwnsPresence(false);
        setPortalPhase("idle");
        postPortalMessage(window.parent, {
          channel: COMPANION_PORTAL_CHANNEL,
          type: "portal:exited",
          targetId: resolvedTargetId,
          transferId: resolvedTransferId,
        });
      }, outMs);
    },
    [embeddedFrame, clearPortalTimers, setMenuOpen, oneShotRef, schedulePortalTimer],
  );

  // Cross-frame postMessage & host-closed event bridge
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (!isTrustedPortalOrigin(event.origin)) return;
      if (!isCompanionPortalMessage(event.data)) return;
      const msg = event.data;

      if (embeddedFrame) {
        if (msg.type === "portal:enter") {
          clearPortalTimers();
          pendingEmbeddedTargetIdRef.current = msg.targetId;
          const vw = window.innerWidth || 1280;
          const vh = window.innerHeight || 720;
          const nx = msg.entryPoint?.nx ?? 0.82;
          const ny = msg.entryPoint?.ny ?? 0.72;
          const landingPos = clampPosition(
            vw * nx - PET_WIDTH / 2,
            vh * ny - PET_HEIGHT / 2,
            pathname,
          );
          setPos(landingPos);
          setOwnsPresence(true);
          triggerArrivalPhase(pathname, landingPos);
          postPortalMessage(window.parent, {
            channel: COMPANION_PORTAL_CHANNEL,
            type: "portal:entered",
            targetId: msg.targetId,
            transferId: msg.transferId,
          });
        } else if (msg.type === "portal:recall") {
          exitEmbeddedPortal(msg.targetId, msg.transferId);
        }
        return;
      }

      if (msg.type === "portal:exited" && portalRemoteRef.current?.targetId === msg.targetId) {
        clearPortalTimers();
        setPortalRemote(null);
        triggerArrivalPhase(pathname);
      }
    };

    const onHostClosed = (event: Event) => {
      if (embeddedFrame) return;
      const detail = event instanceof CustomEvent ? event.detail : null;
      const targetId = isRecord(detail) && typeof detail.targetId === "string" ? detail.targetId : undefined;
      const currentRemote = portalRemoteRef.current;
      if (!currentRemote) return;
      if (!targetId || targetId === currentRemote.targetId) {
        recallFromPortal(true);
      }
    };

    window.addEventListener("message", onMessage);
    window.addEventListener(COMPANION_PORTAL_HOST_CLOSED_EVENT, onHostClosed);
    return () => {
      window.removeEventListener("message", onMessage);
      window.removeEventListener(COMPANION_PORTAL_HOST_CLOSED_EVENT, onHostClosed);
    };
  }, [
    embeddedFrame,
    pathname,
    clearPortalTimers,
    triggerArrivalPhase,
    exitEmbeddedPortal,
    recallFromPortal,
    setPos,
  ]);

  // Safety watcher: if target host disappears/hides while companion is remotely docked, recall automatically
  useEffect(() => {
    if (embeddedFrame || !portalRemote) return;
    const timer = window.setInterval(() => {
      const stillVisible = listPortalTargets().some((t) => t.targetId === portalRemote.targetId);
      if (!stillVisible) {
        recallFromPortal(true);
      }
    }, 400);
    return () => window.clearInterval(timer);
  }, [embeddedFrame, portalRemote, recallFromPortal]);

  useEffect(() => {
    if (!menuOpen || embeddedFrame) {
      setAvailableTargets([]);
      return;
    }
    setAvailableTargets(listPortalTargets().map(({ targetId, label }) => ({ targetId, label })));
  }, [menuOpen, embeddedFrame]);

  return {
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
  };
}
