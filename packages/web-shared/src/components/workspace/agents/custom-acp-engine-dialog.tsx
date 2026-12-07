import type { Dispatch, SetStateAction } from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type {
  CustomAcpEngine,
  CustomAcpPreset,
} from "@/core/engines/acp-api";
import type { CustomAcpCopy } from "@/core/i18n/locales/custom-acp";

export interface CustomAcpFormState {
  isEdit: boolean;
  id: string;
  name: string;
  command: string;
  argsText: string;
  defaultModel: string;
  description: string;
  preset: string;
  enabled: boolean;
  supportsVision: boolean;
  allowFs: boolean;
  allowTerminal: boolean;
  envText: string;
}

export const EMPTY_ACP_FORM: CustomAcpFormState = {
  isEdit: false,
  id: "",
  name: "",
  command: "",
  argsText: "",
  defaultModel: "auto",
  description: "",
  preset: "custom",
  enabled: true,
  supportsVision: true,
  allowFs: false,
  allowTerminal: false,
  envText: "",
};

export function acpFormFromEngine(engine: CustomAcpEngine): CustomAcpFormState {
  const envLines = Object.entries(engine.env_masked).map(
    ([key, val]) => `${key}=${val}`,
  );
  return {
    isEdit: true,
    id: engine.id,
    name: engine.name,
    command: engine.command,
    argsText: engine.args.join(" "),
    defaultModel: engine.default_model || "auto",
    description: engine.description,
    preset: engine.preset || "custom",
    enabled: engine.enabled,
    supportsVision: engine.supports_vision,
    allowFs: engine.allow_fs,
    allowTerminal: engine.allow_terminal,
    envText: envLines.join("\n"),
  };
}

export function acpFormFromPreset(preset: CustomAcpPreset): CustomAcpFormState {
  return {
    isEdit: false,
    id: preset.id,
    name: preset.name,
    command: preset.command,
    argsText: preset.args.join(" "),
    defaultModel: preset.default_model || "auto",
    description: preset.description,
    preset: preset.preset,
    enabled: true,
    supportsVision: preset.supports_vision,
    allowFs: preset.allow_fs,
    allowTerminal: preset.allow_terminal,
    envText: "",
  };
}

export function parseAcpEnvLines(raw: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (key) result[key] = val;
  }
  return result;
}

export function splitAcpArgs(raw: string): string[] {
  return raw
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0);
}

export function CustomAcpEngineDialog({
  open,
  onOpenChange,
  form,
  setForm,
  presets,
  copy,
  saving,
  onSave,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  form: CustomAcpFormState;
  setForm: Dispatch<SetStateAction<CustomAcpFormState>>;
  presets: CustomAcpPreset[];
  copy: CustomAcpCopy;
  saving: boolean;
  onSave: () => Promise<void>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {form.isEdit
              ? copy.dialogEditTitle(form.name || form.id)
              : copy.dialogAddTitle}
          </DialogTitle>
          <DialogDescription className="text-xs">
            {copy.dialogDescription}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-1">
          {!form.isEdit && presets.length > 0 ? (
            <div className="space-y-1.5">
              <Label className="text-xs">{copy.presetsLabel}</Label>
              <div className="flex flex-wrap gap-1.5">
                {presets.map((preset) => (
                  <Button
                    key={preset.preset}
                    type="button"
                    size="sm"
                    variant={form.preset === preset.preset ? "default" : "outline"}
                    onClick={() => setForm(acpFormFromPreset(preset))}
                    className="h-7 text-xs"
                  >
                    {preset.name}
                  </Button>
                ))}
                <Button
                  type="button"
                  size="sm"
                  variant={form.preset === "custom" ? "default" : "outline"}
                  onClick={() => setForm(EMPTY_ACP_FORM)}
                  className="h-7 text-xs"
                >
                  {copy.presetCustom}
                </Button>
              </div>
            </div>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="acp-id" className="text-xs">
                {copy.fieldId}
              </Label>
              <Input
                id="acp-id"
                value={form.id}
                disabled={form.isEdit}
                placeholder={copy.fieldIdHint}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, id: e.target.value }))
                }
                className="h-8 font-mono text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="acp-name" className="text-xs">
                {copy.fieldName}
              </Label>
              <Input
                id="acp-name"
                value={form.name}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, name: e.target.value }))
                }
                className="h-8 text-xs"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="acp-cmd" className="text-xs">
                {copy.fieldCommand}
              </Label>
              <Input
                id="acp-cmd"
                value={form.command}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, command: e.target.value }))
                }
                className="h-8 font-mono text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="acp-model" className="text-xs">
                {copy.fieldDefaultModel}
              </Label>
              <Input
                id="acp-model"
                value={form.defaultModel}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    defaultModel: e.target.value,
                  }))
                }
                className="h-8 font-mono text-xs"
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="acp-args" className="text-xs">
              {copy.fieldArgs}
            </Label>
            <Input
              id="acp-args"
              value={form.argsText}
              placeholder={copy.fieldArgsHint}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, argsText: e.target.value }))
              }
              className="h-8 font-mono text-xs"
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="acp-desc" className="text-xs">
              {copy.fieldDescription}
            </Label>
            <Input
              id="acp-desc"
              value={form.description}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, description: e.target.value }))
              }
              className="h-8 text-xs"
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="acp-env" className="text-xs">
              {copy.fieldEnv}
            </Label>
            <Textarea
              id="acp-env"
              rows={2}
              value={form.envText}
              placeholder={copy.fieldEnvHint}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, envText: e.target.value }))
              }
              className="font-mono text-xs"
            />
          </div>

          <div className="space-y-2 rounded-md border border-border-subtle p-2.5">
            <p className="text-xs font-medium text-foreground">
              {copy.fieldCapabilities}
            </p>
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-2 text-xs">
                <Switch
                  checked={form.supportsVision}
                  onCheckedChange={(checked) =>
                    setForm((prev) => ({ ...prev, supportsVision: checked }))
                  }
                />
                <span>{copy.capVision}</span>
              </label>
              <label className="flex items-center gap-2 text-xs">
                <Switch
                  checked={form.allowFs}
                  onCheckedChange={(checked) =>
                    setForm((prev) => ({ ...prev, allowFs: checked }))
                  }
                />
                <span>{copy.capFs}</span>
              </label>
              <label className="flex items-center gap-2 text-xs">
                <Switch
                  checked={form.allowTerminal}
                  onCheckedChange={(checked) =>
                    setForm((prev) => ({ ...prev, allowTerminal: checked }))
                  }
                />
                <span>{copy.capTerminal}</span>
              </label>
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
            className="text-xs"
          >
            {copy.cancel}
          </Button>
          <Button
            type="button"
            size="sm"
            data-testid="custom-acp-save-btn"
            disabled={
              saving ||
              !form.id.trim() ||
              !form.name.trim() ||
              !form.command.trim()
            }
            onClick={() => void onSave()}
            className="text-xs"
          >
            {saving ? copy.saving : copy.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
