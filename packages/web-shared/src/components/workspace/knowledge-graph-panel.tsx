/* Implementation note. */

import {
  QueryClient,
  QueryClientContext,
  QueryClientProvider,
} from "@tanstack/react-query";
import { lazy, Suspense, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  BrainIcon,
  NetworkIcon,
  RefreshCwIcon,
  SearchIcon,
  XIcon,
} from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useGlobalControlPlaneAccess } from "@/core/auth/use-control-plane-access";
import { useI18n } from "@/core/i18n/hooks";
import { knowledgeMapCopy } from "@/core/i18n/locales/knowledge-map";
import { knowledgeWorkspaceCopy } from "@/core/i18n/locales/knowledge-workspace";
import { GlobalControlPlaneAccessError } from "@/core/observability/api";
import {
  useKnowledgeGraph,
  type KGEntity,
  type KGRelationship,
} from "@/core/storage/use-knowledge-graph";
import { serviceErrorMessage } from "@/core/utils/service-error";
import { BrandLoadingPanel } from "@/components/brand/brand-progress";
import {
  entityTypeStyle,
  FOCUS_TOKEN,
  tokenVar,
  type EntityShape,
} from "./knowledge-graph-style";

const LazyKnowledgeGraphView = lazy(() =>
  import("./knowledge-graph-view").then((m) => ({
    default: m.KnowledgeGraphView,
  })),
);

export function KnowledgeGraphPanel() {
  const existingClient = useContext(QueryClientContext);
  const [fallbackClient] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } }),
  );
  if (!existingClient) {
    return (
      <QueryClientProvider client={fallbackClient}>
        <KnowledgeGraphPanelInner />
      </QueryClientProvider>
    );
  }
  return <KnowledgeGraphPanelInner />;
}

