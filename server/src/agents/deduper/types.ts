// Deduper input/output contract, shared by the Deduper modules and the pipeline.
import type { ExtractedReport, TraceEntry, VulnerableGroup } from "../../triage/schema.js";
import type { LlmClient } from "../../triage/llm.js";

/** Deduper prompt and trace version. */
export const DEDUPER_VERSION = 2;

/** One report to compare. `isKnown` marks an incident from an earlier wave (always primary). */
export interface DeduperItemInput {
  id: string;
  maskedText: string;
  report: ExtractedReport;
  place: { key: string; name: string } | null;
  priorityScore: number;
  vulnerableGroups?: readonly VulnerableGroup[];
  isKnown?: boolean;
}

/** Two reports at the same or overlapping place that share at least one signal. */
export interface DeduperCandidatePair {
  pairId: string;
  a: DeduperItemInput;
  b: DeduperItemInput;
  samePlaceKey: boolean;
  jaccard: number;
  sharedHazardToken: boolean;
  equalPeopleCount: boolean;
  sharedResource: boolean;
  hasDuplicateFlag: boolean;
}

/** Batch counts shown on the dashboard. */
export interface DeduperBatchStats {
  pairsChecked: number;
  merged: number;
}

/** Merge decision for one report. */
export interface DeduperItemOutput {
  id: string;
  duplicateOf: string | null;
  duplicates: string[];
  mergeReason: string | null;
  relatedTo: string[];
  relatedReason: string | null;
  addPossibleDuplicateFlag: boolean;
  batchStats: DeduperBatchStats;
  traceEntry: TraceEntry;
}

/** Same option shape as the other agents. */
export interface DeduperRunOptions {
  llm: LlmClient | null;
  useAi: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/** An AI verdict for one candidate pair. */
export interface AiVerdict {
  same: boolean;
  reason: string;
}
