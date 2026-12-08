// Per-model thinking settings. Some models reject a thinking level; we step down
// (configured level -> LOW -> no thinking config) and remember what worked per model.
import { ThinkingLevel } from "@google/genai";

/** Either a thinking level to send, or no thinking config at all. */
export type ModelThinkingPref = { mode: "level"; level: ThinkingLevel } | { mode: "none" };

const LEVELS: Readonly<Record<string, ThinkingLevel>> = {
  MINIMAL: ThinkingLevel.MINIMAL,
  LOW: ThinkingLevel.LOW,
  MEDIUM: ThinkingLevel.MEDIUM,
  HIGH: ThinkingLevel.HIGH,
  XHIGH: ThinkingLevel.XHIGH
};

// Remembers the working thinking setting per model for the life of the process.
const processThinkingPrefs = new Map<string, ModelThinkingPref>();

/** Forgets every remembered per-model thinking setting (tests use this). */
export function clearModelThinkingCache(): void {
  processThinkingPrefs.clear();
}

/** Maps GEMINI_THINKING ("minimal" ... "xhigh", any case) to a level; unknown values -> MINIMAL. */
export function resolveThinkingLevel(raw?: string): ThinkingLevel {
  const normalized = (raw ?? "minimal").trim().toUpperCase();
  return LEVELS[normalized] ?? ThinkingLevel.MINIMAL;
}

/** The remembered setting for a model, or the configured default level. */
export function initialThinkingPref(model: string, defaultLevel: ThinkingLevel): ModelThinkingPref {
  return processThinkingPrefs.get(model) ?? { mode: "level", level: defaultLevel };
}

/** Remembers a setting that worked (or the next one to try) for a model. */
export function rememberThinkingPref(model: string, pref: ModelThinkingPref): void {
  processThinkingPrefs.set(model, pref);
}

/** The next, less demanding setting after a thinking rejection: any level -> LOW -> none. */
export function downgradeThinkingPref(
  pref: ModelThinkingPref & { mode: "level" }
): ModelThinkingPref {
  return pref.level !== ThinkingLevel.LOW
    ? { mode: "level", level: ThinkingLevel.LOW }
    : { mode: "none" };
}