function KnowledgeGraphPanelInner() {
  const { t, locale } = useI18n();
  const copy = knowledgeMapCopy(locale);
  const wsCopy = knowledgeWorkspaceCopy(locale).knowledge;
  // With the cross-tenant scope the panel shows everyone's graph; any other
  // account reads its own tenant/owner partition (AI-29).
  const globalView = useGlobalControlPlaneAccess();
  const [searchQuery, setSearchQuery] = useState("");
  const [viewMode, setViewMode] = useState<"map" | "graph" | "list">("map");

  const graphQuery = useKnowledgeGraph(globalView);
  const entities = useMemo(
    () => graphQuery.data?.entities ?? [],
    [graphQuery.data?.entities],
  );
  const relationships = useMemo(
    () => graphQuery.data?.relationships ?? [],
    [graphQuery.data?.relationships],
  );
  const stats = graphQuery.data?.stats ?? null;
  const loading = graphQuery.isLoading;
  const loadError = graphQuery.error
    ? graphQuery.error instanceof GlobalControlPlaneAccessError
      ? t.observabilityPage.crossTenantAdminRequired
      : serviceErrorMessage(graphQuery.error)
    : null;

  const toastedErrorRef = useRef<unknown>(null);
  useEffect(() => {
    if (
      graphQuery.error &&
      graphQuery.error !== toastedErrorRef.current &&
      !(graphQuery.error instanceof GlobalControlPlaneAccessError)
    ) {
      toastedErrorRef.current = graphQuery.error;
      toast.error(serviceErrorMessage(graphQuery.error));
    }
  }, [graphQuery.error]);

  const loadData = () => graphQuery.refetch();

  const trimmedSearchQuery = searchQuery.trim();
  const filteredEntities = useMemo(() => {
    const q = trimmedSearchQuery.toLowerCase();
    if (!q) return entities;
    return entities.filter(
      (entity) =>
        entity.name.toLowerCase().includes(q) ||
        entity.description.toLowerCase().includes(q) ||
        entity.entity_type.toLowerCase().includes(q),
    );
  }, [entities, trimmedSearchQuery]);

  if (loading) {
    return (
      <BrandLoadingPanel
        label={t.common?.loading ?? (locale.startsWith("zh") ? "加载中…" : "Loading...")}
        hideLabel
        className="h-64 min-h-0"
      />
    );
  }

  if (loadError) {
    return (
      <div
        className="flex min-h-48 flex-col items-center justify-center gap-3 rounded-lg border border-border-default/70 px-6 py-10 text-center"
        role="status"
      >
        <BrainIcon className="size-5 text-muted-foreground" />
        <p className="max-w-lg text-sm text-muted-foreground">{loadError}</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void loadData()}
        >
          <RefreshCwIcon className="mr-1.5 size-3.5" />
          {t.knowledgeGraph.refresh}
        </Button>
      </div>
    );
  }

  // Empty state · KG booted fresh with zero entities. Without this
  // the page renders 3 zero-count cards + an empty list · no hint
  // that the extractor hasn't had source material yet.
  if (entities.length === 0 && relationships.length === 0 && !searchQuery) {
    return (
      <div className="flex min-h-48 flex-col items-center justify-center gap-3 px-4 py-10 text-center">
        <div className="rounded-lg bg-muted p-3 text-muted-foreground">
          <BrainIcon className="h-5 w-5" />
        </div>
        <div className="space-y-1">
          <div className="font-medium">
            {t.knowledgeGraph?.emptyStateTitle ?? copy.noRelations}
          </div>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Button asChild size="sm">
            <Link to="/workspace/realtime/new">
              {t.knowledgeGraph?.startTask ??
                (locale.startsWith("zh") ? "开始任务" : "Start task")}
            </Link>
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadData()}
          >
            <RefreshCwIcon className="mr-1.5 h-3.5 w-3.5" />
            {t.knowledgeGraph.refresh}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Implementation note. */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setViewMode("map")}
          className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${viewMode === "map" ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted"}`}
        >
          <NetworkIcon className="mr-1 inline size-3.5" />
          {copy.mapView}
        </button>
        <button
          type="button"
          onClick={() => setViewMode("graph")}
          className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${viewMode === "graph" ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted"}`}
        >
          <NetworkIcon className="mr-1 inline size-3.5" />
          {t.knowledgePanel.graphView}
        </button>
        <button
          type="button"
          onClick={() => setViewMode("list")}
          className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${viewMode === "list" ? "bg-foreground text-background" : "text-muted-foreground hover:bg-muted"}`}
        >
          <BrainIcon className="mr-1 inline size-3.5" />
          {t.knowledgePanel.listView}
        </button>
        {stats ? (
          <div className="hidden items-center gap-1.5 text-micro text-muted-foreground sm:flex">
            <Badge variant="outline" className="h-5 px-2 font-normal">
              {wsCopy.entityCount(stats.total_entities)}
            </Badge>
            <Badge variant="outline" className="h-5 px-2 font-normal">
              {wsCopy.relationshipCount(stats.total_relationships)}
            </Badge>
          </div>
        ) : null}
        {viewMode !== "graph" && (
          <div className="relative order-last w-full sm:order-none sm:ml-auto sm:w-52">
            <SearchIcon className="absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input
              aria-label={copy.findNodeLabel}
              placeholder={copy.findNode}
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              className="h-7 rounded-md pl-8 pr-7 text-xs"
            />
            {searchQuery ? (
              <button
                type="button"
                aria-label={wsCopy.clearSearch}
                onClick={() => setSearchQuery("")}
                className="absolute right-1.5 top-1/2 grid size-5 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:text-foreground"
              >
                <XIcon className="size-3" />
              </button>
            ) : null}
          </div>
        )}
        <Button
          variant="ghost"
          size="icon"
          className="size-7"
          onClick={() => void loadData()}
          aria-label={t.knowledgeGraph.refresh}
        >
          <RefreshCwIcon
            className={`size-3.5 ${graphQuery.isFetching ? "animate-spin" : ""}`}
          />
        </Button>
      </div>

      {viewMode === "map" ? (
        <KnowledgeRelationMap
          entities={entities}
          relationships={relationships}
          searchQuery={searchQuery}
        />
      ) : viewMode === "graph" ? (
        <Suspense
          fallback={
            <BrandLoadingPanel
              label={
                t.common?.loading ??
                (locale.startsWith("zh") ? "加载中…" : "Loading...")
              }
              hideLabel
              className="h-64 min-h-0"
            />
          }
        >
          <LazyKnowledgeGraphView />
        </Suspense>
      ) : (
        <>
          {/* Implementation note. */}
          {stats && (
            <div className="grid gap-2 sm:grid-cols-3">
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground">
                    {t.knowledgeGraph.totalEntities}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">
                    {stats.total_entities}
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground">
                    {t.knowledgeGraph.totalRelationships}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">
                    {stats.total_relationships}
                  </div>
                </CardContent>
              </Card>
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-medium text-muted-foreground">
                    {t.knowledgeGraph.entityTypesCount}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold">
                    {Object.keys(stats.entity_types).length}
                  </div>
                </CardContent>
              </Card>
            </div>
          )}

          {/* Implementation note. */}
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>
              {trimmedSearchQuery
                ? t.knowledgeGraph.foundEntities(
                    filteredEntities.length,
                    entities.length,
                  )
                : t.knowledgeGraph.totalEntitiesCount(entities.length)}
            </span>
            {trimmedSearchQuery && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => setSearchQuery("")}
              >
                {t.knowledgeGraph.clearSearch}
              </Button>
            )}
          </div>

          {/* Implementation note. */}
          {filteredEntities.length > 0 ? (
            <div className="grid gap-2 md:grid-cols-2 lg:grid-cols-3">
              {filteredEntities.map((entity) => (
                <Card key={entity.id}>
                  <CardHeader className="p-3 pb-2">
                    <div className="flex items-center gap-2">
                      <BrainIcon className="h-4 w-4 text-primary" />
                      <CardTitle className="text-base">{entity.name}</CardTitle>
                    </div>
                    <Badge variant="secondary">{entity.entity_type}</Badge>
                  </CardHeader>
                  <CardContent className="p-3 pt-0">
                    <p className="text-sm text-muted-foreground line-clamp-3">
                      {entity.description}
                    </p>
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-border-default bg-muted/20 px-4 py-10 text-center">
              <SearchIcon className="mx-auto mb-2 size-5 text-muted-foreground" />
              <div className="text-sm font-medium">
                {t.knowledgeGraph.noMatchingEntities}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                {t.knowledgeGraph.noMatchingEntitiesHint}
              </p>
            </div>
          )}

          {/* Implementation note. */}
          <section>
            <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold">
              <NetworkIcon className="h-5 w-5 text-primary" />
              {t.knowledgeGraph.relationshipsHeader}
            </h3>
            <div className="space-y-2">
              {relationships.slice(0, 20).map((rel) => (
                <div
                  key={rel.id}
                  className="flex items-center gap-2 rounded-md border p-2.5"
                >
                  <span className="font-medium">{rel.source_name}</span>
                  <Badge variant="outline">{rel.relationship_type}</Badge>
                  <span className="font-medium">{rel.target_name}</span>
                </div>
              ))}
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function EntityShapeMark({
  shape,
  radius,
  fill,
  stroke,
  strokeWidth,
}: {
  shape: EntityShape;
  radius: number;
  fill: string;
  stroke: string;
  strokeWidth: number;
}) {
  const style = { fill, stroke };
  switch (shape) {
    case "square": {
      const side = radius * 1.7;
      return (
        <rect
          data-entity-mark=""
          x={-side / 2}
          y={-side / 2}
          width={side}
          height={side}
          rx={2}
          style={style}
          strokeWidth={strokeWidth}
        />
      );
    }
    case "diamond": {
      const d = radius * 1.25;
      return (
        <polygon
          data-entity-mark=""
          points={`0,${-d} ${d},0 0,${d} ${-d},0`}
          style={style}
          strokeWidth={strokeWidth}
        />
      );
    }
    case "triangle": {
      const r = radius * 1.2;
      const h = r * Math.sin(Math.PI / 6);
      const w = r * Math.cos(Math.PI / 6);
      return (
        <polygon
          data-entity-mark=""
          points={`0,${-r} ${w},${h} ${-w},${h}`}
          style={style}
          strokeWidth={strokeWidth}
        />
      );
    }
    case "hexagon": {
      const r = radius * 1.15;
      const points = Array.from({ length: 6 }, (_, i) => {
        const angle = (Math.PI / 3) * i - Math.PI / 6;
        return `${(Math.cos(angle) * r).toFixed(2)},${(Math.sin(angle) * r).toFixed(2)}`;
      }).join(" ");
      return (
        <polygon
          data-entity-mark=""
          points={points}
          style={style}
          strokeWidth={strokeWidth}
        />
      );
    }
    case "circle":
    default:
      return (
        <circle
          data-entity-mark=""
          r={radius}
          style={style}
          strokeWidth={strokeWidth}
        />
      );
  }
}

function KnowledgeRelationMap({
  entities,
  relationships,
  searchQuery,
}: {
  entities: KGEntity[];
  relationships: KGRelationship[];
  searchQuery: string;
}) {
  const { t, locale } = useI18n();
  const copy = knowledgeMapCopy(locale);
  const entityTypeNames: Record<string, string> = t.knowledgePanel.entityTypes;
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [localDepth, setLocalDepth] = useState<0 | 1 | 2>(0);
  const [hideOrphans, setHideOrphans] = useState(true);
  const [showArrows, setShowArrows] = useState(false);
  const [entityType, setEntityType] = useState("all");
  const degree = new Map<string, number>();
  relationships.forEach((relationship) => {
    degree.set(
      relationship.source_name,
      (degree.get(relationship.source_name) ?? 0) + 1,
    );
    degree.set(
      relationship.target_name,
      (degree.get(relationship.target_name) ?? 0) + 1,
    );
  });
  const entityTypes = [
    ...new Set(entities.map((node) => node.entity_type).filter(Boolean)),
  ].sort();
  const rankedNodes = [...entities]
    .filter((node) => entityType === "all" || node.entity_type === entityType)
    .filter((node) => !hideOrphans || (degree.get(node.name) ?? 0) > 0)
    .sort((a, b) => (degree.get(b.name) ?? 0) - (degree.get(a.name) ?? 0))
    .slice(0, 30);
  const normalizedSearchQuery = searchQuery.trim().toLowerCase();
  const searchMatchId = normalizedSearchQuery
    ? rankedNodes.find(
        (node) =>
          node.name.toLowerCase().includes(normalizedSearchQuery) ||
          node.description.toLowerCase().includes(normalizedSearchQuery),
      )?.id
    : undefined;
  useEffect(() => {
    if (!normalizedSearchQuery) {
      setLocalDepth(0);
      return;
    }
    if (searchMatchId) {
      setSelectedNodeId(searchMatchId);
      setLocalDepth(1);
    }
  }, [normalizedSearchQuery, searchMatchId]);
  const selectedNode =
    rankedNodes.find((node) => node.id === selectedNodeId) ?? rankedNodes[0];
  const visibleNames = new Set<string>();
  if (localDepth > 0 && selectedNode) {
    visibleNames.add(selectedNode.name);
    let frontier = new Set([selectedNode.name]);
    for (let depth = 0; depth < localDepth; depth += 1) {
      const next = new Set<string>();
      relationships.forEach((relationship) => {
        if (frontier.has(relationship.source_name))
          next.add(relationship.target_name);
        if (frontier.has(relationship.target_name))
          next.add(relationship.source_name);
      });
      next.forEach((name) => visibleNames.add(name));
      frontier = next;
    }
  }
  const localNodes = rankedNodes.filter((node) => visibleNames.has(node.name));
  const nodes =
    localDepth === 0 || !selectedNode
      ? rankedNodes
      : [
          selectedNode,
          ...localNodes.filter((node) => node.id !== selectedNode.id),
        ];
  const nodePositions = nodes.map((node, index) => {
    if (index === 0) return { node, point: { x: 500, y: 280 }, rank: index };
    const ring = index <= 8 ? 1 : index <= 20 ? 2 : 3;
    const ringStart = ring === 1 ? 1 : ring === 2 ? 9 : 21;
    const ringCount =
      ring === 1
        ? Math.min(8, nodes.length - 1)
        : ring === 2
          ? Math.min(12, Math.max(0, nodes.length - 9))
          : Math.max(1, nodes.length - 21);
    const angle =
      ((index - ringStart) / Math.max(ringCount, 1)) * Math.PI * 2 -
      Math.PI / 2;
    const radius = ring === 1 ? 118 : ring === 2 ? 218 : 300;
    return {
      node,
      point: {
        x: 500 + Math.cos(angle) * radius,
        y: 280 + Math.sin(angle) * radius * 0.72,
      },
      rank: index,
    };
  });
  const positions = new Map(
    nodePositions.flatMap(({ node, point }) => [
      [node.id, point],
      [node.name, point],
    ]),
  );
  const visibleRelationships = relationships
    .filter(
      (relationship) =>
        positions.has(relationship.source_name) &&
        positions.has(relationship.target_name),
    )
    .slice(0, 90);
  const activeNode =
    rankedNodes.find((node) => node.id === hoveredNodeId) ?? selectedNode;
  const activeNeighbors = new Set<string>();
  if (activeNode) {
    relationships.forEach((relationship) => {
      if (relationship.source_name === activeNode.name)
        activeNeighbors.add(relationship.target_name);
      if (relationship.target_name === activeNode.name)
        activeNeighbors.add(relationship.source_name);
    });
  }
  const labelFor = (name: string) =>
    (name.replace(/^https?:\/\//, "").split("/")[0] ?? name).slice(0, 14);
  const typeLabelFor = (type: string) => entityTypeNames[type] ?? type;
  const legendTypes = [
    ...new Set(nodes.map((node) => node.entity_type).filter(Boolean)),
  ];
  return (
    <div
      data-knowledge-relation-map=""
      className="relative overflow-hidden rounded-md border border-border bg-[var(--echo-surface-sunken)]"
    >
      <div className="absolute left-3 right-3 top-3 z-10 flex flex-wrap items-center justify-end gap-1 rounded-md sm:left-auto border border-border bg-popover/85 p-1 text-mini text-muted-foreground backdrop-blur-md">
        <select
          aria-label={copy.filterByType}
          value={entityType}
          onChange={(event) => setEntityType(event.target.value)}
          className="h-6 max-w-28 rounded border-0 bg-muted px-1.5 text-mini text-foreground outline-none"
        >
          <option value="all">{copy.allTypes}</option>
          {entityTypes.map((type) => (
            <option key={type} value={type}>
              {typeLabelFor(type)}
            </option>
          ))}
        </select>
        <span className="mx-0.5 h-4 w-px bg-border" />
        {(
          [
            [0, copy.depthGlobal],
            [1, copy.depthLocal(1)],
            [2, copy.depthLocal(2)],
          ] as const
        ).map(([depth, label]) => (
          <button
            key={depth}
            type="button"
            onClick={() => setLocalDepth(depth)}
            className={`whitespace-nowrap rounded px-2 py-1 transition-colors ${localDepth === depth ? "bg-foreground text-background" : "hover:bg-muted hover:text-foreground"}`}
          >
            {label}
          </button>
        ))}
        <span className="mx-0.5 h-4 w-px bg-border" />
        <button
          type="button"
          aria-pressed={hideOrphans}
          onClick={() => setHideOrphans((value) => !value)}
          className={`whitespace-nowrap rounded px-2 py-1 transition-colors ${hideOrphans ? "bg-muted text-foreground" : "hover:bg-muted hover:text-foreground"}`}
        >
          {copy.hideOrphans}
        </button>
        <button
          type="button"
          aria-pressed={showArrows}
          onClick={() => setShowArrows((value) => !value)}
          className={`whitespace-nowrap rounded px-2 py-1 transition-colors ${showArrows ? "bg-muted text-foreground" : "hover:bg-muted hover:text-foreground"}`}
        >
          {copy.showDirection}
        </button>
      </div>
      {nodes.length === 0 ? (
        <div className="flex h-72 items-center justify-center text-sm text-muted-foreground">
          {copy.noRelations}
        </div>
      ) : (
        <svg
          viewBox="0 0 1000 560"
          className="h-[min(62vh,560px)] w-full"
          role="img"
          aria-label={copy.mapLabel}
        >
          <defs>
            <radialGradient id="knowledge-map-glow" cx="50%" cy="50%">
              <stop
                offset="0%"
                style={{ stopColor: "var(--echo-core)" }}
                stopOpacity=".1"
              />
              <stop
                offset="100%"
                style={{ stopColor: "var(--echo-core)" }}
                stopOpacity="0"
              />
            </radialGradient>
            <filter
              id="knowledge-map-shadow"
              x="-80%"
              y="-80%"
              width="260%"
              height="260%"
            >
              <feGaussianBlur stdDeviation="3" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <marker
              id="knowledge-map-arrow"
              viewBox="0 0 10 10"
              refX="8"
              refY="5"
              markerWidth="5"
              markerHeight="5"
              orient="auto-start-reverse"
            >
              <path
                d="M 0 0 L 10 5 L 0 10 z"
                style={{ fill: "var(--echo-ink-muted)" }}
                fillOpacity=".7"
              />
            </marker>
          </defs>
          <rect width="1000" height="560" fill="url(#knowledge-map-glow)" />
          <circle
            cx="500"
            cy="280"
            r="72"
            style={{ fill: "var(--echo-core)" }}
            fillOpacity=".035"
          />
          <circle
            cx="500"
            cy="280"
            r="118"
            fill="none"
            style={{ stroke: "var(--echo-ink-muted)" }}
            strokeOpacity=".16"
          />
          <circle
            cx="500"
            cy="280"
            r="218"
            fill="none"
            style={{ stroke: "var(--echo-ink-muted)" }}
            strokeOpacity=".1"
          />
          <g fill="none" strokeWidth="1.2">
            {visibleRelationships.map((relationship) => {
              const source = positions.get(relationship.source_name);
              const target = positions.get(relationship.target_name);
              if (!source || !target) return null;
              const midX = (source.x + target.x) / 2;
              const midY = (source.y + target.y) / 2 - 18;
              const related =
                !activeNode ||
                relationship.source_name === activeNode.name ||
                relationship.target_name === activeNode.name;
              const touchesFocus = Boolean(
                activeNode &&
                  (relationship.source_name === activeNode.name ||
                    relationship.target_name === activeNode.name),
              );
              return (
                <path
                  key={relationship.id}
                  d={`M ${source.x} ${source.y} Q ${midX} ${midY} ${target.x} ${target.y}`}
                  style={{
                    stroke: touchesFocus
                      ? tokenVar(FOCUS_TOKEN)
                      : tokenVar("ink-faint"),
                  }}
                  strokeOpacity={related ? 0.68 : 0.18}
                  strokeWidth={touchesFocus ? 1.8 : 1}
                  markerEnd={
                    showArrows ? "url(#knowledge-map-arrow)" : undefined
                  }
                />
              );
            })}
          </g>
          {nodePositions.map(({ node, point, rank }) => {
            const style = entityTypeStyle(node.entity_type);
            const nodeDegree = degree.get(node.name) ?? 0;
            const radius =
              rank === 0 ? 12 : Math.min(8, 4.5 + nodeDegree * 0.7);
            const selected = selectedNode?.id === node.id;
            const active = activeNode?.id === node.id;
            const nodeFill = active
              ? tokenVar(FOCUS_TOKEN)
              : tokenVar(style.tone);
            const connected =
              !activeNode || active || activeNeighbors.has(node.name);
            const showLabel = rank === 0 || selected || active;
            return (
              <g
                key={node.id}
                data-entity-type={node.entity_type || "other"}
                data-entity-shape={style.shape}
                data-focus={active ? "true" : undefined}
                transform={`translate(${point.x} ${point.y})`}
                filter="url(#knowledge-map-shadow)"
                opacity={connected ? 1 : 0.28}
                className="group cursor-pointer transition-opacity"
                onMouseEnter={() => setHoveredNodeId(node.id)}
                onMouseLeave={() => setHoveredNodeId(null)}
                onClick={() => setSelectedNodeId(node.id)}
              >
                <circle
                  r={radius * 2.7}
                  style={{ fill: nodeFill }}
                  fillOpacity={active ? ".16" : ".07"}
                />
                <EntityShapeMark
                  shape={style.shape}
                  radius={radius}
                  fill={nodeFill}
                  stroke={active ? tokenVar(FOCUS_TOKEN) : nodeFill}
                  strokeWidth={active ? 2 : 0}
                />
                <rect
                  x="-56"
                  y={-radius - 28}
                  width="112"
                  height="20"
                  rx="10"
                  style={{ fill: "var(--echo-surface-raised)" }}
                  fillOpacity={showLabel ? ".9" : ".2"}
                  className={
                    showLabel
                      ? "opacity-100"
                      : "opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                  }
                />
                <text
                  y={-radius - 14}
                  textAnchor="middle"
                  style={{ fill: "var(--echo-ink)" }}
                  fontSize={rank === 0 ? "13" : "11"}
                  fontWeight="600"
                  className={
                    showLabel
                      ? "opacity-100"
                      : "opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                  }
                >
                  {labelFor(node.name)}
                </text>
              </g>
            );
          })}
        </svg>
      )}
      {legendTypes.length > 0 && (
        <ul
          role="list"
          aria-label={locale.startsWith("zh") ? "实体类型图例" : "Entity type legend"}
          className="absolute bottom-3 right-3 flex flex-wrap items-center gap-2 rounded-md border border-border bg-popover/90 px-2.5 py-1.5 text-mini text-muted-foreground backdrop-blur-md"
        >
          {legendTypes.map((type) => {
            const style = entityTypeStyle(type);
            const Icon = style.icon;
            return (
              <li key={type} className="inline-flex items-center gap-1">
                <Icon
                  className="size-3"
                  style={{ color: tokenVar(style.tone) }}
                />
                <span>{typeLabelFor(type)}</span>
              </li>
            );
          })}
        </ul>
      )}
      {selectedNode && (
        <div className="absolute bottom-3 left-3 max-w-[var(--text-truncate-2xl)] rounded-md border border-border bg-popover/90 px-3 py-2 text-foreground backdrop-blur-md">
          <div className="truncate text-xs font-semibold">
            {labelFor(selectedNode.name)}
          </div>
          <div className="mt-1 text-mini text-muted-foreground">
            {typeLabelFor(selectedNode.entity_type)} ·{" "}
            {copy.relationCount(degree.get(selectedNode.name) ?? 0)}
          </div>
          {selectedNode.description && (
            <div className="mt-1 line-clamp-2 text-mini leading-4 text-muted-foreground">
              {selectedNode.description}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
