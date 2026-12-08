// Runs all Extractor batches for one request: paced workers, a shared time budget,
// split-and-retry of failed batches, and the half-open circuit-breaker trial.
import type { CircuitBreaker } from "../../triage/circuitBreaker.js";
import type { LlmClient } from "../../triage/llm.js";
import type { PromptMessageItem } from "../../triage/promptBuilder.js";
import type { ExtractedReport } from "../../triage/schema.js";
import { extractBatch, type BatchAttemptOutcome } from "./batch.js";

/** A multi-message batch that failed is retried one by one only if this much time is left. */
const SPLIT_MIN_BUDGET_MS = 10_000;
const DEFAULT_BUSY_MODEL_COUNT = 2;

/** Fixed settings for one request's run. */
export interface RunnerConfig {
  llm: LlmClient;
  system: string;
  breaker: CircuitBreaker;
  now: () => number;
  wait: (ms: number) => Promise<void>;
  startTime: number;
  deadline: number;
  batchDelayMs: number;
  staggerMs: number;
  signal: AbortSignal;
  /** Resolves with a breaker failure when the whole request budget runs out. */
  budgetExpired: Promise<BatchAttemptOutcome>;
}

type BatchResult = { breakerFailure: boolean; rateLimited: boolean };

/** Collects results and failure signals across all batches of one request. */
export class BatchRunner {
  readonly reports = new Map<string, ExtractedReport>();
  readonly modelsById = new Map<string, string>();
  readonly modelsUsed: string[] = [];
  hadSuccess = false;
  hadBreakerFailure = false;
  hadRateLimit = false;
  rateLimitBusyCount = DEFAULT_BUSY_MODEL_COUNT;
  /** True once the half-open trial already recorded its failure on the breaker. */
  recordedFailure = false;

  constructor(
    private readonly cfg: RunnerConfig,
    private readonly batches: readonly PromptMessageItem[][]
  ) {}

  /** Milliseconds left for the next call, or null when the run must stop. */
  private remaining(): number | null {
    const left = this.cfg.deadline - this.cfg.now();
    return left > 0 && !this.cfg.signal.aborted && !this.cfg.breaker.isOpen() ? left : null;
  }

  /** Paces batch starts: a fixed delay between batches, or a stagger from the start time. */
  private async pace(index: number): Promise<void> {
    if (index === 0) {
      return;
    }
    const { batchDelayMs, staggerMs, startTime, deadline, now } = this.cfg;
    let waitMs = 0;
    if (batchDelayMs > 0) {
      waitMs = Math.min(batchDelayMs, Math.max(0, deadline - now()));
    } else if (staggerMs > 0) {
      waitMs = startTime + index * staggerMs - now();
    }
    if (waitMs > 0) {
      await this.cfg.wait(waitMs);
    }
  }

  private record(outcome: Extract<BatchAttemptOutcome, { ok: true }>): void {
    this.hadSuccess = true;
    if (!this.modelsUsed.includes(outcome.modelUsed)) {
      this.modelsUsed.push(outcome.modelUsed);
    }
    for (const [id, report] of outcome.reports) {
      this.reports.set(id, report);
      this.modelsById.set(id, outcome.modelUsed);
    }
  }

  private call(
    batch: readonly PromptMessageItem[],
    label: string,
    timeoutMs: number
  ): Promise<BatchAttemptOutcome> {
    const call = {
      label,
      system: this.cfg.system,
      llm: this.cfg.llm,
      signal: this.cfg.signal,
      timeoutMs
    };
    return Promise.race([extractBatch(batch, call), this.cfg.budgetExpired]);
  }

  /** Retries a failed batch one message at a time; true if any message then succeeded. */
  private async splitRetry(
    batch: readonly PromptMessageItem[],
    index: number,
    result: BatchResult
  ): Promise<boolean> {
    let anySucceeded = false;
    for (const [j, item] of batch.entries()) {
      const timeoutMs = this.remaining();
      if (timeoutMs === null) {
        break;
      }
      const outcome = await this.call([item], `${index + 1}.${j + 1}`, timeoutMs);
      if (outcome.ok) {
        anySucceeded = true;
        this.record(outcome);
        continue;
      }
      result.breakerFailure ||= outcome.breakerFailure;
      if (outcome.rateLimited) {
        result.rateLimited = true;
        this.rateLimitBusyCount = outcome.busyModelCount;
      }
    }
    return anySucceeded;
  }

  private recordFailure(result: BatchResult, isHalfOpenTrial: boolean): void {
    if (result.breakerFailure) {
      this.hadBreakerFailure = true;
      if (isHalfOpenTrial && !this.recordedFailure) {
        this.cfg.breaker.recordFailure();
        this.recordedFailure = true;
      }
    } else if (result.rateLimited) {
      this.hadRateLimit = true;
    }
  }

  /** Runs one batch (and its split retry). The half-open trial reports straight to the breaker. */
  async runBatch(index: number, isHalfOpenTrial = false): Promise<void> {
    await this.pace(index);
    const timeoutMs = this.remaining();
    if (timeoutMs === null) {
      return;
    }
    const batch = this.batches[index]!;
    const outcome = await this.call(batch, String(index + 1), timeoutMs);
    if (outcome.ok) {
      this.record(outcome);
      if (isHalfOpenTrial) {
        this.cfg.breaker.recordSuccess();
      }
      return;
    }
    const result: BatchResult = {
      breakerFailure: outcome.breakerFailure,
      rateLimited: outcome.rateLimited
    };
    if (outcome.rateLimited) {
      this.rateLimitBusyCount = outcome.busyModelCount;
    }
    const canSplit = batch.length > 1 && this.cfg.deadline - this.cfg.now() >= SPLIT_MIN_BUDGET_MS;
    if (canSplit && !this.cfg.signal.aborted && !this.cfg.breaker.isOpen()) {
      if (await this.splitRetry(batch, index, result)) {
        if (isHalfOpenTrial) {
          this.cfg.breaker.recordSuccess();
        }
        return;
      }
    }
    this.recordFailure(result, isHalfOpenTrial);
  }
}
