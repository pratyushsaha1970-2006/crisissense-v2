// Extractor agent: turns raw messages into schema-validated reports with Gemini.
// Small parallel batches share one time budget, and one circuit breaker decides whether
// to try AI at all. Batch logic lives in ./extractor/ (batch, runner).
import { CircuitBreaker } from "../triage/circuitBreaker.js";
import type { LlmClient } from "../triage/llm.js";
import { loadPrompt, type PromptMessageItem } from "../triage/promptBuilder.js";
import type { ExtractedReport } from "../triage/schema.js";
import type { BatchAttemptOutcome } from "./extractor/batch.js";
import { BatchRunner, type RunnerConfig } from "./extractor/runner.js";

export const name = "extractor";
export const version = 2;

const BATCH_SIZE = 4;
const MAX_CONCURRENCY = 3;
const STAGGER_MS = 1_000;
const REQUEST_BUDGET_MS = 55_000;

/** Test hooks and pacing overrides; production uses the defaults. */
export interface ExtractOptions {
  circuitBreaker?: CircuitBreaker;
  requestBudgetMs?: number;
  batchDelayMs?: number;
  staggerMs?: number;
  concurrency?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

/** Reports by message id, which model made each, and why AI was skipped (if it was). */
export interface ExtractSummary {
  reports: Map<string, ExtractedReport>;
  modelsById: Map<string, string>;
  modelsUsed: string[];
  circuitOpen: boolean;
  skipReason?: string;
}

/** Sleep that ends early when the request budget is aborted. */
function abortableSleep(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function circuitOpenReason(breaker: CircuitBreaker): string {
  return `circuit open (${breaker.getFailureCount()} failed requests, retry in ${breaker.getRetryAfterSeconds()} s)`;
}

function emptySummary(circuitOpen: boolean, skipReason?: string): ExtractSummary {
  return {
    reports: new Map(),
    modelsById: new Map(),
    modelsUsed: [],
    circuitOpen,
    ...(skipReason ? { skipReason } : {})
  };
}

/** A promise that resolves as a breaker failure when the budget runs out, aborting the controller. */
function budgetTimer(controller: AbortController, budgetMs: number): Promise<BatchAttemptOutcome> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      controller.abort(new Error(`Triage request budget (${budgetMs}ms) exceeded`));
      resolve({ ok: false, breakerFailure: true, rateLimited: false, busyModelCount: 0 });
    }, budgetMs);
    controller.signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  });
}

function toBatches(items: readonly PromptMessageItem[]): PromptMessageItem[][] {
  const batches: PromptMessageItem[][] = [];
  for (let i = 0; i < items.length; i += BATCH_SIZE) {
    batches.push(items.slice(i, i + BATCH_SIZE));
  }
  return batches;
}

function runnerConfig(
  llm: LlmClient,
  breaker: CircuitBreaker,
  options: ExtractOptions,
  controller: AbortController
): RunnerConfig {
  const now = options.now ?? (() => Date.now());
  const startTime = now();
  const budgetMs = options.requestBudgetMs ?? REQUEST_BUDGET_MS;
  const batchDelayMs = options.batchDelayMs ?? 0;
  const sleep = options.sleep;
  return {
    llm,
    system: loadPrompt(name, version),
    breaker,
    now,
    wait: sleep ? (ms) => sleep(ms) : (ms) => abortableSleep(ms, controller.signal),
    startTime,
    deadline: startTime + budgetMs,
    batchDelayMs,
    staggerMs: options.staggerMs ?? (batchDelayMs > 0 ? 0 : STAGGER_MS),
    signal: controller.signal,
    budgetExpired: budgetTimer(controller, budgetMs)
  };
}

/**
 * Half-open breaker: one trial batch first. Then up to 3 workers take the remaining batches.
 * Stops early if the breaker opens or the trial was only rate limited.
 */
async function runBatches(
  runner: BatchRunner,
  breaker: CircuitBreaker,
  count: number,
  concurrency: number
): Promise<void> {
  let next = 0;
  if (breaker.getState() === "half-open" && count > 0) {
    next = 1;
    await runner.runBatch(0, true);
    if (!runner.hadSuccess && runner.hadRateLimit && !runner.hadBreakerFailure) {
      return;
    }
  }
  if (breaker.isOpen() || next >= count) {
    return;
  }
  const worker = async (): Promise<void> => {
    while (next < count) {
      const index = next;
      next += 1;
      await runner.runBatch(index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, count - next) }, worker));
}

/** Records at most one success or failure per request on the breaker, then explains any skip. */
function finish(runner: BatchRunner, breaker: CircuitBreaker): ExtractSummary {
  if (runner.hadSuccess) {
    breaker.recordSuccess();
  } else if (runner.hadBreakerFailure && !runner.recordedFailure) {
    breaker.recordFailure();
  }
  const openNow = breaker.isOpen();
  let skipReason: string | undefined;
  if (openNow) {
    skipReason = circuitOpenReason(breaker);
  } else if (runner.reports.size === 0 && runner.hadRateLimit) {
    skipReason = `rate limited (${runner.rateLimitBusyCount === 2 ? "both models busy" : "all models busy"})`;
  }
  if (skipReason) {
    console.warn(`[extractor] AI skipped: ${skipReason}`);
  }
  return {
    reports: runner.reports,
    modelsById: runner.modelsById,
    modelsUsed: runner.modelsUsed,
    circuitOpen: openNow,
    ...(skipReason ? { skipReason } : {})
  };
}

/**
 * Extracts reports for all messages that the AI can handle in time.
 * Messages without a report here fall back to the rule backup in the pipeline.
 */
export async function extract(
  items: readonly PromptMessageItem[],
  llm: LlmClient,
  options: ExtractOptions = {}
): Promise<ExtractSummary> {
  const breaker = options.circuitBreaker ?? new CircuitBreaker();
  if (items.length === 0) {
    return emptySummary(breaker.isOpen());
  }
  if (breaker.isOpen()) {
    const skipReason = circuitOpenReason(breaker);
    console.warn(`[extractor] AI skipped: ${skipReason}`);
    return emptySummary(true, skipReason);
  }
  const controller = new AbortController();
  const batches = toBatches(items);
  const runner = new BatchRunner(runnerConfig(llm, breaker, options, controller), batches);
  try {
    await runBatches(
      runner,
      breaker,
      batches.length,
      Math.max(1, options.concurrency ?? MAX_CONCURRENCY)
    );
  } finally {
    controller.abort();
  }
  return finish(runner, breaker);
}

/** Agent entry point used by the pipeline (same as {@link extract}). */
export async function run(
  items: readonly PromptMessageItem[],
  llm: LlmClient,
  options: ExtractOptions = {}
): Promise<ExtractSummary> {
  return extract(items, llm, options);
}
