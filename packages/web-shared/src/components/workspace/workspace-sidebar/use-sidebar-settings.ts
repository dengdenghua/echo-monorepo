/** Settings modal state, focus restoration, and event wiring for ``workspace-sidebar.tsx``. */

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";

import { useEvent } from "@/core/events";
import {
  normalizeSettingsSection,
  type SettingsSection,
} from "../settings/settings-sections";

export function useSidebarSettings({
  isMobile,
  openMobile,
  setOpenMobile,
  windowFocused,
  onBeforeOpen,
}: {
  isMobile: boolean;
  openMobile: boolean;
  setOpenMobile: (open: boolean) => void;
  windowFocused: boolean;
  onBeforeOpen?: () => void;
}) {
  const { pathname, search, state: routeState } = useLocation();
  const navigateSettings = useNavigate();

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsHostActivated, setSettingsHostActivated] = useState(false);
  const [settingsDefaultSection, setSettingsDefaultSection] =
    useState<SettingsSection>("appearance");
  const pendingSettingsOpenRef = useRef<number | null>(null);
  const pendingSettingsFocusRef = useRef<number | null>(null);
  const restoreSettingsFocusRef = useRef(false);

  const openSettingsSection = useCallback(
    (tab?: string) => {
      onBeforeOpen?.();
      const next: SettingsSection = normalizeSettingsSection(tab);

      const openDialog = () => {
        pendingSettingsOpenRef.current = null;
        setSettingsHostActivated(true);
        setSettingsDefaultSection(next);
        setSettingsOpen(true);
      };

      if (isMobile && openMobile) {
        restoreSettingsFocusRef.current = true;
        setOpenMobile(false);
        if (pendingSettingsOpenRef.current !== null) {
          window.clearTimeout(pendingSettingsOpenRef.current);
        }
        // Radix needs one event turn to release the Sheet's focus guards.
        // Opening the settings Dialog in the same turn leaves two modal roots
        // mounted and can immediately dismiss or trap focus behind the dialog.
        pendingSettingsOpenRef.current = window.setTimeout(openDialog, 0);
        return;
      }

      openDialog();
    },
    [isMobile, onBeforeOpen, openMobile, setOpenMobile],
  );

  useEffect(
    () => () => {
      if (pendingSettingsOpenRef.current !== null) {
        window.clearTimeout(pendingSettingsOpenRef.current);
      }
      if (pendingSettingsFocusRef.current !== null) {
        window.clearTimeout(pendingSettingsFocusRef.current);
      }
    },
    [],
  );

  const handleSettingsOpenChange = useCallback((nextOpen: boolean) => {
    setSettingsOpen(nextOpen);
    if (nextOpen || !restoreSettingsFocusRef.current) return;

    restoreSettingsFocusRef.current = false;
    pendingSettingsFocusRef.current = window.setTimeout(() => {
      pendingSettingsFocusRef.current = null;
      const trigger = document.querySelector<HTMLElement>(
        '[data-sidebar="trigger"]',
      );
      if (trigger && trigger.getClientRects().length > 0) trigger.focus();
    }, 0);
  }, []);

  useEffect(() => {
    if (!routeState || typeof routeState.settingsSection !== "string") return;
    openSettingsSection(routeState.settingsSection);
    const { settingsSection: _consumed, ...remainingState } = routeState;
    void navigateSettings(
      { pathname, search },
      { replace: true, state: remainingState },
    );
  }, [routeState, pathname, search, openSettingsSection, navigateSettings]);

  // Listen for open-settings event via EventBus
  useEvent(
    "ui:open-settings",
    (payload) => {
      if (!windowFocused) return;
      openSettingsSection(payload.tab);
    },
    [windowFocused],
  );

  useEffect(() => {
    if (!windowFocused) return;
    const handler = (event: Event) => {
      const tab =
        event instanceof CustomEvent && typeof event.detail?.tab === "string"
          ? event.detail.tab
          : undefined;
      openSettingsSection(tab);
    };
    window.addEventListener("echo:open-settings", handler);
    return () => window.removeEventListener("echo:open-settings", handler);
  }, [openSettingsSection, windowFocused]);

  useEffect(() => {
    const handler = () => handleSettingsOpenChange(false);
    window.addEventListener("echo:close-settings", handler);
    return () => window.removeEventListener("echo:close-settings", handler);
  }, [handleSettingsOpenChange]);

  return {
    settingsOpen,
    settingsHostActivated,
    settingsDefaultSection,
    handleSettingsOpenChange,
  };
}
