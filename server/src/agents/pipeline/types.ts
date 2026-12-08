// Shared types for the five-agent pipeline: options, output, and the per-message entry
// that grows a little at each stage (extracted -> prioritized -> deduped -> planned).
import type { InjectionScanResult } from "../../security/injectionScanner.js";
import type { PrankScanResult } from "../../security/prankScanner.js";
import type { CircuitBreaker } from "../../triage/circuitBreaker.js";
import type { LlmClient } from "../../triage/llm.js";
import type {
  ExtractedReport,
  KnownIncident,
  PlaceRef,
  ResourceSuggestion,
  ResponseTarget,
  TraceEntry,
  TriageResult,
  VulnerableGroup
} from "../../triage/schema.js";
import type { ExtractOptions } from "../extractor.js";
import type { TriageCache } from "./cache.js";

/** Extractor prompt version; part of the cache key and of every response's meta. */
export const PROMPT_VERSION = "extractor.v2";

/** Batch-level facts returned with every /api/triage response. */
export interface TriageMeta {
  promptVersion: typeof PROMPT_VERSION;
  aiConfigured: boolean;
  aiResults: number;
  fallbackResults: number;
  cached: number;
  modelsUsed: string[];
  mode: "ai" | "partial" | "backup";
  circuitOpen: boolean;
  skipReason?: string;
  deduperStats?: {
    pairsChecked: number;
    merged: number;
  };
}

/** Per-message grounding numbers, used by the eval to compute the hallucination rate. */
export interface GroundingStat {
  id: string;
  removedFacts: number;
  assertedFacts: number;
}

/** Optional knobs for {@link runPipeline}; tests inject clocks, caches and breakers here. */
export interface PipelineOptions {
  circuitBreaker?: CircuitBreaker;
  cache?: TriageCache;
  extractOptions?: Omit<ExtractOptions, "circuitBreaker">;
  pipelineAiAgents?: boolean;
  knownIncidents?: readonly KnownIncident[];
  requestBudgetMs?: number;
  now?: () => number;
}

/** What the pipeline returns: one result per input message, in input order. */
export interface PipelineOutput {
  results: TriageResult[];
  meta: TriageMeta;
  groundingStats: GroundingStat[];
}

/** A message after sanitising, PII masking and the deterministic scanners. */
export interface PreparedMessage {
  id: string;
  text: string;
  cacheKey: string;
  injection: InjectionScanResult;
  prank: PrankScanResult;
  vulnerableGroups: VulnerableGroup[];
}

/** Per-request state shared by the stages: the LLM, the clock and the time budget. */
export interface StageContext {
  llm: LlmClient | null;
  now: () => number;
  deadline: number;
  /** True while follow-up agents may still call the AI (enabled, healthy, enough time left). */
  canUseAi: () => boolean;
}

/** Output of the Extractor stage (AI or rule backup) after grounding and guardrails. */
export interface ExtractedEntry {
  item: PreparedMessage;
  source: "ai" | "fallback";
  modelUsed: string;
  assertedFacts: number;
  removedFacts: number;
  report: ExtractedReport;
  boatRemovedExtractor: boolean;
  locationGuardTrace: TraceEntry | null;
  place: PlaceRef | null;
  needsVerification: boolean;
  verificationReasons: string[];
  extractorTrace: TraceEntry;
}

/** Adds the Prioritizer's urgency score and response target. */
export interface PrioritizedEntry extends ExtractedEntry {
  priorityScore: number;
  responseTarget: ResponseTarget;
  prioritizerTrace: TraceEntry;
}

/** Adds the Deduper's merge and related-report links. */
export interface DedupedEntry extends PrioritizedEntry {
  duplicateOf: string | null;
  duplicates: string[];
  mergeReason: string | null;
  relatedTo: string[];
  relatedReason: string | null;
  deduperTrace: TraceEntry;
}

/** Adds the Planner's suggestions (never dispatch orders). */
export interface PlannedEntry extends DedupedEntry {
  suggestions: ResourceSuggestion[];
  plannerTrace: TraceEntry;
  boatRemoved: boolean;
}
