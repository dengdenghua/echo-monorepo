import { useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useI18n } from "@/core/i18n/hooks";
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
  const isZh = locale.toLowerCase().startsWith("zh");
  const copy = automationSettingsCopy(locale).security;
  const [tab, setTab] = useState("automation");
  return (
    <Tabs value={tab} onValueChange={setTab} className="space-y-4">
      <TabsList variant="line" className="h-8 w-fit">
        <TabsTrigger value="automation" className="h-8 px-3 text-xs">
          {copy.approvalRulesTab}
        </TabsTrigger>
        <TabsTrigger value="vault" className="h-8 px-3 text-xs">
          {isZh ? "凭据保险箱" : "Credential Vault"}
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
            {isZh ? "凭据保险箱" : "Credential Vault"}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {isZh
              ? "把密码与 Token 转为受域名约束的 vault:// 句柄，模型不接触明文。"
              : "Store scoped secrets as vault:// handles isolated from model prompts."}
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
