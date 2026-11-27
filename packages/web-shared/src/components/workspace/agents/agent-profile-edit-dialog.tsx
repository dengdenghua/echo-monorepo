import { useState } from "react";
import { Loader2, Save } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useModels } from "@/core/models/hooks";
import type { AgentSocialCopy } from "@/core/i18n/locales/agent-social";
import type { Translations } from "@/core/i18n/locales/types";

import type { EditableAgentConfig } from "./agent-role-profile-model";

function FieldLabel({
  htmlFor,
  label,
  hint,
}: {
  htmlFor?: string;
  label: string;
  hint?: string;
}) {
  return (
    <label htmlFor={htmlFor} className="block text-ui font-medium text-foreground">
      {label}
      {hint ? (
        <span className="ml-2 font-normal text-muted-foreground">{hint}</span>
      ) : null}
    </label>
  );
}

interface AgentProfileEditDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  form: EditableAgentConfig;
  setField: <K extends keyof EditableAgentConfig>(
    key: K,
    value: EditableAgentConfig[K],
  ) => void;
  isDirty: boolean;
  isLoading: boolean;
  isSaving: boolean;
  savedFlash: boolean;
  onSave: () => Promise<void>;
  t: Translations;
  socialCopy: AgentSocialCopy;
}

export function AgentProfileEditDialog({
  open,
  onOpenChange,
  form,
  setField,
  isDirty,
  isLoading,
  isSaving,
  savedFlash,
  onSave,
  t,
  socialCopy,
}: AgentProfileEditDialogProps) {
  const { models } = useModels({ enabled: open });
  const [customInputMode, setCustomInputMode] = useState(false);

  const normalizedModel =
    form.model.trim() === "auto" ? "" : form.model.trim();
  const knownModelIds = new Set(models.map((m) => m.id));
  const hasUnknownSavedModel =
    Boolean(normalizedModel) && !knownModelIds.has(normalizedModel);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden rounded-lg border-border bg-card p-0 text-foreground shadow-2xl sm:max-w-3xl">
        <div className="relative overflow-hidden border-b border-border bg-muted/30 px-5 py-4 pr-14">
          <div className="pointer-events-none absolute inset-0 opacity-30 [background-image:linear-gradient(90deg,rgba(255,255,255,0.06)_1px,transparent_1px),linear-gradient(180deg,rgba(255,255,255,0.045)_1px,transparent_1px)] [background-size:28px_28px]" />
          <div className="relative flex items-center gap-2.5">
            <DialogTitle>{t.agentConfig.configureProfileAction}</DialogTitle>
            {isDirty ? (
              <span className="rounded-full bg-warning/15 px-2 py-0.5 text-ui-caption font-medium text-warning">
                {t.agentConfig.unsaved}
              </span>
            ) : null}
          </div>
          <DialogDescription className="relative mt-0.5">
            {t.agentConfig.basicSubtitle} / {t.agentConfig.promptSubtitle}
          </DialogDescription>
        </div>

        <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto p-5">
          <div>
            <FieldLabel
              htmlFor="agent-edit-description"
              label={t.agentConfig.descriptionLabel}
            />
            <Textarea
              id="agent-edit-description"
              className="mt-1 min-h-[96px] border-border bg-background text-sm text-foreground"
              disabled={isLoading || isSaving}
              aria-label={t.agentConfig.descriptionLabel}
              value={form.description}
              onChange={(event) => setField("description", event.target.value)}
            />
          </div>

          <div>
            <div className="flex items-center justify-between gap-2">
              <FieldLabel
                htmlFor="agent-edit-model"
                label={t.agentConfig.modelLabel}
                hint={t.agentConfig.modelHint}
              />
              <button
                type="button"
                onClick={() => setCustomInputMode((prev) => !prev)}
                className="text-xs text-primary hover:underline"
              >
                {socialCopy.capabilities.modelCustomToggle}
              </button>
            </div>
            {customInputMode ? (
              <Input
                id="agent-edit-model"
                className="mt-1 h-9 border-border bg-background text-foreground"
                disabled={isLoading || isSaving}
                placeholder={socialCopy.capabilities.modelCustomPlaceholder}
                aria-label={t.agentConfig.modelLabel}
                value={form.model}
                onChange={(event) => setField("model", event.target.value)}
              />
            ) : (
              <select
                id="agent-edit-model"
                aria-label={t.agentConfig.modelLabel}
                disabled={isLoading || isSaving}
                value={normalizedModel}
                onChange={(event) => setField("model", event.target.value)}
                className="mt-1 flex h-9 w-full rounded-md border border-border bg-background px-3 py-1 text-sm text-foreground shadow-2xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50"
              >
                <option value="">
                  {socialCopy.capabilities.modelSelectAuto}
                </option>
                {hasUnknownSavedModel ? (
                  <option value={normalizedModel}>{normalizedModel}</option>
                ) : null}
                {models.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.display_name || item.name}
                    {item.source_display_name
                      ? ` · ${item.source_display_name}`
                      : ""}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div>
            <FieldLabel
              htmlFor="agent-edit-soul"
              label={t.agentConfig.promptTitle}
            />
            <Textarea
              id="agent-edit-soul"
              className="mt-1 max-h-[30dvh] min-h-[160px] border-border bg-background font-mono text-xs leading-5 text-foreground"
              disabled={isLoading || isSaving}
              placeholder={t.agentConfig.soulPlaceholder}
              aria-label={t.agentConfig.promptTitle}
              value={form.soul}
              onChange={(event) => setField("soul", event.target.value)}
            />
          </div>
        </div>

        <div className="flex shrink-0 justify-end gap-2 border-t border-border bg-card px-5 py-3">
          <Button
            className="rounded-sm"
            variant="ghost"
            onClick={() => onOpenChange(false)}
          >
            {t.common.close}
          </Button>
          <Button
            className="rounded-sm"
            disabled={!isDirty || isLoading || isSaving}
            onClick={() => void onSave()}
          >
            {isSaving ? (
              <Loader2 className="mr-2 size-4 animate-spin" />
            ) : (
              <Save className="mr-2 size-4" />
            )}
            {savedFlash
              ? t.agentConfig.savedButton
              : t.agentConfig.saveButton}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
