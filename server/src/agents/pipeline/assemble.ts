// Builds the final TriageResult list (fresh and cached, in input order), writes AI results
// to the cache, and computes the batch meta (mode, counts, models used).
import type { TraceEntry, TriageResult } from "../../triage/schema.js";
import type { AuditorItemOutput } from "../auditor.js";
import type { DeduperItemOutput } from "../deduper.js";
import { BOAT_GUARDRAIL_TRACE } from "../guardrails.js";
import { cloneReport, type CachedTriageEntry, type TriageCache } from "./cache.js";
import { addFlag } from "./finalize.js";
import type { GroundingStat, PlannedEntry, PreparedMessage, TriageMeta } from "./types.js";

/** A finished fresh result with the grounding numbers the eval needs. */
export interface BuiltResult {
  result: TriageResult;
  removedFacts: number;
  assertedFacts: number;
}

/** Collects model names once each, in first-seen order. */
export class ModelTracker {
  private readonly seen = new Set<string>();
  readonly list: string[] = [];

  /** Records a model name; empty or repeated names are ignored. */
  add(modelName: string | undefined): void {
    if (modelName && !this.seen.has(modelName)) {
      this.seen.add(modelName);
      this.list.push(modelName);
    }
  }
}

function mergeReasons(first: readonly string[], second: readonly string[]): string[] {
  const merged = [...first];
  for (const reason of second) {
    if (!merged.includes(reason)) {
      merged.push(reason);
    }
  }
  return merged;
}

/** The decision trail shown on each card: one step per agent plus any guardrail that fired. */
function buildTrace(entry: PlannedEntry, audit: AuditorItemOutput): TraceEntry[] {
  return [
    entry.extractorTrace,
    ...(entry.locationGuardTrace ? [entry.locationGuardTrace] : []),
    entry.prioritizerTrace,
    entry.deduperTrace,
    entry.plannerTrace,
    ...(entry.boatRemoved ? [{ ...BOAT_GUARDRAIL_TRACE }] : []),
    audit.traceEntry
  ];
}

/** Turns a fully processed entry into the API result shape. Places start unverified. */
export function buildFreshResult(entry: PlannedEntry, audit: AuditorItemOutput): TriageResult {
  return {
    id: entry.item.id,
    originalText: entry.item.text,
    report: entry.report,
    source: entry.source,
    needsVerification: entry.needsVerification || audit.needsVerification,
    verificationReasons: mergeReasons(entry.verificationReasons, audit.verificationReasons),
    vulnerableGroups: [...entry.item.vulnerableGroups],
    priorityScore: entry.priorityScore,
    responseTarget: entry.responseTarget,
    place: entry.place,
    placeVerified: false,
    duplicateOf: entry.duplicateOf,
    duplicates: entry.duplicates,
    mergeReason: entry.mergeReason,
    ...(entry.relatedTo.length > 0
      ? { relatedTo: entry.relatedTo, relatedReason: entry.relatedReason }
      : {}),
    suggestions: entry.suggestions,
    trace: buildTrace(entry, audit)
  };
}

function cacheAiResult(cache: TriageCache, entry: PlannedEntry, result: TriageResult): void {
  cache.set(entry.item.cacheKey, {
    report: result.report,
    needsVerification: result.needsVerification,
    verificationReasons: result.verificationReasons,
    priorityScore: result.priorityScore,
    responseTarget: result.responseTarget,
    place: result.place,
    suggestions: result.suggestions,
    trace: result.trace,
    modelUsed: entry.modelUsed,
    groundRemovals: entry.removedFacts,
    assertedFacts: entry.assertedFacts
  });
}

/** Builds every fresh result, caches the AI ones and records the models used. */
export function buildFreshResults(
  entries: readonly PlannedEntry[],
  auditById: ReadonlyMap<string, AuditorItemOutput>,
  deps: { cache: TriageCache; models: ModelTracker }
): Map<string, BuiltResult> {
  const built = new Map<string, BuiltResult>();
  for (const entry of entries) {
    const result = buildFreshResult(entry, auditById.get(entry.item.id)!);
    if (entry.source === "ai") {
      deps.models.add(entry.modelUsed);
    }
    for (const step of result.trace) {
      deps.models.add(step.model);
    }
    if (entry.source === "ai") {
      cacheAiResult(deps.cache, entry, result);
    }
    built.set(entry.item.id, {
      result,
      removedFacts: entry.removedFacts,
      assertedFacts: entry.assertedFacts
    });
  }
  return built;
}

