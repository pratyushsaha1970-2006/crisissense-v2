// Input preparation: sanitise, mask PII and scan every message once; split cache hits;
// and turn earlier-wave incidents into Deduper inputs for cross-wave matching.
import { scanInjection } from "../../security/injectionScanner.js";
import { maskPII } from "../../security/pii.js";
import { scanPrank } from "../../security/prankScanner.js";
import { sanitizeInput } from "../../security/sanitize.js";
import { detectVulnerableGroups } from "../../security/vulnerability.js";
import { ruleBasedReport } from "../../triage/fallback.js";
import type { LlmClient } from "../../triage/llm.js";
import type { KnownIncident } from "../../triage/schema.js";
import type { DeduperItemInput } from "../deduper.js";
import { cloneReport, makeCacheKey, type CachedTriageEntry, type TriageCache } from "./cache.js";
import { finalizeExtractedReport } from "./finalize.js";
import type { PreparedMessage } from "./types.js";

/** Known incidents sort first in the Deduper so they always stay the primary card. */
const KNOWN_INCIDENT_PRIORITY = 100;

/** Reads PIPELINE_AI_AGENTS ("off" disables AI for agents after the Extractor). */
export function isPipelineAiAgentsEnabled(override?: boolean): boolean {
  if (override !== undefined) {
    return override;
  }
  const raw = process.env.PIPELINE_AI_AGENTS?.trim().toLowerCase();
  return raw !== "off";
}

/** Sanitises, masks PII and runs the deterministic scanners. Ids are m1, m2, ... */
export function prepareMessages(
  messages: readonly string[],
  aiAgentsOn: boolean
): PreparedMessage[] {
  return messages.map((message, index) => {
    const masked = maskPII(sanitizeInput(message));
    return {
      id: `m${index + 1}`,
      text: masked,
      cacheKey: makeCacheKey(masked, aiAgentsOn),
      injection: scanInjection(masked),
      prank: scanPrank(masked),
      vulnerableGroups: detectVulnerableGroups(masked)
    };
  });
}

/** Separates cache hits from messages that still need the agents. No cache without an LLM. */
export function splitCacheHits(
  items: readonly PreparedMessage[],
  cache: TriageCache,
  llm: LlmClient | null
): { cachedHits: Map<string, CachedTriageEntry>; uncachedItems: PreparedMessage[] } {
  const cachedHits = new Map<string, CachedTriageEntry>();
  const uncachedItems: PreparedMessage[] = [];
  for (const item of items) {
    const hit = llm !== null ? cache.get(item.cacheKey) : undefined;
    if (hit !== undefined) {
      cachedHits.set(item.id, hit);
    } else {
      uncachedItems.push(item);
    }
  }
  return { cachedHits, uncachedItems };
}

/**
 * Turns incidents from earlier waves into Deduper inputs. They go through the same
 * sanitising, masking and rule extraction as new text, and are only used for matching.
 */
export function prepareKnownInputs(
  knownIncidents: readonly KnownIncident[],
  items: readonly PreparedMessage[]
): DeduperItemInput[] {
  const newItemIds = new Set(items.map((item) => item.id));
  return knownIncidents
    .filter((ki) => !newItemIds.has(ki.id))
    .map((ki) => {
      const masked = maskPII(sanitizeInput(ki.text));
      const scans = { injection: scanInjection(masked), prank: scanPrank(masked) };
      const finalized = finalizeExtractedReport(
        ruleBasedReport(ki.id, masked),
        masked,
        "fallback",
        {
          baseReasons: [],
          scans
        }
      );
      return {
        id: ki.id,
        maskedText: masked,
        report: finalized.report,
        place: finalized.place,
        priorityScore: KNOWN_INCIDENT_PRIORITY,
        vulnerableGroups: detectVulnerableGroups(masked),
        isKnown: true
      };
    });
}

/** Cache hits only need to join the Deduper when there are known incidents to match against. */
export function cachedDeduperInputs(
  items: readonly PreparedMessage[],
  cachedHits: ReadonlyMap<string, CachedTriageEntry>,
  hasKnownIncidents: boolean
): DeduperItemInput[] {
  if (!hasKnownIncidents) {
    return [];
  }
  return items.flatMap((item) => {
    const hit = cachedHits.get(item.id);
    if (hit === undefined) {
      return [];
    }
    return [
      {
        id: item.id,
        maskedText: item.text,
        report: cloneReport(hit.report, item.id),
        place: hit.place ? { ...hit.place } : null,
        priorityScore: hit.priorityScore,
        vulnerableGroups: [...item.vulnerableGroups]
      }
    ];
  });
}
