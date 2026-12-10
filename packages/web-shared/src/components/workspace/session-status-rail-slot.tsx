import {
  createContext,
  useContext,
  useMemo,
  useState,
} from "react";

import { useI18n } from "@/core/i18n/hooks";
import { sessionStatusCopy } from "@/core/i18n/locales/session-status";

export const SESSION_STATUS_RAIL_WIDTH_PX = 268;
export const SESSION_STATUS_FLOATING_RIGHT_OFFSET_PX = 16;
export const SESSION_STATUS_FLOATING_GAP_PX = 16;
export const SESSION_STATUS_CARD_INSET_PX =
  SESSION_STATUS_RAIL_WIDTH_PX + SESSION_STATUS_FLOATING_RIGHT_OFFSET_PX;
export const SESSION_STATUS_CONVERSATION_COLUMN_PX = 780;
export const SESSION_STATUS_RAIL_MIN_CONTAINER_PX =
  SESSION_STATUS_CONVERSATION_COLUMN_PX + SESSION_STATUS_CARD_INSET_PX + SESSION_STATUS_FLOATING_GAP_PX;
export const SESSION_STATUS_RAIL_STORAGE_KEY = "echo:session-status-rail-open";

/**
 * Right padding reserved on the chat/composer column when the floating card is
 * open so a centered 780px conversation column never sits underneath the card.
 * Wide viewports where natural whitespace already clears the card return 0.
 */
export function computeSessionStatusChatReservePx(
  containerWidth: number,
): number {
  if (!Number.isFinite(containerWidth)) return 0;
  const clearance =
    SESSION_STATUS_CARD_INSET_PX + SESSION_STATUS_FLOATING_GAP_PX;
  return Math.min(
    clearance,
    Math.max(
      0,
      SESSION_STATUS_CONVERSATION_COLUMN_PX + 2 * clearance - containerWidth,
    ),
  );
}

export function readSessionStatusRailOpen(): boolean {
  if (typeof window === "undefined") return true;
  try {
    return window.localStorage.getItem(SESSION_STATUS_RAIL_STORAGE_KEY) !== "0";
  } catch {
    return true;
  }
}

export function writeSessionStatusRailOpen(open: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      SESSION_STATUS_RAIL_STORAGE_KEY,
      open ? "1" : "0",
    );
  } catch {
    /* Optional UI preference. */
  }
}

export interface SessionStatusRailContextValue {
  canDock: boolean;
  slotEl: HTMLDivElement | null;
  setActive: (active: boolean) => void;
}

const SessionStatusRailContext =
  createContext<SessionStatusRailContextValue | null>(null);

export const SessionStatusRailProvider = SessionStatusRailContext.Provider;

export function useSessionStatusRail(): SessionStatusRailContextValue | null {
  return useContext(SessionStatusRailContext);
}

export interface SessionStatusRailHost {
  dockedOpen: boolean;
  chatRightReservePx: number;
  setSlotEl: (element: HTMLDivElement | null) => void;
  contextValue: SessionStatusRailContextValue;
}

export function useSessionStatusRailHost({
  canDock,
  containerWidth,
}: {
  canDock: boolean;
  containerWidth: number;
}): SessionStatusRailHost {
  const [active, setActive] = useState(false);
  const [slotEl, setSlotEl] = useState<HTMLDivElement | null>(null);
  const dockedOpen = canDock && active;
  const chatRightReservePx = dockedOpen
    ? computeSessionStatusChatReservePx(containerWidth)
    : 0;

  const contextValue = useMemo<SessionStatusRailContextValue>(
    () => ({ canDock, slotEl, setActive }),
    [canDock, slotEl],
  );

  return { dockedOpen, chatRightReservePx, setSlotEl, contextValue };
}

export function SessionStatusRailAside({
  host,
}: {
  host: SessionStatusRailHost;
}) {
  const { locale } = useI18n();
  if (!host.dockedOpen) return null;

  return (
    <aside
      data-slot="session-status-rail"
      data-presentation="floating"
      aria-label={sessionStatusCopy(locale).menuTitle}
      style={{ width: `${SESSION_STATUS_RAIL_WIDTH_PX}px` }}
      className="pointer-events-auto absolute top-2.5 right-4 z-40 flex max-h-[min(34rem,calc(100%-132px))] flex-col overflow-hidden rounded-2xl border border-border/50 bg-background/85 shadow-[0_2px_12px_rgba(15,23,42,0.04)] backdrop-blur-md dark:bg-popover/90 dark:shadow-[0_4px_18px_rgba(0,0,0,0.28)]"
    >
      <div
        ref={host.setSlotEl}
        data-slot="session-status-floating-body"
        className="min-h-0 flex-1 overflow-y-auto p-2.5"
      />
    </aside>
  );
}
