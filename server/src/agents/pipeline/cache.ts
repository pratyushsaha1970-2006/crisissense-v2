// In-memory LRU cache of AI-produced triage results, keyed by prompt version + masked text.
import { createHash } from "node:crypto";
import type {
  ExtractedReport,
  PlaceRef,
  ResourceSuggestion,
  ResponseTarget,
  TraceEntry
} from "../../triage/schema.js";
import { PROMPT_VERSION } from "./types.js";

const DEFAULT_CACHE_MAX_ENTRIES = 200;
const DEFAULT_CACHE_TTL_MS = 15 * 60 * 1000;

/** Tuning for {@link TriageCache}; all fields optional, defaults: 200 entries, 15 min TTL. */
export interface TriageCacheOptions {
  maxEntries?: number;
  ttlMs?: number;
  now?: () => number;
}

/** One cached AI result, with the grounding numbers needed to rebuild eval stats on a hit. */
export interface CachedTriageEntry {
  report: ExtractedReport;
  needsVerification: boolean;
  verificationReasons: string[];
  priorityScore: number;
  responseTarget: ResponseTarget;
  place: PlaceRef | null;
  suggestions: ResourceSuggestion[];
  trace: TraceEntry[];
  modelUsed: string;
  groundRemovals: number;
  assertedFacts: number;
  expiresAt: number;
}

/**
 * Small LRU + TTL cache. Values are deep-copied on write so callers can't mutate cached state.
 * Only AI results are cached; rule-backup results are cheap to recompute.
 */
export class TriageCache {
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly store = new Map<string, CachedTriageEntry>();

  constructor(options: TriageCacheOptions = {}) {
    this.maxEntries = options.maxEntries ?? DEFAULT_CACHE_MAX_ENTRIES;
    this.ttlMs = options.ttlMs ?? DEFAULT_CACHE_TTL_MS;
    this.now = options.now ?? (() => Date.now());
  }

  /** Number of live (not yet evicted) entries. */
  get size(): number {
    return this.store.size;
  }

  /** Returns a fresh entry and marks it most recently used, or undefined if missing or expired. */
  get(key: string): CachedTriageEntry | undefined {
    const entry = this.store.get(key);
    if (!entry) {
      return undefined;
    }

    if (this.now() >= entry.expiresAt) {
      this.store.delete(key);
      return undefined;
    }

    this.store.delete(key);
    this.store.set(key, entry);
    return entry;
  }

  /** Stores a copy of the value, evicting the least recently used entry when full. */
  set(key: string, value: Omit<CachedTriageEntry, "expiresAt">): void {
    if (this.maxEntries <= 0) {
      return;
    }

    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }

    this.store.set(key, {
      ...value,
      report: cloneReport(value.report),
      verificationReasons: [...value.verificationReasons],
      place: value.place ? { ...value.place } : null,
      suggestions: value.suggestions.map((s) => ({ ...s })),
      trace: value.trace.map((entry) => ({ ...entry })),
      expiresAt: this.now() + this.ttlMs
    });
  }

  /** Drops every entry. */
  clear(): void {
    this.store.clear();
  }
}

/** Copies a report (arrays included), optionally giving it a new id. */
export function cloneReport(report: ExtractedReport, overrideId?: string): ExtractedReport {
  return {
    ...report,
    id: overrideId ?? report.id,
    injuries: [...report.injuries],
    resourcesNeeded: [...report.resourcesNeeded],
    evidence: [...report.evidence],
    flags: [...report.flags]
  };
}

/** SHA-256 cache key; includes prompt version and agent mode so either change misses the cache. */
export function makeCacheKey(maskedText: string, aiAgentsOn: boolean): string {
  const modeTag = aiAgentsOn ? "agents-on" : "agents-off";
  return createHash("sha256").update(`${PROMPT_VERSION}:${modeTag}\0${maskedText}`).digest("hex");
}

/** Process-wide cache used when the caller does not pass its own. */
export const defaultTriageCache = new TriageCache();
