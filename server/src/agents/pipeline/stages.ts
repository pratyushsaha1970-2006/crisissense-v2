// One function per agent stage. Each stage takes the entries from the stage before,
// calls its agent (AI when allowed, rules otherwise) and returns enriched entries.
import type { CircuitBreaker } from "../../triage/circuitBreaker.js";
import { ruleBasedReport } from "../../triage/fallback.js";
import { groundReport } from "../../triage/groundCheck.js";
import type { LlmClient } from "../../triage/llm.js";
import type { ExtractedReport, TraceEntry } from "../../triage/schema.js";
import { run as runAuditor, type AuditorItemOutput } from "../auditor.js";
import {
  run as runDeduper,
  type DeduperBatchStats,
  type DeduperItemInput,
  type DeduperItemOutput
} from "../deduper.js";
import { run as runExtractor, type ExtractOptions, type ExtractSummary } from "../extractor.js";
import { applyPlannerBoatGuardrail } from "../guardrails.js";
import { run as runPlanner } from "../planner.js";
import { run as runPrioritizer } from "../prioritizer.js";
import { addFlag, finalizeExtractedReport } from "./finalize.js";
import type {
  DedupedEntry,
  ExtractedEntry,
  PlannedEntry,
  PreparedMessage,
  PrioritizedEntry,
  StageContext
} from "./types.js";

const EXTRACTOR_VERSION = "v2";

/** Options every follow-up agent gets: AI only while allowed, and the time left in the budget. */
function agentOptions(ctx: StageContext): {
  llm: LlmClient | null;
  useAi: boolean;
  timeoutMs: number;
} {
  return {
    llm: ctx.llm,
    useAi: ctx.canUseAi(),
    timeoutMs: Math.max(1, ctx.deadline - ctx.now())
  };
}

/** Step 1a: calls the Extractor for uncached messages, or returns an empty summary without an LLM. */
export async function runExtractStage(
  uncachedItems: readonly PreparedMessage[],
  ctx: StageContext,
  options: {
    extractOptions?: Omit<ExtractOptions, "circuitBreaker">;
    circuitBreaker: CircuitBreaker;
  }
): Promise<ExtractSummary> {
  const extractorBudgetMs = Math.max(1, ctx.deadline - ctx.now());
  if (ctx.llm === null || uncachedItems.length === 0) {
    return {
      reports: new Map<string, ExtractedReport>(),
      modelsById: new Map<string, string>(),
      modelsUsed: [],
      circuitOpen: options.circuitBreaker.isOpen()
    };
  }
  return runExtractor(
    uncachedItems.map((item) => ({ id: item.id, text: item.text })),
    ctx.llm,
    {
      ...options.extractOptions,
      requestBudgetMs: extractorBudgetMs,
      now: ctx.now,
      circuitBreaker: options.circuitBreaker
    }
  );
}

function countAssertedFacts(report: ExtractedReport): number {
  return (
    (report.location !== null ? 1 : 0) +
    (report.peopleCount !== null ? 1 : 0) +
    report.injuries.length +
    report.evidence.length
  );
}

/** Step 1b (AI path): grounds the AI report against the text, then applies the guardrails. */
function fromAiReport(
  item: PreparedMessage,
  aiReport: ExtractedReport,
  summary: ExtractSummary
): ExtractedEntry {
  const grounded = groundReport(aiReport, item.text);
  const finalized = finalizeExtractedReport(grounded.report, item.text, "ai", {
    baseReasons: grounded.reasons,
    scans: item
  });
  const modelUsed = summary.modelsById.get(item.id) ?? summary.modelsUsed[0];
  const extractorTrace: TraceEntry = {
    agent: "Extractor",
    version: EXTRACTOR_VERSION,
    source: "ai",
    ...(modelUsed ? { model: modelUsed } : {})
  };
  return {
    item,
    source: "ai",
    modelUsed: modelUsed ?? "",
    assertedFacts: countAssertedFacts(aiReport),
    removedFacts: grounded.removals.total,
    ...finalized,
    extractorTrace
  };
}

/** Step 1b (backup path): rule-based extraction with the same guardrails. */
function fromRules(item: PreparedMessage, circuitOpen: boolean): ExtractedEntry {
  const finalized = finalizeExtractedReport(
    ruleBasedReport(item.id, item.text),
    item.text,
    "fallback",
    {
      baseReasons: [],
      scans: item
    }
  );
  return {
    item,
    source: "fallback",
    modelUsed: "",
    assertedFacts: 0,
    removedFacts: 0,
    ...finalized,
    extractorTrace: {
      agent: "Extractor",
      version: EXTRACTOR_VERSION,
      source: "rules",
      note: circuitOpen ? "circuit open, rule-based fallback" : "rule-based fallback"
    }
  };
}

