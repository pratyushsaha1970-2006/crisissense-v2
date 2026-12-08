// Gemini client used by every agent: walks the model chain, skips models on cooldown,
// shares the time budget between models and always returns JSON text or throws.
// Pieces live in ./llm/ (errors, thinking, modelChain, attempt, tryModel).
import { GoogleGenAI } from "@google/genai";
import type { GenerateContentFn } from "./llm/attempt.js";
import { abortError, isRateLimitFailFastError } from "./llm/errors.js";
import { ModelCooldowns, normalizeModels } from "./llm/modelChain.js";
import { resolveThinkingLevel } from "./llm/thinking.js";
import { tryModel, type ClientContext } from "./llm/tryModel.js";

export { isBreakerFailureError, isRateLimitFailFastError } from "./llm/errors.js";
export { parseModelChain, type GeminiEnvInput } from "./llm/modelChain.js";
export { clearModelThinkingCache } from "./llm/thinking.js";

/** One structured-output request from an agent. */
export interface LlmGenerateJsonArgs {
  system: string;
  user: string;
  jsonSchema: object;
  timeoutMs: number;
  signal?: AbortSignal;
}

/** The JSON text and which model produced it (recorded in the decision trail). */
export interface LlmGenerateJsonResult {
  text: string;
  modelUsed: string;
}

/** The only LLM interface agents depend on, so tests can pass a fake. */
export interface LlmClient {
  generateJson(args: LlmGenerateJsonArgs): Promise<LlmGenerateJsonResult>;
}

/** Test hooks and overrides; production uses the defaults. */
export interface GeminiClientOptions {
  thinking?: string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  retry503DelayMs?: number;
  jitterMs?: () => number;
  generateContent?: GenerateContentFn;
}

const FIRST_MODEL_503_RETRY_DELAY_MS = 1_500;
/** When every model is resting, only wait if this much budget would still be left. */
const COOLDOWN_WAIT_RESERVE_MS = 8_000;
const DEFAULT_MAX_JITTER_MS = 250;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function defaultJitter(): number {
  return Math.floor(Math.random() * DEFAULT_MAX_JITTER_MS);
}

/**
 * Picks the models that may be tried now. If all are resting, waits for the first one to
 * come back when the budget allows; otherwise throws a fail-fast rate-limit error.
 */
async function eligibleModels(
  ctx: ClientContext,
  models: readonly string[],
  call: { args: LlmGenerateJsonArgs; startTime: number }
): Promise<string[]> {
  const { args, startTime } = call;
  let eligible = ctx.cooldowns.eligible(startTime);
  if (eligible.length > 0) {
    return eligible;
  }
  const waitMs = Math.max(0, ctx.cooldowns.earliestEnd() - startTime);
  if (waitMs < args.timeoutMs - COOLDOWN_WAIT_RESERVE_MS && !args.signal?.aborted) {
    await ctx.sleep(waitMs);
    if (args.signal?.aborted) {
      throw abortError(args.signal);
    }
    eligible = ctx.cooldowns.eligible(ctx.now());
  }
  if (eligible.length === 0) {
    throw Object.assign(new Error("All Gemini models are in cooldown"), {
      isRateLimitFailFast: true,
      allRateLimited: ctx.cooldowns.allRateLimited(),
      busyModelCount: models.length
    });
  }
  return eligible;
}

/** Final error after every eligible model failed; marked fail-fast when all were rate limits. */
function chainFailure(errors: readonly unknown[], modelCount: number): Error {
  const last = errors[errors.length - 1];
  const finalError = last instanceof Error ? last : new Error("All Gemini models failed");
  if (errors.length > 0 && errors.every((e) => isRateLimitFailFastError(e))) {
    Object.assign(finalError, { isRateLimitFailFast: true, busyModelCount: modelCount });
  }
  return finalError;
}

/**
 * Creates the Gemini client. The API key stays on the server; model names come from env.
 * @param modelsInput model chain in priority order (or a single model name)
 */
export function createGeminiClient(
  apiKey: string,
  modelsInput: readonly string[] | string,
  options: GeminiClientOptions = {}
): LlmClient {
  const models = normalizeModels(modelsInput);
  const ai = options.generateContent ? null : new GoogleGenAI({ apiKey });
  const ctx: ClientContext = {
    apiKey,
    generateContent: options.generateContent ?? ((params) => ai!.models.generateContent(params)),
    now: options.now ?? (() => Date.now()),
    sleep: options.sleep ?? defaultSleep,
    retry503DelayMs: options.retry503DelayMs ?? FIRST_MODEL_503_RETRY_DELAY_MS,
    jitterMs: options.jitterMs ?? defaultJitter,
    defaultThinkingLevel: resolveThinkingLevel(options.thinking ?? process.env.GEMINI_THINKING),
    cooldowns: new ModelCooldowns(models)
  };

  return {
    async generateJson(args: LlmGenerateJsonArgs): Promise<LlmGenerateJsonResult> {
      const startTime = ctx.now();
      const callDeadline = startTime + args.timeoutMs;
      const eligible = await eligibleModels(ctx, models, { args, startTime });
      const errors: unknown[] = [];
      for (const [i, model] of eligible.entries()) {
        if (args.signal?.aborted) {
          throw abortError(args.signal);
        }
        const slot = {
          model,
          isFirstInChain: model === models[0],
          callDeadline,
          modelsLeft: eligible.length - i
        };
        try {
          return { text: await tryModel(ctx, slot, args), modelUsed: model };
        } catch (err) {
          errors.push(err);
        }
      }
      throw chainFailure(errors, models.length);
    }
  };
}
