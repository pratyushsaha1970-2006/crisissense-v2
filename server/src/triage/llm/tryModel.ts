// Tries one model until it answers or fails for good: retries without the schema on a schema
// rejection, steps thinking down on a thinking rejection, and retries the first model once on 503.
// On final failure it puts the model on cooldown and rethrows.
import { invokeSingleAttempt, type GenerateContentFn } from "./attempt.js";
import {
  abortError,
  formatAttemptReason,
  isAttemptTimeout,
  isRateLimitError,
  isSchemaRejectionError,
  isThinkingRejectionError,
  isUnavailableError
} from "./errors.js";
import type { ModelCooldowns } from "./modelChain.js";
import {
  downgradeThinkingPref,
  initialThinkingPref,
  rememberThinkingPref,
  type ModelThinkingPref
} from "./thinking.js";
import type { ThinkingLevel } from "@google/genai";
import type { LlmGenerateJsonArgs } from "../llm.js";

/** No single attempt may take longer than this. */
const MAX_ATTEMPT_TIMEOUT_MS = 20_000;
/** The first model gets one 503 retry only if more than this much budget is left. */
const FIRST_MODEL_503_MIN_BUDGET_MS = 25_000;

/** Client-wide dependencies shared by every call. */
export interface ClientContext {
  apiKey: string;
  generateContent: GenerateContentFn;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  retry503DelayMs: number;
  jitterMs: () => number;
  defaultThinkingLevel: ThinkingLevel;
  cooldowns: ModelCooldowns;
}

/** Where this model sits in the current call. */
export interface ModelSlot {
  model: string;
  isFirstInChain: boolean;
  callDeadline: number;
  /** Models still to try including this one; the remaining budget is shared between them. */
  modelsLeft: number;
}

interface AttemptState {
  includeSchema: boolean;
  schemaRetried: boolean;
  thinking: ModelThinkingPref;
  first503Retried: boolean;
  attempt: number;
}

function attemptTimeout(ctx: ClientContext, slot: ModelSlot): number {
  const remaining = slot.callDeadline - ctx.now();
  if (remaining <= 0) {
    throw Object.assign(new Error("Request budget exceeded"), { isAttemptTimeout: true });
  }
  return Math.max(1, Math.min(MAX_ATTEMPT_TIMEOUT_MS, Math.floor(remaining / slot.modelsLeft)));
}

/** Changes the state for a free retry (schema or thinking); false if the error has none. */
function adjustForRetry(
  err: unknown,
  timedOut: boolean,
  state: AttemptState,
  model: string
): boolean {
  if (timedOut) {
    return false;
  }
  if (state.includeSchema && !state.schemaRetried && isSchemaRejectionError(err)) {
    console.warn("[llm] schema rejected, retrying in JSON-only mode");
    state.includeSchema = false;
    state.schemaRetried = true;
    return true;
  }
  if (state.thinking.mode === "level" && isThinkingRejectionError(err)) {
    state.thinking = downgradeThinkingPref(state.thinking);
    const next = state.thinking.mode === "level" ? "with level LOW" : "without thinkingConfig";
    console.warn(`[llm] model=${model} thinking rejected, retrying ${next}`);
    rememberThinkingPref(model, state.thinking);
    return true;
  }
  return false;
}

/** Waits and returns true when the first model in the chain deserves one 503 retry. */
async function retryFirstModel503(
  ctx: ClientContext,
  slot: ModelSlot,
  state: AttemptState,
  failure: { err: unknown; timedOut: boolean }
): Promise<boolean> {
  const remaining = slot.callDeadline - ctx.now();
  const eligible =
    !failure.timedOut &&
    slot.isFirstInChain &&
    !state.first503Retried &&
    isUnavailableError(failure.err) &&
    remaining > FIRST_MODEL_503_MIN_BUDGET_MS;
  if (!eligible) {
    return false;
  }
  state.first503Retried = true;
  await ctx.sleep(ctx.retry503DelayMs + ctx.jitterMs());
  return true;
}

function startCooldown(ctx: ClientContext, model: string, err: unknown, timedOut: boolean): void {
  if (isRateLimitError(err)) {
    ctx.cooldowns.rateLimited(model, ctx.now());
  } else if (timedOut || isUnavailableError(err)) {
    ctx.cooldowns.unavailable(model, ctx.now());
  }
}

/**
 * Calls one model, retrying where a retry can help.
 * @returns the response text; throws the last error after putting the model on cooldown
 */
export async function tryModel(
  ctx: ClientContext,
  slot: ModelSlot,
  args: LlmGenerateJsonArgs
): Promise<string> {
  const state: AttemptState = {
    includeSchema: true,
    schemaRetried: false,
    thinking: initialThinkingPref(slot.model, ctx.defaultThinkingLevel),
    first503Retried: false,
    attempt: 0
  };

  for (;;) {
    if (args.signal?.aborted) {
      throw abortError(args.signal);
    }
    const timeoutMs = attemptTimeout(ctx, slot);
    state.attempt += 1;
    try {
      const text = await invokeSingleAttempt(ctx.generateContent, {
        model: slot.model,
        system: args.system,
        user: args.user,
        jsonSchema: args.jsonSchema,
        signal: args.signal,
        timeoutMs,
        includeSchema: state.includeSchema,
        thinking: state.thinking
      });
      rememberThinkingPref(slot.model, state.thinking);
      return text;
    } catch (err) {
      if (args.signal?.aborted) {
        throw err;
      }
      const timedOut = isAttemptTimeout(err);
      const reason = formatAttemptReason(err, timedOut, ctx.apiKey);
      console.warn(`[llm] model=${slot.model} attempt=${state.attempt} failed: ${reason}`);
      if (adjustForRetry(err, timedOut, state, slot.model)) {
        continue;
      }
      if (await retryFirstModel503(ctx, slot, state, { err, timedOut })) {
        continue;
      }
      startCooldown(ctx, slot.model, err, timedOut);
      throw err;
    }
  }
}
