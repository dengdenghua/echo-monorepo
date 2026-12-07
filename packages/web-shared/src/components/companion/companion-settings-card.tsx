/**
 * Shared desktop pet settings card used in both Echo Assistant Settings menu
 * and Settings -> Appearance so nickname, visibility, and position stay synced.
 */
import { MessageCircleIcon, RotateCcwIcon } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  DEFAULT_ASSISTANT_NAME,
  setAssistantDisplayName,
  useAssistantDisplayName,
} from "@/core/agents/assistant-naming";
import { useI18n } from "@/core/i18n/hooks";
import { companionCopy, statusLabelFor } from "@/core/i18n/locales/companion";
import { cn } from "@/lib/utils";

import {
  isNativeDesktopCompanionHost,
  resetCompanionPosition,
  useCompanionVisibility,
} from "./companion-preferences";
import {
  ECHO_PET_CHAT_ROUTE,
  useCompanionProjection,
} from "./companion-store";
import { EchoPetAvatar } from "./echo-pet-avatar";

export function CompanionSettingsCard({
  compact = false,
  hideHeader = false,
}: {
  compact?: boolean;
  hideHeader?: boolean;
}) {
  const { locale } = useI18n();
  const copy = companionCopy(locale);
  const navigate = useNavigate();
  const isElectronHost = isNativeDesktopCompanionHost();
  const petName = useAssistantDisplayName();
  const [nameDraft, setNameDraft] = useState(petName);
  const [visible, setVisible] = useCompanionVisibility();
  const projection = useCompanionProjection(true);
  const nicknameInputId = useId();

  useEffect(() => {
    setNameDraft(petName);
  }, [petName]);

  const statusText = projection.isContinuityWaiting
    ? copy.statusLabels.continuityApproval
    : statusLabelFor(copy, projection.status, projection.phase);

  return (
    <div
      data-testid="companion-settings-card"
      className={cn(
        "flex flex-col gap-3 rounded-xl border border-border-subtle bg-card/70",
        compact ? "p-3" : "rounded-2xl border-border p-5 shadow-xs",
      )}
    >
      <div className="flex items-start gap-3">
        <EchoPetAvatar
          size={compact ? "md" : "lg"}
          animated
          mood={projection.mood}
          showStatusDot
          alt={copy.characterAlt(petName)}
        />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-foreground">
              {hideHeader ? petName : copy.settingsTitle}
            </span>
            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
              {statusText}
            </span>
          </div>
          {!hideHeader ? (
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {isElectronHost ? copy.visibleElectronDesc : copy.settingsDesc}
            </p>
          ) : isElectronHost ? (
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {copy.visibleElectronDesc}
            </p>
          ) : null}
        </div>
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor={nicknameInputId}
          className="block text-xs font-medium text-foreground"
        >
          {copy.nicknameLabel}
        </label>
        <Input
          id={nicknameInputId}
          value={nameDraft}
          maxLength={32}
          placeholder={copy.nicknamePlaceholder}
          aria-label={copy.nicknameLabel}
          className="h-8 text-sm"
          onChange={(event) => {
            const next = event.target.value;
            setNameDraft(next);
            if (next.trim()) setAssistantDisplayName(next);
          }}
          onBlur={() => {
            if (!nameDraft.trim()) {
              setAssistantDisplayName(DEFAULT_ASSISTANT_NAME);
              setNameDraft(DEFAULT_ASSISTANT_NAME);
            }
          }}
        />
        <p className="text-xs text-muted-foreground">{copy.nicknameHint}</p>
      </div>

      <div className="flex items-center justify-between gap-3 pt-0.5">
        <div className="min-w-0">
          <div className="text-sm text-foreground">{copy.visibleLabel}</div>
          {!compact ? (
            <p className="mt-0.5 text-xs leading-5 text-muted-foreground">
              {isElectronHost ? copy.visibleElectronDesc : copy.visibleDesc}
            </p>
          ) : null}
        </div>
        <Switch
          aria-label={copy.visibleLabel}
          disabled={isElectronHost}
          checked={isElectronHost ? true : visible}
          onCheckedChange={(checked) => setVisible(checked)}
        />
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 pt-0.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isElectronHost || !visible}
          onClick={() => {
            resetCompanionPosition();
            toast.success(copy.resetPosDone);
          }}
        >
          <RotateCcwIcon className="mr-1.5 size-3.5" aria-hidden="true" />
          {copy.resetPosLabel}
        </Button>
        {!compact ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void navigate(ECHO_PET_CHAT_ROUTE)}
          >
            <MessageCircleIcon className="mr-1.5 size-3.5" aria-hidden="true" />
            {copy.openChatLabel}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
