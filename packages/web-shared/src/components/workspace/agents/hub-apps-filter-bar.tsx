import { Button } from "@/components/ui/button";

export type HubAppStatusFilter = "all" | "installed" | "updatable";

export function HubAppsFilterBar({
  value,
  counts,
  copy,
  onChange,
}: {
  value: HubAppStatusFilter;
  counts: { all: number; installed: number; updatable: number };
  copy: {
    filterLabel: string;
    filterAll: string;
    filterInstalled: string;
    filterUpdatable: string;
  };
  onChange: (next: HubAppStatusFilter) => void;
}) {
  const options: Array<{
    id: HubAppStatusFilter;
    label: string;
    count: number;
  }> = [
    { id: "all", label: copy.filterAll, count: counts.all },
    { id: "installed", label: copy.filterInstalled, count: counts.installed },
    { id: "updatable", label: copy.filterUpdatable, count: counts.updatable },
  ];

  return (
    <div
      role="group"
      aria-label={copy.filterLabel}
      data-testid="hub-apps-filter-bar"
      className="flex flex-wrap items-center gap-1.5"
    >
      {options.map((option) => {
        const selected = value === option.id;
        const highlight = option.id === "updatable" && option.count > 0;
        return (
          <Button
            key={option.id}
            type="button"
            size="sm"
            variant={selected ? "secondary" : "ghost"}
            aria-pressed={selected}
            data-testid={`hub-apps-filter-${option.id}`}
            onClick={() => onChange(option.id)}
            className="h-7 gap-1.5 rounded-full px-3 text-xs font-medium"
          >
            <span>{option.label}</span>
            <span
              className={
                highlight
                  ? "rounded-full bg-primary/15 px-1.5 text-micro font-semibold text-primary"
                  : "text-micro text-muted-foreground"
              }
            >
              {option.count}
            </span>
          </Button>
        );
      })}
    </div>
  );
}
