import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { FolderOpenIcon, XIcon } from "lucide-react";
import { useI18n } from "@/core/i18n/hooks";
import { settingsPagesCopy } from "@/core/i18n/locales/settings-pages";
import { useLocalSettings } from "@/core/settings";
import { pickLocalDirectory } from "@/core/workspace/pick-local-directory";
import { basename } from "@/lib/path-utils";
import { cn } from "@/lib/utils";
import { useState } from "react";
import { toast } from "sonner";

import { SettingsSection } from "./settings-section";
import { ProactiveAutonomyCard } from "./proactive-autonomy-card";

export default function PersonalSpaceSettingsPage() {
  const { locale } = useI18n();
  const copy = settingsPagesCopy(locale).personalSpace;
  return (
    <SettingsSection title={copy.title} description={copy.description}>
      <div className="space-y-6">
        <PersonalSpaceFolderSettings headingLevel="compact" />
        <PersonalWorkRulesSettings headingLevel="compact" />
        <ProactiveAutonomyCard />
      </div>
    </SettingsSection>
  );
}

export function PersonalSpaceFolderSettings({
  headingLevel = "section",
}: {
  headingLevel?: "compact" | "section";
} = {}) {
  const { locale, t } = useI18n();
  const copy = settingsPagesCopy(locale).personalSpace;
  const [settings, setSettings] = useLocalSettings();
  const [pickingWorkspace, setPickingWorkspace] = useState(false);
  const personal = settings.personal_space;

  const chooseWorkspace = async () => {
    setPickingWorkspace(true);
    try {
      const selected = await pickLocalDirectory(personal.default_folder);
      if (selected) setSettings("personal_space", { default_folder: selected });
    } catch {
      toast.error(copy.chooseWorkspaceFailed);
    } finally {
      setPickingWorkspace(false);
    }
  };

  return (
    <section className="space-y-3" aria-labelledby="personal-workspace">
      <div>
        <h3
          id="personal-workspace"
          className={cn(
            "text-foreground",
            headingLevel === "section"
              ? "text-base font-semibold"
              : "text-sm font-medium",
          )}
        >
          {copy.workspace}
        </h3>
        <p className="mt-1 hidden text-xs leading-5 text-muted-foreground sm:block">
          {copy.workspaceDescription}
        </p>
      </div>
      <div className="flex flex-col gap-3 rounded-lg border border-border-default bg-card/50 p-3 sm:flex-row sm:items-center sm:justify-between sm:p-4">
        <div className="flex min-w-0 items-start gap-2">
          <FolderOpenIcon className="size-4 shrink-0 text-primary" />
          <div className="min-w-0">
            <p
              className="truncate text-sm font-medium"
              title={personal.default_folder || copy.noWorkspace}
            >
              {personal.default_folder
                ? basename(personal.default_folder)
                : copy.noWorkspace}
            </p>
            <p className="mt-1 max-w-xl text-xs leading-4 text-muted-foreground sm:leading-5">
              <span className="sm:hidden">
                {copy.roleFolderDescriptionCompact}
              </span>
              <span className="hidden sm:inline">
                {copy.roleFolderDescription}
              </span>
            </p>
          </div>
        </div>
        <div className="flex shrink-0 gap-2 self-start sm:self-auto">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => void chooseWorkspace()}
            disabled={pickingWorkspace}
          >
            <FolderOpenIcon className="mr-1.5 size-3.5" />
            {pickingWorkspace ? t.common.loading : copy.chooseWorkspace}
          </Button>
          {personal.default_folder && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() =>
                setSettings("personal_space", { default_folder: "" })
              }
              aria-label={copy.clearWorkspace}
              title={copy.clearWorkspace}
            >
              <XIcon className="size-3.5" />
            </Button>
          )}
        </div>
      </div>
    </section>
  );
}

export function PersonalWorkRulesSettings({
  headingLevel = "section",
}: {
  headingLevel?: "compact" | "section";
} = {}) {
  const { locale } = useI18n();
  const copy = settingsPagesCopy(locale).personalSpace;
  const [settings, setSettings] = useLocalSettings();
  const personal = settings.personal_space;

  return (
    <section className="space-y-3" aria-labelledby="personal-instructions">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h3
            id="personal-instructions"
            className={cn(
              "text-foreground",
              headingLevel === "section"
                ? "text-base font-semibold"
                : "text-sm font-medium",
            )}
          >
            {copy.instructions}
          </h3>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            {copy.instructionsDescription}
          </p>
        </div>
        <span className="shrink-0 text-xs text-muted-foreground">
          {copy.count(personal.custom_instructions.length)}
        </span>
      </div>
      <Textarea
        value={personal.custom_instructions}
        maxLength={2000}
        rows={5}
        placeholder={copy.placeholder}
        aria-label={copy.instructions}
        onChange={(event) =>
          setSettings("personal_space", {
            custom_instructions: event.target.value,
          })
        }
      />
    </section>
  );
}
