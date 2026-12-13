import { useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useI18n } from "@/core/i18n/hooks";
import { settingsControlsCopy } from "@/core/i18n/locales/settings-controls";
import { automationSettingsCopy } from "@/core/i18n/locales/automation-settings";
import { ApprovalRulesSection } from "./automation-settings-page";
import { CredentialVaultSection } from "./credential-vault-section";
import SandboxSettingsPage from "./sandbox-settings-page";

/**
 * One destination for controls that affect what Echo may execute,
 * where it may execute it, and isolated credentials it may inject.
 */
export default function AutomationSecuritySettingsPage() {
  const { locale } = useI18n();
  const labels = settingsControlsCopy(locale);
  const copy = automationSettingsCopy(locale).security;
  const [tab, setTab] = useState("automation");
  return (
    <Tabs value={tab} onValueChange={setTab} className="space-y-4">
      <TabsList className="h-9 w-fit">
        <TabsTrigger value="automation" className="h-8 px-3 text-xs">
          {copy.approvalRulesTab}
        </TabsTrigger>
        <TabsTrigger value="vault" className="h-8 px-3 text-xs">
          {labels.credentialVault}
        </TabsTrigger>
        <TabsTrigger value="sandbox" className="h-8 px-3 text-xs">
          {copy.sandboxExecutionTab}
        </TabsTrigger>
      </TabsList>
      <TabsContent value="automation" className="mt-0 space-y-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">
            {copy.approvalRulesHeading}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {copy.approvalRulesDescription}
          </p>
        </div>
        <ApprovalRulesSection />
      </TabsContent>
      <TabsContent value="vault" className="mt-0 space-y-4">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">
            {labels.credentialVault}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {labels.vaultSummary}
          </p>
        </div>
        <CredentialVaultSection />
      </TabsContent>
      <TabsContent value="sandbox" className="mt-0">
        <SandboxSettingsPage />
      </TabsContent>
    </Tabs>
  );
}
