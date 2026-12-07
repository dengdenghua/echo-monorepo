import { useEffect, useState } from "react";

import { useI18n } from "@/core/i18n/hooks";
import { modelSelectorUxCopy } from "@/core/i18n/locales/model-selector-ux";
import {
  CODEX_CONTEXT_BUDGET_CHANGED,
  readCodexContextBudget,
  saveCodexContextBudget,
} from "@/core/models/codex-context-budget";
import { useAuth } from "@/providers/AuthProvider";

import { AutoCompactBudgetControl } from "./auto-compact-budget-control";

const CODEX_BUDGET_OPTIONS = [
  32000, 64000, 100000, 200000, 300000, 500000, 1000000,
] as const;

export function CodexContextBudget({
  model,
  disabled = false,
}: {
  model?: string | null;
  disabled?: boolean;
}) {
  const { locale } = useI18n();
  const copy = modelSelectorUxCopy(locale);
  const { user } = useAuth();
  const principal = user?.actor_id || user?.user_id || "local";
  const [budget, setBudget] = useState<number | undefined>();
  const [error, setError] = useState("");

  useEffect(() => {
    const refresh = () =>
      setBudget(readCodexContextBudget(principal, model || "auto"));
    refresh();
    window.addEventListener(CODEX_CONTEXT_BUDGET_CHANGED, refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener(CODEX_CONTEXT_BUDGET_CHANGED, refresh);
      window.removeEventListener("storage", refresh);
    };
  }, [principal, model]);

  return (
    <AutoCompactBudgetControl
      value={budget}
      options={CODEX_BUDGET_OPTIONS}
      disabled={disabled || !model}
      regionLabel={copy.codexContextBudgetRegion}
      hint={copy.codexBudgetHint}
      error={error}
      onChange={(nextBudget) => {
        try {
          saveCodexContextBudget(principal, model || "auto", nextBudget);
          setError("");
        } catch {
          setError(copy.saveFailed);
        }
      }}
    />
  );
}
