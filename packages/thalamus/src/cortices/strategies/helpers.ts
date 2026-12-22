/**
 * Shared helpers for cortex execution strategies.
 *
 * `normalizeFinding` is re-exported from the executor module so external
 * callers (knowledge-graph write paths, tests) keep their existing import
 * path stable.
 */

import {
  ResearchFindingType,
  ResearchUrgency,
  ResearchRelation,
} from "@interview/shared/enum";
import type { CortexFinding, CortexOutput } from "../types";

/** Edge id of an entity the cortex could not resolve to a database row. */
const UNRESOLVED_ENTITY_ID = "0";
/** Upper bound of a Postgres `bigint`, the type of `research_edge.entity_id`. */
const MAX_ENTITY_ID = 9_223_372_036_854_775_807n;

export function emptyOutput(): CortexOutput {
  return {
    findings: [],
    metadata: { tokensUsed: 0, duration: 0, model: "none" },
  };
}

/**
 * Ensure finding has valid enum values and required fields.
 * LLM might return slightly off values — normalise them.
 */
export function normalizeFinding(
  raw: Partial<CortexFinding>,
  cortexName: string,
): CortexFinding {
  if (!raw) raw = {};
  return {
    title: raw.title ?? "Untitled finding",
    summary: raw.summary ?? "",
    findingType: validateEnum(
      raw.findingType,
      ResearchFindingType,
      ResearchFindingType.Insight,
    ),
    urgency: validateEnum(raw.urgency, ResearchUrgency, ResearchUrgency.Medium),
    evidence: Array.isArray(raw.evidence) ? raw.evidence : [],
    confidence: clamp(safeNumber(raw.confidence, 0.5), 0, 1),
    impactScore: clamp(safeNumber(raw.impactScore, 5), 0, 10),
    sourceCortex: cortexName,
    extensions: raw.extensions ?? undefined,
    dedupKey: raw.dedupKey ?? undefined,
    edges: Array.isArray(raw.edges)
      ? raw.edges.map((e) => ({
          entityType:
            typeof e.entityType === "string" && e.entityType.length > 0
              ? e.entityType
              : "unknown",
          entityId: normalizeEntityId(e.entityId),
          relation: validateEnum(
            e.relation,
            ResearchRelation,
            ResearchRelation.About,
          ),
          context: e.context,
        }))
      : [],
  };
}

/**
 * Database ids are 64-bit: they travel as decimal strings because a JS number
 * silently rounds anything above `Number.MAX_SAFE_INTEGER` and would link the
 * finding to another row. Whatever is not a plain, representable id (12.5, -3,
 * an already rounded number, free text) becomes the unresolved id instead of
 * reaching `BigInt()`, which throws on it.
 */
function normalizeEntityId(value: unknown): string {
  if (typeof value === "number" && !Number.isSafeInteger(value))
    return UNRESOLVED_ENTITY_ID;
  const text = String(value ?? "").trim();
  if (!/^\d+$/.test(text)) return UNRESOLVED_ENTITY_ID;
  const id = BigInt(text);
  return id > MAX_ENTITY_ID ? UNRESOLVED_ENTITY_ID : id.toString();
}

function safeNumber(val: unknown, fallback: number): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function validateEnum<T extends Record<string, string>>(
  value: unknown,
  enumObj: T,
  fallback: T[keyof T],
): T[keyof T] {
  const valid = new Set(Object.values(enumObj));
  return valid.has(value as string) ? (value as T[keyof T]) : fallback;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