function cachedTrace(hit: CachedTriageEntry, dedupe: DeduperItemOutput | undefined): TraceEntry[] {
  const trace: TraceEntry[] = hit.trace.map((entry) => ({ ...entry, source: "cache" as const }));
  if (dedupe) {
    const idx = trace.findIndex((t) => t.agent === "Deduper");
    if (idx !== -1) {
      trace[idx] = dedupe.traceEntry;
    }
  }
  return trace;
}

/** Rebuilds a result from the cache, with this batch's Deduper links applied on top. */
export function buildCachedResult(
  item: PreparedMessage,
  hit: CachedTriageEntry,
  dedupe: DeduperItemOutput | undefined
): TriageResult {
  const report = cloneReport(hit.report, item.id);
  if (dedupe?.addPossibleDuplicateFlag) {
    report.flags = addFlag(report.flags, "possible_duplicate");
  }
  const related = dedupe !== undefined && dedupe.relatedTo.length > 0;
  return {
    id: item.id,
    originalText: item.text,
    report,
    source: "ai",
    needsVerification: hit.needsVerification || related,
    verificationReasons: [...hit.verificationReasons],
    vulnerableGroups: [...item.vulnerableGroups],
    priorityScore: hit.priorityScore,
    responseTarget: hit.responseTarget,
    place: hit.place ? { ...hit.place } : null,
    placeVerified: false,
    duplicateOf: dedupe?.duplicateOf ?? null,
    duplicates: dedupe?.duplicates ?? [],
    mergeReason: dedupe?.mergeReason ?? null,
    ...(related ? { relatedTo: dedupe.relatedTo, relatedReason: dedupe.relatedReason } : {}),
    suggestions: hit.suggestions.map((s) => ({ ...s })),
    trace: cachedTrace(hit, dedupe)
  };
}

/** Results in input order plus the counts and grounding stats for the meta. */
export interface CollectedResults {
  results: TriageResult[];
  aiResults: number;
  fallbackResults: number;
  cachedCount: number;
  groundingStats: GroundingStat[];
}

/** Puts fresh and cached results back into the original message order and counts them. */
export function collectResults(
  items: readonly PreparedMessage[],
  sources: {
    cachedHits: ReadonlyMap<string, CachedTriageEntry>;
    fresh: ReadonlyMap<string, BuiltResult>;
    dedupeById: ReadonlyMap<string, DeduperItemOutput>;
  },
  models: ModelTracker
): CollectedResults {
  const out: CollectedResults = {
    results: [],
    aiResults: 0,
    fallbackResults: 0,
    cachedCount: 0,
    groundingStats: []
  };
  for (const item of items) {
    const hit = sources.cachedHits.get(item.id);
    if (hit !== undefined) {
      out.aiResults += 1;
      out.cachedCount += 1;
      models.add(hit.modelUsed);
      out.groundingStats.push({
        id: item.id,
        removedFacts: hit.groundRemovals,
        assertedFacts: hit.assertedFacts
      });
      out.results.push(buildCachedResult(item, hit, sources.dedupeById.get(item.id)));
      continue;
    }
    const built = sources.fresh.get(item.id)!;
    if (built.result.source === "ai") {
      out.aiResults += 1;
    } else {
      out.fallbackResults += 1;
    }
    out.groundingStats.push({
      id: item.id,
      removedFacts: built.removedFacts,
      assertedFacts: built.assertedFacts
    });
    out.results.push(built.result);
  }
  return out;
}

/** "ai" when every result came from AI (fresh or cached), "partial" when some did, else "backup". */
export function batchMode(aiResults: number, total: number): TriageMeta["mode"] {
  if (aiResults === total && total > 0) {
    return "ai";
  }
  return aiResults > 0 ? "partial" : "backup";
}
