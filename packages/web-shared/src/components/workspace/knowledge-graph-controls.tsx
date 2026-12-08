import {
  EyeIcon,
  FilterIcon,
  InfoIcon,
  SlidersHorizontalIcon,
  TagsIcon,
  ZapIcon,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useI18n } from "@/core/i18n/hooks";
import { cn } from "@/lib/utils";

import {
  formatConfidence,
  formatDateTime,
  shortText,
  type DisplayToggleKey,
  type GraphDisplaySettings,
  type GraphEdgeRecord,
  type GraphNodeRecord,
} from "./knowledge-graph-layout";

function RangeControl({
  label,
  value,
  min,
  max,
  step,
  onChange,
  format = (next) => next.toFixed(2),
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  format?: (value: number) => string;
}) {
  return (
    <label className="grid gap-1.5">
      <span className="flex items-center justify-between text-xs text-foreground/80">
        <span>{label}</span>
        <span className="font-mono text-xs text-muted-foreground">
          {format(value)}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="h-1.5 w-full cursor-pointer accent-[var(--echo-core)]"
      />
    </label>
  );
}

function Section({
  icon: Icon,
  title,
  children,
}: {
  icon: LucideIcon;
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-2 border-t border-border pt-3 first:border-t-0 first:pt-0">
      <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
        <Icon className="size-3.5" />
        {title}
      </div>
      {children}
    </section>
  );
}

export interface KnowledgeGraphControlsSidebarProps {
  focusNode: GraphNodeRecord | null;
  focusEdges: GraphEdgeRecord[];
  minConfidence: number;
  onMinConfidenceChange: (value: number) => void;
  entityGroups: Array<[string, { count: number; color: string }]>;
  disabledTypes: Set<string>;
  onToggleType: (entityType: string) => void;
  entityTypeLabel: (entityType: string) => string;
  displayToggles: Array<[DisplayToggleKey, string]>;
  displaySettings: GraphDisplaySettings;
  onUpdateDisplaySettings: (patch: Partial<GraphDisplaySettings>) => void;
  onResetCamera: () => void;
}

