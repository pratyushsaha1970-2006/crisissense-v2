// The five-agent triage pipeline: Extractor -> Prioritizer -> Deduper -> Planner -> Auditor.
// Each stage uses AI while it is allowed and healthy, and deterministic rules otherwise.
// Helpers live in ./pipeline/ (prepare, finalize, stages, assemble, cache, types).
import { CircuitBreaker } from "../triage/circuitBreaker.js";
import type { LlmClient } from "../triage/llm.js";
import { batchMode, buildFreshResults, collectResults, ModelTracker } from "./pipeline/assemble.js";
import { defaultTriageCache } from "./pipeline/cache.js";
import {
  cachedDeduperInputs,
  isPipelineAiAgentsEnabled,
  prepareKnownInputs,
  prepareMessages,
  splitCacheHits
} from "./pipeline/prepare.js";
import {
  runAuditStage,
  runDedupeStage,
  runExtractStage,
  runPlanStage,
  runPrioritizeStage,
  toExtractedEntries
} from "./pipeline/stages.js";
import {
  PROMPT_VERSION,
  type PipelineOptions,
  type PipelineOutput,
  type StageContext
} from "./pipeline/types.js";

export { TriageCache, type CachedTriageEntry, type TriageCacheOptions } from "./pipeline/cache.js";
export type {
  GroundingStat,
  PipelineOptions,
  PipelineOutput,
  TriageMeta
} from "./pipeline/types.js";

/** Whole-request time budget, kept under the 60 s serverless limit. */
const DEFAULT_REQUEST_BUDGET_MS = 55_000;
/** Follow-up agents only call the AI if at least this much of the budget is left. */
const MIN_REMAINING_FOR_AGENT_AI_MS = 12_000;

/** Empties the process-wide triage cache (used by tests and the eval). */
export function clearTriageCache(): void {
  defaultTriageCache.clear();
}

/**
 * Triages a batch of raw citizen messages.
 * @param messages raw text, one message per entry (sanitised and PII-masked here)
 * @param llm Gemini client, or null for rule-backup only
 * @returns one result per message in input order, batch meta and grounding stats
 */
export async function runPipeline(
  messages: readonly string[],
  llm: LlmClient | null,
  options: PipelineOptions = {}
): Promise<PipelineOutput> {
  const now = options.now ?? (() => Date.now());
  const budgetMs =
    options.requestBudgetMs ?? options.extractOptions?.requestBudgetMs ?? DEFAULT_REQUEST_BUDGET_MS;
  const deadline = now() + budgetMs;
  const aiAgentsEnabled = isPipelineAiAgentsEnabled(options.pipelineAiAgents);
  const items = prepareMessages(messages, aiAgentsEnabled);
  const circuitBreaker = options.circuitBreaker ?? new CircuitBreaker();
  const cache = options.cache ?? defaultTriageCache;
  const { cachedHits, uncachedItems } = splitCacheHits(items, cache, llm);

  const ctx: StageContext = { llm, now, deadline, canUseAi: () => false };
  const extractSummary = await runExtractStage(uncachedItems, ctx, {
    extractOptions: options.extractOptions,
    circuitBreaker
  });
  ctx.canUseAi = () =>
    aiAgentsEnabled &&
    llm !== null &&
    extractSummary.reports.size > 0 &&
    !extractSummary.circuitOpen &&
    deadline - now() >= MIN_REMAINING_FOR_AGENT_AI_MS;

  const prioritized = await runPrioritizeStage(
    toExtractedEntries(uncachedItems, extractSummary),
    ctx
  );
  const known = prepareKnownInputs(options.knownIncidents ?? [], items);
  const cached = cachedDeduperInputs(items, cachedHits, known.length > 0);
  const deduped = await runDedupeStage(prioritized, { cached, known }, ctx);
  const planned = await runPlanStage(deduped.entries, ctx);
  const auditById = await runAuditStage(planned, ctx);

  const models = new ModelTracker();
  const fresh = buildFreshResults(planned, auditById, { cache, models });
  const collected = collectResults(items, { cachedHits, fresh, dedupeById: deduped.byId }, models);
  const skipReason = extractSummary.skipReason;

  return {
    results: collected.results,
    meta: {
      promptVersion: PROMPT_VERSION,
      aiConfigured: llm !== null,
      aiResults: collected.aiResults,
      fallbackResults: collected.fallbackResults,
      cached: collected.cachedCount,
      modelsUsed: models.list,
      mode: batchMode(collected.aiResults, collected.results.length),
      circuitOpen: extractSummary.circuitOpen,
      ...(skipReason ? { skipReason } : {}),
      deduperStats: deduped.stats
    },
    groundingStats: collected.groundingStats
  };
}
