import {
  NetworkIcon,
  RefreshCwIcon,
  SearchIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

import { BrandProgressLine } from "@/components/brand/brand-progress";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { untypedApi } from "@/core/api/request";
import { useGlobalControlPlaneAccess } from "@/core/auth/use-control-plane-access";
import { useI18n } from "@/core/i18n/hooks";
import { knowledgeMapCopy } from "@/core/i18n/locales/knowledge-map";
import { scopedControlPlaneUrl } from "@/core/observability/api";
import { swallow } from "@/core/utils/log";
import { resolveCategoricalRamp } from "@/lib/categorical-palette";

import { KnowledgeGraphControlsSidebar } from "./knowledge-graph-controls";
import {
  colorForEntityType,
  DEFAULT_DISPLAY_SETTINGS,
  initialSpherePosition,
  materializeGraph,
  sceneColors,
  type ApiEdge,
  type ApiGraphResponse,
  type ApiNode,
  type DisplayToggleKey,
  type GraphDisplaySettings,
  type GraphEdgeRecord,
  type GraphNodeRecord,
} from "./knowledge-graph-layout";
import {
  disposeObject,
  makeGlowTexture,
  makeStarField,
  populateGraphGroup,
} from "./knowledge-graph-three";

function KnowledgeGraph3DContent() {
  const { t, locale } = useI18n();
  // Everyone's graph with the cross-tenant scope, otherwise the caller's own.
  const globalView = useGlobalControlPlaneAccess();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const graphGroupRef = useRef<THREE.Group | null>(null);
  const starFieldRef = useRef<THREE.Points | null>(null);
  const nodeMeshesRef = useRef<Map<string, THREE.Object3D>>(new Map());
  const raycasterRef = useRef(new THREE.Raycaster());
  const pointerRef = useRef(new THREE.Vector2());
  const positionsRef = useRef<Map<string, THREE.Vector3>>(new Map());
  const hoverIdRef = useRef<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  const displaySettingsRef = useRef(DEFAULT_DISPLAY_SETTINGS);
  const [baseNodes, setBaseNodes] = useState<GraphNodeRecord[]>([]);
  const [baseEdges, setBaseEdges] = useState<GraphEdgeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [webglFailed, setWebglFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [minConfidence, setMinConfidence] = useState(0);
  const [disabledTypes, setDisabledTypes] = useState<Set<string>>(new Set());
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(true);
  const [displaySettings, setDisplaySettings] = useState(
    DEFAULT_DISPLAY_SETTINGS,
  );
  const expandedRef = useRef<Set<string>>(new Set());
  const glowTextureRef = useRef<THREE.CanvasTexture | null>(null);

  useEffect(() => {
    displaySettingsRef.current = displaySettings;
  }, [displaySettings]);

  useEffect(() => {
    hoverIdRef.current = hoverId;
  }, [hoverId]);

  useEffect(() => {
    selectedIdRef.current = selectedId;
  }, [selectedId]);

  const controls = t.knowledgePanel.controls;
  const displayToggles = useMemo(
    () =>
      [
        ["showLabels", controls.labels],
        ["showLinks", controls.links],
        ["showStars", controls.stars],
        ["autoRotate", controls.autoRotate],
      ] satisfies Array<[DisplayToggleKey, string]>,
    [controls],
  );

  const filters = useMemo(
    () => ({ search, minConfidence, disabledTypes }),
    [search, minConfidence, disabledTypes],
  );

  const renderedGraph = useMemo(() => {
    const graph = materializeGraph(
      baseNodes,
      baseEdges,
      displaySettings,
      filters,
      positionsRef.current,
    );
    positionsRef.current = new Map(
      graph.nodes.map((node) => [node.id, node.position.clone()]),
    );
    return graph;
  }, [baseNodes, baseEdges, displaySettings, filters]);

  const entityGroups = useMemo(() => {
    const groups = new Map<string, { count: number; color: string }>();
    for (const node of baseNodes) {
      const current = groups.get(node.entityType) ?? {
        count: 0,
        color: node.color,
      };
      current.count += 1;
      groups.set(node.entityType, current);
    }
    return [...groups.entries()].sort((a, b) => b[1].count - a[1].count);
  }, [baseNodes]);

  const baseNodeById = useMemo(
    () => new Map(baseNodes.map((node) => [node.id, node])),
    [baseNodes],
  );

  const focusNodeId = hoverId ?? selectedId;
  const focusNode = focusNodeId
    ? (baseNodeById.get(focusNodeId) ?? null)
    : null;
  const focusEdges = useMemo(() => {
    if (!focusNodeId) return [];
    return baseEdges
      .filter(
        (edge) => edge.source === focusNodeId || edge.target === focusNodeId,
      )
      .sort((a, b) => {
        if (b.confidence !== a.confidence) return b.confidence - a.confidence;
        return (b.timestamp || "").localeCompare(a.timestamp || "");
      })
      .slice(0, 6);
  }, [baseEdges, focusNodeId]);

  const entityTypeLabel = useCallback(
    (entityType: string) => {
      const known = entityType as keyof typeof t.knowledgePanel.entityTypes;
      return t.knowledgePanel.entityTypes[known] ?? entityType;
    },
    [t],
  );

  const loadGraph = useCallback(async () => {
    setLoading(true);
    try {
      const data = await untypedApi.get<ApiGraphResponse>(
        scopedControlPlaneUrl("/api/knowledge/graph?limit=260", globalView),
        { reason: "Fetch knowledge graph", baseUrl: "" },
      );
      const entities = (data.entities ?? []).slice(0, 220);
      const relationships = data.relationships ?? [];

      positionsRef.current = new Map();
      expandedRef.current.clear();
      const ramp = resolveCategoricalRamp(containerRef.current);
      setBaseNodes(
        entities.map((entity) => ({
          id: entity.id,
          label: entity.name,
          fullName: entity.full_name || entity.id,
          entityType: entity.entity_type || "other",
          roles: entity.roles ?? [entity.entity_type || "other"],
          backendDegree: entity.degree ?? 0,
          inDegree: entity.in_degree ?? 0,
          outDegree: entity.out_degree ?? 0,
          confidenceAvg: entity.confidence_avg ?? null,
          sources: entity.sources ?? [],
          firstSeen: entity.first_seen ?? null,
          lastSeen: entity.last_seen ?? null,
          color: colorForEntityType(ramp, entity.entity_type),
        })),
      );
      setBaseEdges(
        relationships.map((relationship) => ({
          id: relationship.id,
          tripleId: relationship.triple_id || relationship.id,
          source: relationship.source_name,
          target: relationship.target_name,
          label: relationship.relationship_type,
          confidence: relationship.confidence ?? 0.55,
          status: relationship.status || "active",
          sourceRef: relationship.source_ref || "",
          timestamp: relationship.ts ?? null,
        })),
      );
    } catch (error) {
      swallow(error);
    } finally {
      setLoading(false);
    }
  }, [globalView]);

  const expandNode = useCallback(
    async (nodeId: string) => {
      setSelectedId(nodeId);
      if (expandedRef.current.has(nodeId)) return;
      expandedRef.current.add(nodeId);
      try {
        const data = await untypedApi.get<{
          nodes: ApiNode[];
          edges: ApiEdge[];
        }>(
          scopedControlPlaneUrl(
            `/api/knowledge/neighbors?entity=${encodeURIComponent(nodeId)}&hops=1&limit=48`,
            globalView,
          ),
          { reason: "Fetch knowledge graph node neighbors", baseUrl: "" },
        );
        const anchor =
          positionsRef.current.get(nodeId)?.clone() ?? new THREE.Vector3();
        const ramp = resolveCategoricalRamp(containerRef.current);
        setBaseNodes((previous) => {
          const existing = new Set(previous.map((node) => node.id));
          const additions = data.nodes
            .filter((node) => !existing.has(node.id))
            .map((node, index) => {
              const position = anchor
                .clone()
                .add(
                  initialSpherePosition(
                    `${nodeId}:${node.id}`,
                    index,
                    data.nodes.length,
                    displaySettingsRef.current,
                  ).multiplyScalar(0.28),
                );
              positionsRef.current.set(node.id, position);
              return {
                id: node.id,
                label: node.label,
                fullName: node.full_name || node.id,
                entityType: node.entity_type || "neighbor",
                roles: [node.entity_type || "neighbor"],
                backendDegree: 0,
                inDegree: 0,
                outDegree: 0,
                confidenceAvg: null,
                sources: [],
                firstSeen: null,
                lastSeen: null,
                color: colorForEntityType(ramp, node.entity_type || "neighbor"),
              };
            });
          return [...previous, ...additions];
        });
        setBaseEdges((previous) => {
          const existing = new Set(previous.map((edge) => edge.id));
          const additions = data.edges
            .filter((edge) => !existing.has(edge.id))
            .map((edge) => ({
              id: edge.id,
              tripleId: edge.triple_id || edge.id,
              source: edge.source,
              target: edge.target,
              label: edge.label,
              confidence: edge.confidence ?? 0.55,
              status: edge.status || "active",
              sourceRef: edge.source_ref || "",
              timestamp: edge.ts ?? null,
            }));
          return [...previous, ...additions];
        });
      } catch (error) {
        swallow(error);
      }
    },
    [globalView],
  );

  useEffect(() => {
    void loadGraph();
  }, [loadGraph]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch (error) {
      swallow(error);
      setWebglFailed(true);
      return;
    }

    const colors = sceneColors(container);
    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(new THREE.Color(colors.ground), 0.00042);
    const camera = new THREE.PerspectiveCamera(48, 1, 1, 5000);
    camera.position.set(0, 160, 880);
    renderer.setClearColor(colors.ground, 1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Cap supersampling so large Retina canvases do not multiply GPU work.
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.domElement.dataset.knowledgeGraph3d = "true";
    renderer.domElement.className =
      "h-full w-full cursor-grab active:cursor-grabbing";
    container.appendChild(renderer.domElement);

    const controls3d = new OrbitControls(camera, renderer.domElement);
    controls3d.enableDamping = true;
    controls3d.dampingFactor = 0.065;
    controls3d.rotateSpeed = 0.42;
    controls3d.zoomSpeed = 0.72;
    controls3d.panSpeed = 0.62;
    controls3d.minDistance = 180;
    controls3d.maxDistance = 1900;
    controls3d.enablePan = true;
    controls3d.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };
    controls3d.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };

    const graphGroup = new THREE.Group();
    scene.add(graphGroup);
    const ambient = new THREE.AmbientLight(0xe6edf3, 0.95);
    const coreLight = new THREE.PointLight(colors.activeLink, 420, 2400, 1.45);
    coreLight.position.set(0, 120, 420);
    scene.add(ambient, coreLight);

    const starField = makeStarField(1200);
    scene.add(starField);
    glowTextureRef.current = makeGlowTexture();

    sceneRef.current = scene;
    cameraRef.current = camera;
    rendererRef.current = renderer;
    controlsRef.current = controls3d;
    graphGroupRef.current = graphGroup;
    starFieldRef.current = starField;

    const resize = () => {
      const rect = container.getBoundingClientRect();
      const width = Math.max(320, Math.floor(rect.width));
      const height = Math.max(360, Math.floor(rect.height));
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);

    const setHover = (next: string | null) => {
      if (hoverIdRef.current === next) return;
      hoverIdRef.current = next;
      setHoverId(next);
    };

    let hoverFrame = 0;
    let pendingPointer: { x: number; y: number } | null = null;
    const resolveHover = () => {
      hoverFrame = 0;
      if (!pendingPointer) return;
      const nextPointer = pendingPointer;
      pendingPointer = null;
      pointerRef.current.x = nextPointer.x;
      pointerRef.current.y = nextPointer.y;
      raycasterRef.current.setFromCamera(pointerRef.current, camera);
      const hits = raycasterRef.current.intersectObjects(
        [...nodeMeshesRef.current.values()],
        true,
      );
      const hit = hits.find((item) => item.object.userData.nodeId);
      setHover((hit?.object.userData.nodeId as string | undefined) ?? null);
    };
    const handlePointerMove = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pendingPointer = {
        x: ((event.clientX - rect.left) / rect.width) * 2 - 1,
        y: -((event.clientY - rect.top) / rect.height) * 2 + 1,
      };
      if (!hoverFrame) hoverFrame = window.requestAnimationFrame(resolveHover);
    };

    const handlePointerLeave = () => setHover(null);
    const handleClick = () => {
      const nodeId = hoverIdRef.current;
      if (nodeId) void expandNode(nodeId);
    };

    renderer.domElement.addEventListener("pointermove", handlePointerMove);
    renderer.domElement.addEventListener("pointerleave", handlePointerLeave);
    renderer.domElement.addEventListener("click", handleClick);

    let animationFrame = 0;
    const animate = () => {
      animationFrame = window.requestAnimationFrame(animate);
      if (document.hidden) return;
      if (displaySettingsRef.current.autoRotate) {
        graphGroup.rotation.y += 0.0017;
        graphGroup.rotation.x = Math.sin(performance.now() / 9000) * 0.035;
      }
      starField.rotation.y += 0.00022;
      controls3d.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      window.cancelAnimationFrame(animationFrame);
      if (hoverFrame) window.cancelAnimationFrame(hoverFrame);
      observer.disconnect();
      renderer.domElement.removeEventListener("pointermove", handlePointerMove);
      renderer.domElement.removeEventListener(
        "pointerleave",
        handlePointerLeave,
      );
      renderer.domElement.removeEventListener("click", handleClick);
      controls3d.dispose();
      disposeObject(graphGroup);
      disposeObject(starField);
      glowTextureRef.current?.dispose();
      glowTextureRef.current = null;
      renderer.dispose();
      renderer.domElement.remove();
      sceneRef.current = null;
      rendererRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
      graphGroupRef.current = null;
      starFieldRef.current = null;
      nodeMeshesRef.current = new Map();
    };
  }, [expandNode]);

  useEffect(() => {
    const group = graphGroupRef.current;
    if (!group) return;

    disposeObject(group);
    group.clear();
    glowTextureRef.current = null;

    const glowTexture = makeGlowTexture();
    glowTextureRef.current = glowTexture;
    nodeMeshesRef.current = populateGraphGroup({
      group,
      container: containerRef.current,
      renderedGraph,
      displaySettings,
      hoverId,
      selectedId,
      glowTexture,
    });

    const starField = starFieldRef.current;
    if (starField) starField.visible = displaySettings.showStars;
  }, [renderedGraph, displaySettings, hoverId, selectedId]);

  const updateDisplaySettings = useCallback(
    (patch: Partial<GraphDisplaySettings>) => {
      setDisplaySettings((previous) => ({ ...previous, ...patch }));
    },
    [],
  );

  const toggleType = useCallback((entityType: string) => {
    setDisabledTypes((previous) => {
      const next = new Set(previous);
      if (next.has(entityType)) next.delete(entityType);
      else next.add(entityType);
      return next;
    });
  }, []);

  const resetCamera = useCallback(() => {
    const camera = cameraRef.current;
    const controls3d = controlsRef.current;
    const group = graphGroupRef.current;
    if (!camera || !controls3d || !group) return;
    group.rotation.set(0, 0, 0);
    camera.position.set(0, 160, 880);
    controls3d.target.set(0, 0, 0);
    controls3d.update();
  }, []);

  return (
    <div
      data-echo-theme="graphite"
      className="relative h-[var(--panel-height-2xl)] min-h-[var(--panel-height-xl)] overflow-hidden rounded-md border border-border bg-[var(--echo-ground)] text-foreground"
    >
      <div
        ref={containerRef}
        className="absolute inset-0"
        data-knowledge-graph3d-container="true"
        data-knowledge-graph-3d-container
      />
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_42%,color-mix(in_oklab,var(--echo-core)_7%,transparent),transparent_62%)]" />

      {!loading && !webglFailed && renderedGraph.nodes.length === 0 && (
        <div className="pointer-events-none absolute inset-0 z-[5] flex items-center justify-center px-6 text-center">
          <div className="max-w-xs rounded-lg border border-border bg-card/70 px-5 py-4 backdrop-blur-sm">
            <NetworkIcon className="mx-auto size-6 text-muted-foreground" />
            <div className="mt-2 text-sm font-medium text-foreground">
              {knowledgeMapCopy(locale).emptyTitle}
            </div>
            <div className="mt-1 text-xs leading-5 text-muted-foreground">
              {knowledgeMapCopy(locale).emptyHint}
            </div>
          </div>
        </div>
      )}

      {(loading || webglFailed) && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-[var(--echo-ground)]/80">
          {loading ? (
            <BrandProgressLine className="w-28" />
          ) : (
            <div className="max-w-sm rounded-lg border border-border bg-card/80 px-4 py-3 text-sm text-muted-foreground">
              {knowledgeMapCopy(locale).webglUnavailable}
            </div>
          )}
        </div>
      )}

      <div className="absolute left-3 right-3 top-3 z-10 flex flex-wrap items-center gap-2 sm:left-4 sm:right-auto sm:top-4 sm:max-w-[calc(100%-324px)]">
        <div className="relative min-w-0 flex-1 sm:min-w-[260px]">
          <SearchIcon className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            // Autofill guard: a bare text input gets the saved account
            // auto-filled by the browser, which then filters by it.
            type="search"
            name="echo-knowledge-graph-search"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            className="h-9 border-border-default bg-background/90 pl-9 text-xs text-foreground placeholder:text-muted-foreground focus-visible:ring-primary/30 [&::-webkit-search-cancel-button]:hidden [&::-webkit-search-decoration]:hidden"
            placeholder={t.knowledgePanel.searchPlaceholder}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
        <Button
          variant="outline"
          size="icon"
          className="size-9 border-border-default bg-background/90 text-foreground/90 hover:bg-muted hover:text-foreground"
          onClick={() => void loadGraph()}
          aria-label={t.knowledgeGraph.refresh}
        >
          <RefreshCwIcon className="size-4" />
        </Button>
        <div className="rounded-md border border-border-default bg-background/90 px-2.5 py-1.5 text-xs text-muted-foreground">
          {t.knowledgePanel.nodeAndEdgeStats(
            renderedGraph.nodes.length,
            renderedGraph.edges.length,
          )}
          {selectedId && ` · ${selectedId.slice(0, 22)}`}
          {hoverId && ` · ${hoverId.slice(0, 18)}`}
        </div>
        <Button
          variant="outline"
          size="icon"
          className="size-9 border-border-default bg-background/90 text-foreground/90 hover:bg-muted hover:text-foreground"
          onClick={() => setShowSettings((visible) => !visible)}
          aria-label={knowledgeMapCopy(locale).graphSettings}
          aria-pressed={showSettings}
        >
          <SlidersHorizontalIcon className="size-4" />
        </Button>
      </div>

      {showSettings && (
        <KnowledgeGraphControlsSidebar
          focusNode={focusNode}
          focusEdges={focusEdges}
          minConfidence={minConfidence}
          onMinConfidenceChange={setMinConfidence}
          entityGroups={entityGroups}
          disabledTypes={disabledTypes}
          onToggleType={toggleType}
          entityTypeLabel={entityTypeLabel}
          displayToggles={displayToggles}
          displaySettings={displaySettings}
          onUpdateDisplaySettings={updateDisplaySettings}
          onResetCamera={resetCamera}
        />
      )}
    </div>
  );
}

export function KnowledgeGraphView() {
  return <KnowledgeGraph3DContent />;
}
