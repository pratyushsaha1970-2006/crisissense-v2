// Paced live-AI eval: one message per request, spaced to stay under the free-tier rate limit,
// then up to two retry passes for messages that fell back to the rule backup.
import type { LlmClient } from "../../server/src/triage/llm.js";
import {
  triage,
  TriageCache,
  type TriageOptions,
  type TriageOutput
} from "../../server/src/triage/triageService.js";
import type { LabelledItem } from "./dataset.js";

const MIN_STEP_DELAY_MS = 5_000;
const DEFAULT_RETRY_PAUSE_MS = 60_000;
const DEFAULT_RETRY_PASSES = 2;
const SINGLE_REQUEST_BUDGET_MS = 90_000;

/** Test hooks and pacing overrides. */
export interface AiEvalPacingOptions {
  triageFn?: (
    messages: readonly string[],
    llm: LlmClient | null,
    options?: TriageOptions
  ) => Promise<TriageOutput>;
  sleepFn?: (ms: number) => Promise<void>;
  minDelayMs?: number;
  retryPauseMs?: number;
  maxRetryPasses?: number;
  logFn?: (message: string) => void;
}

/** Delay between requests for a requests-per-minute limit, never below the minimum. */
export function parseRpmDelayMs(rawRpm?: string, minDelayMs = MIN_STEP_DELAY_MS): number {
  const parsed = Number(rawRpm);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return minDelayMs;
  }
  return Math.max(minDelayMs, Math.ceil(60_000 / parsed));
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Results filled in place, one slot per labelled item. */
class EvalRun {
  readonly results: TriageOutput["results"];
  readonly groundingStats: TriageOutput["groundingStats"];
  readonly modelsUsed = new Set<string>();
  promptVersion: TriageOutput["meta"]["promptVersion"] = "extractor.v2";

  constructor(
    private readonly items: readonly LabelledItem[],
    private readonly llm: LlmClient | null,
    private readonly triageFn: NonNullable<AiEvalPacingOptions["triageFn"]>
  ) {
    this.results = new Array(items.length);
    this.groundingStats = new Array(items.length);
  }

  /** Triages one item on its own (no cache) and stores it under id m<index+1>. */
  async runSingle(idx: number): Promise<void> {
    const out = await this.triageFn([this.items[idx]!.text], this.llm, {
      cache: new TriageCache({ maxEntries: 0 }),
      extractOptions: { concurrency: 1, requestBudgetMs: SINGLE_REQUEST_BUDGET_MS }
    });
    this.promptVersion = out.meta.promptVersion;
    out.meta.modelsUsed.forEach((m) => this.modelsUsed.add(m));
    const id = `m${idx + 1}`;
    const res = out.results[0]!;
    this.results[idx] = { ...res, id, report: { ...res.report, id } };
    this.groundingStats[idx] = { ...out.groundingStats[0]!, id };
  }

  /** AI vs fallback counts over the first `processed` items. */
  counts(processed = this.items.length): { ai: number; fallback: number } {
    const ai = this.results.slice(0, processed).filter((r) => r?.source === "ai").length;
    return { ai, fallback: processed - ai };
  }

  fallbackIndices(): number[] {
    return this.items.map((_, i) => i).filter((i) => this.results[i]?.source === "fallback");
  }
}

async function runPaced(
  indices: readonly number[],
  run: EvalRun,
  pace: { sleepFn: (ms: number) => Promise<void>; stepDelayMs: number },
  onEach?: (done: number) => void
): Promise<void> {
  for (const [k, idx] of indices.entries()) {
    if (k > 0 && pace.stepDelayMs > 0) {
      await pace.sleepFn(pace.stepDelayMs);
    }
    await run.runSingle(idx);
    onEach?.(k + 1);
  }
}

function toOutput(run: EvalRun, total: number, llm: LlmClient | null): TriageOutput {
  const { ai, fallback } = run.counts();
  return {
    results: run.results,
    groundingStats: run.groundingStats,
    meta: {
      promptVersion: run.promptVersion,
      aiConfigured: llm !== null,
      aiResults: ai,
      fallbackResults: fallback,
      cached: 0,
      modelsUsed: Array.from(run.modelsUsed),
      mode: ai === total ? "ai" : ai > 0 ? "partial" : "backup",
      circuitOpen: false
    }
  };
}

/** Runs the labelled set against live AI with pacing and retry passes; logs progress. */
export async function runAiEvalWithPacing(
  items: readonly LabelledItem[],
  llm: LlmClient | null,
  options: AiEvalPacingOptions = {}
): Promise<TriageOutput> {
  const sleepFn = options.sleepFn ?? defaultSleep;
  const pace = {
    sleepFn,
    stepDelayMs: options.minDelayMs ?? parseRpmDelayMs(process.env.GEMINI_RPM)
  };
  const retryPauseMs = options.retryPauseMs ?? DEFAULT_RETRY_PAUSE_MS;
  const log = options.logFn ?? ((msg: string) => console.info(msg));
  const run = new EvalRun(items, llm, options.triageFn ?? triage);
  const total = items.length;

  await runPaced(
    items.map((_, i) => i),
    run,
    pace,
    (done) => {
      const { ai, fallback } = run.counts(done);
      log(`Pass 1 (${done}/${total}): AI ${ai}/${total}, fallback ${fallback}`);
    }
  );
  for (let pass = 1; pass <= (options.maxRetryPasses ?? DEFAULT_RETRY_PASSES); pass += 1) {
    const retry = run.fallbackIndices();
    if (retry.length === 0) {
      break;
    }
    if (retryPauseMs > 0) {
      log(
        `Pausing ${Math.round(retryPauseMs / 1000)}s before retry pass ${pass} for ${retry.length} fallback items...`
      );
      await sleepFn(retryPauseMs);
    }
    await runPaced(retry, run, pace);
    const { ai, fallback } = run.counts();
    log(`Retry pass ${pass}: AI ${ai}/${total}, fallback ${fallback}`);
  }
  const final = run.counts();
  log(`AI ${final.ai}/${total}, fallback ${final.fallback}`);
  return toOutput(run, total, llm);
}
