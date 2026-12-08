// The Gemini model chain (from env, never hard-coded) and per-model cooldowns after
// rate limits (429) or overload/timeouts (503).

/** Env vars that name the models; GEMINI_MODELS wins, the single-model vars are legacy. */
export interface GeminiEnvInput {
  GEMINI_MODELS?: string;
  GEMINI_MODEL?: string;
  GEMINI_FALLBACK_MODEL?: string;
}

/** A model rests this long after a 429 (rate limit). */
const COOLDOWN_429_MS = 60_000;
/** A model rests this long after a 503 or a timeout. */
const COOLDOWN_503_OR_TIMEOUT_MS = 20_000;

type CooldownReason = "rate_limit" | "unavailable";

/**
 * Reads the model chain in priority order, trimmed and de-duplicated.
 * Uses GEMINI_MODELS (comma-separated) or else GEMINI_MODEL then GEMINI_FALLBACK_MODEL.
 */
export function parseModelChain(env: GeminiEnvInput): string[] {
  const fromList = (env.GEMINI_MODELS ?? "")
    .split(",")
    .map((m) => m.trim())
    .filter((m) => m.length > 0);

  const candidates =
    fromList.length > 0
      ? fromList
      : [env.GEMINI_MODEL, env.GEMINI_FALLBACK_MODEL]
          .map((m) => m?.trim() ?? "")
          .filter((m) => m.length > 0);

  return [...new Set(candidates)];
}

/** Trims the models passed to the client; throws when none are left. */
export function normalizeModels(modelsInput: readonly string[] | string): string[] {
  const list = typeof modelsInput === "string" ? [modelsInput] : modelsInput;
  const models = list.map((m) => m.trim()).filter((m) => m.length > 0);
  if (models.length === 0) {
    throw new Error("createGeminiClient requires at least one model");
  }
  return models;
}

/** Tracks which models are resting, until when, and why. */
export class ModelCooldowns {
  private readonly until = new Map<string, number>();
  private readonly reasons = new Map<string, CooldownReason>();

  constructor(private readonly models: readonly string[]) {}

  /** Models whose cooldown has ended at time `at`, in chain order. */
  eligible(at: number): string[] {
    return this.models.filter((m) => (this.until.get(m) ?? 0) <= at);
  }

  /** Earliest time any model becomes usable again. */
  earliestEnd(): number {
    return Math.min(...this.models.map((m) => this.until.get(m) ?? Number.POSITIVE_INFINITY));
  }

  /** True when every model is resting because of a rate limit. */
  allRateLimited(): boolean {
    return this.models.every((m) => this.reasons.get(m) === "rate_limit");
  }

  /** Starts a 60 s rest after a rate limit. */
  rateLimited(model: string, at: number): void {
    this.until.set(model, at + COOLDOWN_429_MS);
    this.reasons.set(model, "rate_limit");
  }

  /** Starts a 20 s rest after an overload or a timeout. */
  unavailable(model: string, at: number): void {
    this.until.set(model, at + COOLDOWN_503_OR_TIMEOUT_MS);
    this.reasons.set(model, "unavailable");
  }
}