export function KnowledgeGraphControlsSidebar({
  focusNode,
  focusEdges,
  minConfidence,
  onMinConfidenceChange,
  entityGroups,
  disabledTypes,
  onToggleType,
  entityTypeLabel,
  displayToggles,
  displaySettings,
  onUpdateDisplaySettings,
  onResetCamera,
}: KnowledgeGraphControlsSidebarProps) {
  const { t } = useI18n();
  const controls = t.knowledgePanel.controls;

  return (
    <aside className="absolute bottom-3 left-3 right-3 z-10 max-h-[42vh] space-y-3 overflow-y-auto rounded-lg border border-border-default bg-background/80 p-3 text-foreground shadow-2xl backdrop-blur-md sm:bottom-auto sm:left-auto sm:right-4 sm:top-4 sm:max-h-[calc(100%-2rem)] sm:w-[250px]">
      {focusNode && (
        <Section icon={InfoIcon} title={controls.focus}>
          <div className="space-y-2 rounded-md border border-border bg-background/40 p-2">
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-foreground">
                {focusNode.label}
              </div>
              {focusNode.fullName !== focusNode.label && (
                <div className="mt-0.5 break-words text-xs leading-4 text-muted-foreground">
                  {shortText(focusNode.fullName, 96)}
                </div>
              )}
            </div>
            <div className="grid grid-cols-3 gap-1.5 text-center">
              <div className="rounded border border-border bg-foreground/[0.03] px-1.5 py-1">
                <div className="text-xs text-muted-foreground">
                  {controls.degree}
                </div>
                <div className="font-mono text-xs text-foreground/90">
                  {focusNode.backendDegree || focusEdges.length}
                </div>
              </div>
              <div className="rounded border border-border bg-foreground/[0.03] px-1.5 py-1">
                <div className="text-xs text-muted-foreground">
                  {controls.confidence}
                </div>
                <div className="font-mono text-xs text-foreground/90">
                  {formatConfidence(focusNode.confidenceAvg)}
                </div>
              </div>
              <div className="rounded border border-border bg-foreground/[0.03] px-1.5 py-1">
                <div className="text-xs text-muted-foreground">
                  {controls.updated}
                </div>
                <div className="font-mono text-xs text-foreground/90">
                  {formatDateTime(focusNode.lastSeen)}
                </div>
              </div>
            </div>
            {focusNode.sources.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {focusNode.sources.slice(0, 3).map((source) => (
                  <span
                    key={source}
                    className="max-w-full truncate rounded bg-info/10 px-1.5 py-0.5 text-xs text-info"
                  >
                    {shortText(source, 28)}
                  </span>
                ))}
              </div>
            )}
            {focusEdges.length > 0 && (
              <div className="space-y-1 border-t border-border pt-2">
                <div className="text-xs font-semibold text-muted-foreground">
                  {controls.evidence}
                </div>
                {focusEdges.map((edge) => {
                  const outbound = edge.source === focusNode.id;
                  const peer = outbound ? edge.target : edge.source;
                  return (
                    <div
                      key={edge.id}
                      className="rounded border border-border bg-foreground/[0.025] px-2 py-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs text-foreground/80">
                          {outbound ? "->" : "<-"} {shortText(edge.label, 24)}
                        </span>
                        <span className="font-mono text-xs text-muted-foreground">
                          {formatConfidence(edge.confidence)}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-xs text-muted-foreground">
                        {shortText(peer, 48)}
                      </div>
                      {(edge.sourceRef || edge.status !== "active") && (
                        <div className="mt-1 flex gap-1 text-xs text-muted-foreground">
                          {edge.status !== "active" && (
                            <span>{edge.status}</span>
                          )}
                          {edge.sourceRef && (
                            <span>{shortText(edge.sourceRef, 30)}</span>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Section>
      )}

      <Section icon={FilterIcon} title={controls.filters}>
        <RangeControl
          label={controls.confidence}
          min={0}
          max={1}
          step={0.05}
          value={minConfidence}
          format={(value) => `${Math.round(value * 100)}%`}
          onChange={onMinConfidenceChange}
        />
      </Section>

      <Section icon={TagsIcon} title={controls.groups}>
        <div className="grid gap-1.5">
          {entityGroups.slice(0, 8).map(([entityType, group]) => {
            const disabled = disabledTypes.has(entityType);
            return (
              <button
                key={entityType}
                type="button"
                onClick={() => onToggleType(entityType)}
                className={cn(
                  "flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors",
                  disabled
                    ? "text-muted-foreground hover:bg-background/80"
                    : "text-foreground/80 hover:bg-muted/70",
                )}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className="size-2.5 shrink-0 rounded-full"
                    style={{
                      background: disabled
                        ? "var(--muted-foreground)"
                        : group.color,
                    }}
                  />
                  <span className="truncate">{entityTypeLabel(entityType)}</span>
                </span>
                <span className="font-mono text-xs text-muted-foreground">
                  {group.count}
                </span>
              </button>
            );
          })}
        </div>
      </Section>

      <Section icon={EyeIcon} title={controls.display}>
        <div className="grid gap-2">
          {displayToggles.map(([key, label]) => (
            <label
              key={key}
              className="flex items-center justify-between gap-3 text-xs text-foreground/80"
            >
              <span>{label}</span>
              <Switch
                checked={displaySettings[key]}
                onCheckedChange={(checked) =>
                  onUpdateDisplaySettings({ [key]: checked })
                }
              />
            </label>
          ))}
          <RangeControl
            label={controls.nodeSize}
            min={0.65}
            max={1.7}
            step={0.05}
            value={displaySettings.nodeScale}
            onChange={(value) => onUpdateDisplaySettings({ nodeScale: value })}
          />
          <RangeControl
            label={controls.linkWidth}
            min={0.55}
            max={1.8}
            step={0.05}
            value={displaySettings.linkScale}
            onChange={(value) => onUpdateDisplaySettings({ linkScale: value })}
          />
        </div>
      </Section>

      <Section icon={ZapIcon} title={controls.forces}>
        <div className="grid gap-2">
          <RangeControl
            label={controls.linkDistance}
            min={90}
            max={260}
            step={5}
            value={displaySettings.linkDistance}
            format={(value) => `${Math.round(value)}`}
            onChange={(value) =>
              onUpdateDisplaySettings({ linkDistance: value })
            }
          />
          <RangeControl
            label={controls.spread}
            min={0.72}
            max={1.9}
            step={0.04}
            value={displaySettings.spread}
            onChange={(value) => onUpdateDisplaySettings({ spread: value })}
          />
        </div>
      </Section>

      <Button
        type="button"
        variant="outline"
        size="sm"
        className="h-8 w-full border-border-default bg-transparent text-xs text-foreground/80 hover:bg-muted hover:text-foreground"
        onClick={onResetCamera}
      >
        <SlidersHorizontalIcon className="mr-1.5 size-3.5" />
        {controls.fitGraph}
      </Button>
    </aside>
  );
}
