import { useCallback, useEffect, useLayoutEffect, useState } from "react";

import { currentActorId } from "../auth/api";

import {
  getLocalSettings,
  getThreadLocalSettings,
  saveLocalSettings,
  saveThreadLocalSettings,
  subscribeLocalSettings,
  type LocalSettings,
} from "./local";

type LocalSettingsSetter = (
  key: keyof LocalSettings,
  value: Partial<LocalSettings[keyof LocalSettings]>,
) => void;

function safeCurrentActorId(): string {
  return typeof currentActorId === "function" ? currentActorId() : "anonymous";
}

function useSettingsState(
  getSettings: () => LocalSettings,
  saveSettings: (settings: LocalSettings) => void,
): [LocalSettings, LocalSettingsSetter] {
  const actor = safeCurrentActorId();

  // Lazy initializer reads localStorage on first render so children that
  // consume settings during their own initial render (e.g. MarkdownContent
  // wrapped in React.memo(MessageResponse)) pick up the persisted value
  // right away. Using DEFAULT_LOCAL_SETTINGS then patching in a layout
  // effect meant the very first render leaked the default into any memo
  // downstream, and later effect-driven updates were invisible because
  // memo didn't see its className prop change.
  const [state, setState] = useState<LocalSettings>(getSettings);

  useLayoutEffect(() => {
    setState(getSettings());
  }, [actor, getSettings]);

  // Cross-component subscription: when *any* component calls
  // saveLocalSettings(), every mounted useLocalSettings / useThreadSettings
  // refreshes from storage. Without this, changing chat_font_size in the
  // Appearance page only updated its own useState — MarkdownContent,
  // MessageList, etc. kept rendering with the old value until a reload.
  useEffect(() => {
    return subscribeLocalSettings(() => {
      setState(getSettings());
    });
  }, [actor, getSettings]);

  const setter = useCallback<LocalSettingsSetter>(
    (key, value) => {
      const latest = getSettings();
      const next: LocalSettings = {
        ...latest,
        [key]: {
          ...latest[key],
          ...value,
        },
      };
      saveSettings(next);
      setState(getSettings());
    },
    [getSettings, saveSettings],
  );

  return [state, setter];
}

export function useLocalSettings(): [LocalSettings, LocalSettingsSetter] {
  return useSettingsState(getLocalSettings, saveLocalSettings);
}

export function useThreadSettings(
  threadId: string,
): [LocalSettings, LocalSettingsSetter] {
  return useSettingsState(
    useCallback(() => getThreadLocalSettings(threadId), [threadId]),
    useCallback(
      (settings: LocalSettings) => saveThreadLocalSettings(threadId, settings),
      [threadId],
    ),
  );
}
