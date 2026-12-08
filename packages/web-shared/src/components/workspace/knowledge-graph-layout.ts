import * as THREE from "three";

import { categoricalSlot } from "@/lib/categorical-palette";

export interface ApiNode {
  id: string;
  label: string;
  full_name?: string;
  entity_type?: string;
}

export interface ApiEdge {
  id: string;
  triple_id?: string;
  source: string;
  target: string;
  label: string;
  confidence: number;
  status?: string;
  source_ref?: string;
  ts?: string | null;
}

export interface ApiGraphEntity {
  id: string;
  name: string;
  full_name?: string;
  entity_type?: string;
  roles?: string[];
  degree?: number;
  in_degree?: number;
  out_degree?: number;
  confidence_avg?: number;
  sources?: string[];
  first_seen?: string | null;
  last_seen?: string | null;
}

export interface ApiGraphRelationship {
  id: string;
  triple_id?: string;
  source_name: string;
  target_name: string;
  source_label?: string;
  target_label?: string;
  relationship_type: string;
  confidence: number;
  status?: string;
  source_ref?: string;
  ts?: string | null;
  valid_from?: string | null;
  valid_until?: string | null;
}

export interface ApiGraphResponse {
  entities?: ApiGraphEntity[];
  relationships?: ApiGraphRelationship[];
  stats?: {
    persistent?: boolean;
    kg_size?: number;
    total_entities?: number;
    total_relationships?: number;
  };
}

export interface GraphNodeRecord {
  id: string;
  label: string;
  fullName: string;
  entityType: string;
  roles: string[];
  backendDegree: number;
  inDegree: number;
  outDegree: number;
  confidenceAvg: number | null;
  sources: string[];
  firstSeen: string | null;
  lastSeen: string | null;
  color: string;
}

export interface GraphEdgeRecord {
  id: string;
  tripleId: string;
  source: string;
  target: string;
  label: string;
  confidence: number;
  status: string;
  sourceRef: string;
  timestamp: string | null;
}

export interface PositionedNode extends GraphNodeRecord {
  degree: number;
  matched: boolean;
  position: THREE.Vector3;
}

export interface PositionedEdge extends GraphEdgeRecord {
  sourceNode: PositionedNode;
  targetNode: PositionedNode;
  active: boolean;
}

export interface RenderedGraph {
  nodes: PositionedNode[];
  edges: PositionedEdge[];
}

export interface GraphDisplaySettings {
  showLabels: boolean;
  showLinks: boolean;
  showStars: boolean;
  autoRotate: boolean;
  nodeScale: number;
  linkScale: number;
  linkDistance: number;
  spread: number;
}

export interface GraphFilters {
  search: string;
  minConfidence: number;
  disabledTypes: Set<string>;
}

export type DisplayToggleKey =
  | "showLabels"
  | "showLinks"
  | "showStars"
  | "autoRotate";

// The scene is a Graphite island in both themes; its colours are the
// Graphite tokens, read from the container (see sceneColors).
export const SCENE_FALLBACK = {
  ground: "#090a0c",
  link: "#9aa3ae",
  activeLink: "#6fe3f0",
  dim: "#3a4049",
};

// Entity roles keep fixed ramp slots (cool core/signal for the two common
// roles); any other type takes a stable slot by name.
const ENTITY_SLOTS: Record<string, number> = {
  subject: 1,
  object: 2,
  neighbor: 6,
  center: 4,
  other: 5,
};

export const DEFAULT_DISPLAY_SETTINGS: GraphDisplaySettings = {
  showLabels: true,
  showLinks: true,
  showStars: true,
  autoRotate: true,
  nodeScale: 1.04,
  linkScale: 1,
  linkDistance: 168,
  spread: 1.18,
};

export function clamp(value: number, min: number, max: number) {
  return Math.max(min, Math.min(max, value));
}

