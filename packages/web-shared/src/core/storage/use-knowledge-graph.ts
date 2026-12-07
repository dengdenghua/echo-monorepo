import { useQuery } from "@tanstack/react-query";

import { apiGet, isApiErrorStatus } from "@/core/api/request";
import { GlobalControlPlaneAccessError } from "@/core/observability/api";

export interface KGEntity {
  id: string;
  name: string;
  entity_type: string;
  description: string;
}

export interface KGRelationship {
  id: string;
  source_name: string;
  target_name: string;
  relationship_type: string;
}

export interface GraphStats {
  total_entities: number;
  total_relationships: number;
  entity_types: Record<string, number>;
}

export interface KnowledgeGraphData {
  entities: KGEntity[];
  relationships: KGRelationship[];
  stats: GraphStats;
}

export function knowledgeGraphQueryKey(globalView: boolean) {
  return ["knowledge", "graph", globalView] as const;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}

function readNumber(record: Record<string, unknown>, key: string): number {
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function parseEntities(value: unknown): KGEntity[] {
  if (!Array.isArray(value)) return [];
  const items: KGEntity[] = [];
  for (const raw of value) {
    if (!isRecord(raw)) continue;
    const id = readString(raw, "id");
    const name = readString(raw, "name");
    if (!id && !name) continue;
    items.push({
      id: id || name,
      name,
      entity_type: readString(raw, "entity_type"),
      description: readString(raw, "description"),
    });
  }
  return items;
}

function parseRelationships(value: unknown): KGRelationship[] {
  if (!Array.isArray(value)) return [];
  const items: KGRelationship[] = [];
  for (const raw of value) {
    if (!isRecord(raw)) continue;
    const source_name = readString(raw, "source_name");
    const target_name = readString(raw, "target_name");
    const relationship_type = readString(raw, "relationship_type");
    items.push({
      id:
        readString(raw, "id") ||
        `${source_name}:${relationship_type}:${target_name}`,
      source_name,
      target_name,
      relationship_type,
    });
  }
  return items;
}

function parseStats(value: unknown): GraphStats {
  if (!isRecord(value)) {
    return { total_entities: 0, total_relationships: 0, entity_types: {} };
  }
  const entity_types: Record<string, number> = {};
  if (isRecord(value.entity_types)) {
    for (const [key, count] of Object.entries(value.entity_types)) {
      if (typeof count === "number" && Number.isFinite(count)) {
        entity_types[key] = count;
      }
    }
  }
  return {
    total_entities: readNumber(value, "total_entities"),
    total_relationships: readNumber(value, "total_relationships"),
    entity_types,
  };
}

/**
 * React Query cached knowledge graph & stats loader using the typed `apiGet`
 * request layer (zero raw `fetch`).
 */
export function useKnowledgeGraph(globalView: boolean) {
  return useQuery<KnowledgeGraphData>({
    queryKey: knowledgeGraphQueryKey(globalView),
    staleTime: 30_000,
    retry: false,
    queryFn: async ({ signal }) => {
      try {
        const [graphRaw, statsRaw] = await Promise.all([
          apiGet("/api/knowledge/graph", {
            query: globalView
              ? { limit: 100, cross_tenant: true }
              : { limit: 100 },
            signal,
          }),
          apiGet("/api/knowledge/stats", {
            query: globalView ? { cross_tenant: true } : undefined,
            signal,
          }),
        ]);
        const graphRecord = isRecord(graphRaw) ? graphRaw : {};
        return {
          entities: parseEntities(graphRecord.entities),
          relationships: parseRelationships(graphRecord.relationships),
          stats: parseStats(statsRaw),
        };
      } catch (err) {
        if (isApiErrorStatus(err, 403)) {
          throw new GlobalControlPlaneAccessError();
        }
        throw err;
      }
    },
  });
}
