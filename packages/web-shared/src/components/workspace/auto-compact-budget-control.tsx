import type { ReactNode } from "react";

import { useI18n } from "@/core/i18n/hooks";
import { modelSelectorUxCopy } from "@/core/i18n/locales/model-selector-ux";
import { cn } from "@/lib/utils";

import { formatContextWindow } from "./model-picker-selection";

export interface AutoCompactBudgetControlProps {
  value?: number;
  options: readonly number[];
  disabled?: boolean;
  onChange: (value?: number) => void;
  hint: string;
  error?: string;
  regionLabel?: string;
  trailingAction?: ReactNode;
  className?: string;
}

export function AutoCompactBudgetControl({
  value,
  options,
  disabled = false,
  onChange,
  hint,
  error,
  regionLabel,
  trailingAction,
  className,
}: AutoCompactBudgetControlProps) {
  const { locale } = useI18n();
  const copy = modelSelectorUxCopy(locale);
  const currentLabel =
    typeof value === "number" ? formatContextWindow(value) : copy.followModel;
  const totalChoices = options.length + 1;
  const columnsClass =
    totalChoices <= 4
      ? "grid-cols-4"
      : totalChoices <= 6
        ? "grid-cols-3"
        : "grid-cols-4";

  return (
    <section
      className={cn(
        "space-y-1 border-t border-border-subtle px-2 py-1.5 text-xs",
        className,
      )}
      aria-label={regionLabel ?? copy.autoCompactBudget}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-medium text-muted-foreground">
          {copy.autoCompactBudget}
        </span>
        <span className="flex items-center gap-2 tabular-nums text-foreground">
          <span>{currentLabel}</span>
          {trailingAction}
        </span>
      </div>
      <div
        role="radiogroup"
        aria-label={copy.autoCompactBudget}
        className={cn("grid gap-0.5 rounded-md bg-muted/35 p-0.5", columnsClass)}
      >
        <button
          type="button"
          role="radio"
          aria-checked={value === undefined}
          disabled={disabled}
          onClick={(event) => {
            event.preventDefault();
            if (value !== undefined) onChange(undefined);
          }}
          className={cn(
            "flex h-6 min-w-0 items-center justify-center rounded px-1.5 text-xs transition-colors",
            value === undefined
              ? "bg-background font-medium text-foreground shadow-[var(--shadow-xs)] ring-1 ring-border/70 dark:bg-card dark:ring-border"
              : "text-muted-foreground hover:text-foreground",
            "disabled:cursor-not-allowed disabled:opacity-45",
          )}
        >
          <span className="truncate">{copy.followModel}</span>
        </button>
        {options.map((tokens) => {
          const formatted = formatContextWindow(tokens);
          const selected = value === tokens;
          return (
            <button
              key={tokens}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              onClick={(event) => {
                event.preventDefault();
                if (!selected) onChange(tokens);
              }}
              className={cn(
                "flex h-6 min-w-0 items-center justify-center rounded px-1.5 text-xs tabular-nums transition-colors",
                selected
                  ? "bg-background font-medium text-foreground shadow-[var(--shadow-xs)] ring-1 ring-border/70 dark:bg-card dark:ring-border"
                  : "text-muted-foreground hover:text-foreground",
                "disabled:cursor-not-allowed disabled:opacity-45",
              )}
            >
              {formatted}
            </button>
          );
        })}
      </div>
      <p className="leading-relaxed text-muted-foreground">{hint}</p>
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : null}
    </section>
  );
}