function hashString(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function seededUnit(value: string): number {
  return hashString(value) / 0xffffffff;
}

export function colorForEntityType(
  ramp: readonly string[],
  entityType?: string,
): string {
  const key = entityType?.trim() || "other";
  const slot = ENTITY_SLOTS[key] ?? categoricalSlot(key);
  return ramp[slot - 1] ?? SCENE_FALLBACK.link;
}

export function sceneColors(element: Element | null) {
  const style = element ? getComputedStyle(element) : null;
  const read = (name: string, fallback: string) =>
    style?.getPropertyValue(name).trim() || fallback;
  return {
    ground: read("--echo-ground", SCENE_FALLBACK.ground),
    link: read("--echo-ink-muted", SCENE_FALLBACK.link),
    activeLink: read("--echo-core", SCENE_FALLBACK.activeLink),
    dim: SCENE_FALLBACK.dim,
  };
}

export function nodeVisualSize(
  degree: number,
  settings: GraphDisplaySettings,
): number {
  return clamp((4.5 + Math.sqrt(degree + 1) * 2.8) * settings.nodeScale, 5, 28);
}

export function formatConfidence(value: number | null | undefined): string {
  if (typeof value !== "number" || Number.isNaN(value)) return "--";
  return `${Math.round(clamp(value, 0, 1) * 100)}%`;
}

export function shortText(value: string, max = 42): string {
  if (value.length <= max) return value;
  return `${value.slice(0, Math.max(0, max - 3)).trimEnd()}...`;
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "--";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString(undefined, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function nodeDegree(edges: GraphEdgeRecord[]): Map<string, number> {
  const degree = new Map<string, number>();
  for (const edge of edges) {
    degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1);
    degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1);
  }
  return degree;
}

export function neighborIds(
  edges: PositionedEdge[],
  nodeId: string,
): Set<string> {
  const ids = new Set<string>();
  for (const edge of edges) {
    if (edge.source === nodeId) ids.add(edge.target);
    if (edge.target === nodeId) ids.add(edge.source);
  }
  return ids;
}

export function initialSpherePosition(
  id: string,
  index: number,
  count: number,
  settings: GraphDisplaySettings,
): THREE.Vector3 {
  const theta = seededUnit(`${id}:theta:${index}`) * Math.PI * 2;
  const phi = Math.acos(2 * seededUnit(`${id}:phi`) - 1);
  const radius =
    (120 + seededUnit(`${id}:radius`) * 360) *
    settings.spread *
    clamp(Math.sqrt(count) / 8, 0.75, 1.65);
  return new THREE.Vector3(
    Math.sin(phi) * Math.cos(theta) * radius,
    Math.cos(phi) * radius * 0.72,
    Math.sin(phi) * Math.sin(theta) * radius,
  );
}

function initialGalaxyPosition(
  id: string,
  index: number,
  total: number,
  settings: GraphDisplaySettings,
): THREE.Vector3 {
  const arms = 4;
  const arm = index % arms;
  const lane = Math.floor(index / arms);
  const t = (lane + 1) / Math.max(Math.ceil(total / arms), 1);
  const radius = 70 + Math.pow(t, 0.72) * 560 * settings.spread;
  const angle =
    arm * ((Math.PI * 2) / arms) +
    radius * 0.008 +
    seededUnit(`${id}:angle`) * 0.24;
  const jitter = (seededUnit(`${id}:jitter`) - 0.5) * 34;
  return new THREE.Vector3(
    Math.cos(angle) * radius + jitter,
    (seededUnit(`${id}:y`) - 0.5) * (80 + radius * 0.12),
    Math.sin(angle) * radius + jitter,
  );
}

function visibleIdsForFilters(
  nodes: GraphNodeRecord[],
  edges: GraphEdgeRecord[],
  filters: GraphFilters,
): { visibleIds: Set<string>; matches: Set<string> } {
  const q = filters.search.trim().toLowerCase();
  const allowed = nodes.filter(
    (node) => !filters.disabledTypes.has(node.entityType),
  );
  const allowedIds = new Set(allowed.map((node) => node.id));

  if (!q) {
    return { visibleIds: allowedIds, matches: new Set() };
  }

  const matches = new Set(
    allowed
      .filter((node) => node.label.toLowerCase().includes(q))
      .map((node) => node.id),
  );
  const visibleIds = new Set(matches);
  for (const edge of edges) {
    if (edge.confidence < filters.minConfidence) continue;
    if (!allowedIds.has(edge.source) || !allowedIds.has(edge.target)) continue;
    if (matches.has(edge.source)) visibleIds.add(edge.target);
    if (matches.has(edge.target)) visibleIds.add(edge.source);
  }

  return { visibleIds, matches };
}

function forceLayout3D(
  nodes: GraphNodeRecord[],
  edges: GraphEdgeRecord[],
  settings: GraphDisplaySettings,
  currentPositions: Map<string, THREE.Vector3>,
): Map<string, THREE.Vector3> {
  const positions = nodes.map((node, index) => ({
    id: node.id,
    position:
      currentPositions.get(node.id)?.clone() ??
      initialGalaxyPosition(node.id, index, nodes.length, settings),
    velocity: new THREE.Vector3(),
  }));
  const byId = new Map(positions.map((item, index) => [item.id, index]));
  const links = edges
    .map((edge) => ({
      source: byId.get(edge.source),
      target: byId.get(edge.target),
      confidence: edge.confidence,
    }))
    .filter(
      (link) => link.source !== undefined && link.target !== undefined,
    ) as {
    source: number;
    target: number;
    confidence: number;
  }[];

  const iterations = clamp(100 + nodes.length * 1.6, 140, 260);
  const repulsion = 16500 * settings.spread;
  const springStrength = 0.0028;
  const centerStrength = 0.0024;
  const damping = 0.82;

  for (let iteration = 0; iteration < iterations; iteration++) {
    for (let i = 0; i < positions.length; i++) {
      for (let j = i + 1; j < positions.length; j++) {
        const a = positions[i]!;
        const b = positions[j]!;
        const delta = a.position.clone().sub(b.position);
        let distSq = delta.lengthSq();
        if (distSq < 1) {
          delta.set(
            seededUnit(`${a.id}:${b.id}:x`) - 0.5,
            seededUnit(`${a.id}:${b.id}:y`) - 0.5,
            seededUnit(`${a.id}:${b.id}:z`) - 0.5,
          );
          distSq = Math.max(delta.lengthSq(), 1);
        }
        const force = repulsion / distSq;
        delta.normalize().multiplyScalar(force);
        a.velocity.add(delta);
        b.velocity.sub(delta);
      }
    }

    for (const link of links) {
      const a = positions[link.source]!;
      const b = positions[link.target]!;
      const delta = b.position.clone().sub(a.position);
      const dist = Math.max(delta.length(), 1);
      const targetLength =
        settings.linkDistance *
        clamp(1.15 - link.confidence * 0.24, 0.74, 1.15);
      const force = (dist - targetLength) * springStrength;
      delta.normalize().multiplyScalar(force);
      a.velocity.add(delta);
      b.velocity.sub(delta);
    }

    for (const item of positions) {
      item.velocity.add(item.position.clone().multiplyScalar(-centerStrength));
      item.velocity.multiplyScalar(damping);
      item.position.add(item.velocity);
      item.position.clampLength(20, 760 * settings.spread);
    }
  }

  return new Map(positions.map((item) => [item.id, item.position]));
}

export function materializeGraph(
  baseNodes: GraphNodeRecord[],
  baseEdges: GraphEdgeRecord[],
  settings: GraphDisplaySettings,
  filters: GraphFilters,
  currentPositions: Map<string, THREE.Vector3>,
): RenderedGraph {
  const { visibleIds, matches } = visibleIdsForFilters(
    baseNodes,
    baseEdges,
    filters,
  );
  const filteredEdges = baseEdges.filter(
    (edge) =>
      visibleIds.has(edge.source) &&
      visibleIds.has(edge.target) &&
      edge.confidence >= filters.minConfidence,
  );
  const filteredNodes = baseNodes.filter((node) => visibleIds.has(node.id));
  const degree = nodeDegree(filteredEdges);
  const nextPositions = forceLayout3D(
    filteredNodes,
    filteredEdges,
    settings,
    currentPositions,
  );
  const positionedNodes = filteredNodes.map((node) => ({
    ...node,
    degree: degree.get(node.id) ?? 0,
    matched: matches.has(node.id),
    position: nextPositions.get(node.id) ?? new THREE.Vector3(),
  }));
  const nodeById = new Map(positionedNodes.map((node) => [node.id, node]));
  const edges: PositionedEdge[] = [];
  for (const edge of filteredEdges) {
    const sourceNode = nodeById.get(edge.source);
    const targetNode = nodeById.get(edge.target);
    if (!sourceNode || !targetNode) continue;
    edges.push({
      ...edge,
      sourceNode,
      targetNode,
      active: false,
    });
  }

  return { nodes: positionedNodes, edges };
}