/** Step 1b: one entry per uncached message, from the AI report when there is one, else rules. */
export function toExtractedEntries(
  uncachedItems: readonly PreparedMessage[],
  summary: ExtractSummary
): ExtractedEntry[] {
  return uncachedItems.map((item) => {
    const aiReport = summary.reports.get(item.id);
    return aiReport !== undefined
      ? fromAiReport(item, aiReport, summary)
      : fromRules(item, summary.circuitOpen);
  });
}

/** Step 2: the Prioritizer sets urgency, reason, priority score and response target. */
export async function runPrioritizeStage(
  entries: readonly ExtractedEntry[],
  ctx: StageContext
): Promise<PrioritizedEntry[]> {
  const outputs = await runPrioritizer(
    entries.map((entry) => ({
      id: entry.item.id,
      maskedText: entry.item.text,
      report: entry.report,
      vulnerableGroups: entry.item.vulnerableGroups
    })),
    agentOptions(ctx)
  );
  const byId = new Map(outputs.map((out) => [out.id, out]));
  return entries.map((entry) => {
    const out = byId.get(entry.item.id)!;
    return {
      ...entry,
      report: { ...entry.report, urgency: out.urgency, reason: out.reason },
      priorityScore: out.priorityScore,
      responseTarget: out.responseTarget,
      prioritizerTrace: out.traceEntry
    };
  });
}

/** Result of the Deduper stage, including outputs for cached items (needed later). */
export interface DedupeStageResult {
  entries: DedupedEntry[];
  byId: Map<string, DeduperItemOutput>;
  stats: DeduperBatchStats;
}

function applyDedupe(
  entry: PrioritizedEntry,
  out: DeduperItemOutput,
  knownIds: ReadonlySet<string>
): DedupedEntry {
  return {
    ...entry,
    report: out.addPossibleDuplicateFlag
      ? { ...entry.report, flags: addFlag(entry.report.flags, "possible_duplicate") }
      : entry.report,
    needsVerification: entry.needsVerification || out.relatedTo.length > 0,
    duplicateOf: out.duplicateOf,
    // Known incidents are always primary, so they never appear as duplicates of a new card.
    duplicates: out.duplicates.filter((id) => !knownIds.has(id)),
    mergeReason: out.mergeReason,
    relatedTo: out.relatedTo,
    relatedReason: out.relatedReason,
    deduperTrace: out.traceEntry
  };
}

/**
 * Step 3: the Deduper merges reports of the same incident.
 * Guardrail: never merges without location evidence (enforced inside the Deduper).
 */
export async function runDedupeStage(
  entries: readonly PrioritizedEntry[],
  extraInputs: { cached: readonly DeduperItemInput[]; known: readonly DeduperItemInput[] },
  ctx: StageContext
): Promise<DedupeStageResult> {
  const fresh: DeduperItemInput[] = entries.map((entry) => ({
    id: entry.item.id,
    maskedText: entry.item.text,
    report: entry.report,
    place: entry.place,
    priorityScore: entry.priorityScore,
    vulnerableGroups: entry.item.vulnerableGroups
  }));
  const outputs = await runDeduper(
    [...fresh, ...extraInputs.cached, ...extraInputs.known],
    agentOptions(ctx)
  );
  const byId = new Map(outputs.map((out) => [out.id, out]));
  const knownIds = new Set(extraInputs.known.map((k) => k.id));
  return {
    entries: entries.map((entry) => applyDedupe(entry, byId.get(entry.item.id)!, knownIds)),
    byId,
    stats: outputs[0]?.batchStats ?? { pairsChecked: 0, merged: 0 }
  };
}

/**
 * Step 4: the Planner suggests teams and resources (suggestions only, never dispatch).
 * Guardrail: boat suggestions are removed when the text has no water words.
 */
export async function runPlanStage(
  entries: readonly DedupedEntry[],
  ctx: StageContext
): Promise<PlannedEntry[]> {
  const outputs = await runPlanner(
    entries.map((entry) => ({
      id: entry.item.id,
      maskedText: entry.item.text,
      report: entry.report,
      priorityScore: entry.priorityScore,
      vulnerableGroups: entry.item.vulnerableGroups,
      duplicateOf: entry.duplicateOf
    })),
    agentOptions(ctx)
  );
  const byId = new Map(outputs.map((out) => [out.id, out]));
  return entries.map((entry) => {
    const out = byId.get(entry.item.id)!;
    const guard = applyPlannerBoatGuardrail(out.suggestions, entry.item.text);
    return {
      ...entry,
      suggestions: guard.suggestions,
      plannerTrace: out.traceEntry,
      boatRemoved: entry.boatRemovedExtractor || guard.removed
    };
  });
}

/** Step 5: the Auditor checks every claim and suggestion against the original text. */
export async function runAuditStage(
  entries: readonly PlannedEntry[],
  ctx: StageContext
): Promise<Map<string, AuditorItemOutput>> {
  const outputs = await runAuditor(
    entries.map((entry) => ({
      id: entry.item.id,
      maskedText: entry.item.text,
      report: entry.report,
      suggestions: entry.suggestions
    })),
    agentOptions(ctx)
  );
  return new Map(outputs.map((out) => [out.id, out]));
}
