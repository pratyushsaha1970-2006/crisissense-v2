// server/src/triage/schema.ts
// Single source of truth for what the AI is allowed to return.
// Anything outside this shape is rejected before it reaches the UI.
import { z } from "zod";

export const LANGUAGES = ["english", "hindi", "bengali", "code_mixed", "other"] as const;
export const URGENCY = ["critical", "high", "medium", "low"] as const;
export const RESOURCES = [
  "rescue_boat",
  "ambulance",
  "medical_team",
  "fire_service",
  "evacuation",
  "food",
  "drinking_water",
  "shelter",
  "power_restoration",
  "police",
  "other"
] as const;
export const FLAGS = [
  "possible_prank",
  "prompt_injection",
  "insufficient_info",
  "not_an_emergency",
  "possible_duplicate"
] as const;

/** What the Extractor model must return for ONE message. Unknown = null or []. */
export const ExtractedReportSchema = z
  .object({
    id: z.string().min(1).max(20),
    language: z.enum(LANGUAGES),
    // Place name copied from the message. null if the message names no place. Never guessed.
    location: z.string().trim().min(1).max(120).nullable(),
    // Number of people needing help, only if the message states or clearly implies it. Else null.
    peopleCount: z.number().int().min(0).max(100000).nullable(),
    // Short injury/medical phrases taken from the message. [] if none mentioned.
    injuries: z.array(z.string().trim().min(1).max(80)).max(10),
    resourcesNeeded: z.array(z.enum(RESOURCES)).max(8),
    urgency: z.enum(URGENCY),
    confidence: z.number().min(0).max(1),
    // One plain-English sentence explaining the urgency.
    reason: z.string().trim().min(1).max(240),
    // Exact substrings of the original message that support location, people and injuries.
    evidence: z.array(z.string().trim().min(1).max(200)).max(10),
    flags: z.array(z.enum(FLAGS)).max(5)
  })
  .strict();

export type ExtractedReport = z.infer<typeof ExtractedReportSchema>;

/** The whole model answer for one batch. */
export const ExtractorResponseSchema = z
  .object({ reports: z.array(ExtractedReportSchema).max(20) })
  .strict();

/** Existing open primary incident sent for cross-wave deduplication only. */
const KnownIncidentSchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .regex(/^[\w-]+$/),
    text: z.string().trim().min(1).max(1000)
  })
  .strict();

export type KnownIncident = z.infer<typeof KnownIncidentSchema>;

/** Request body for POST /api/triage. */
export const TriageRequestSchema = z
  .object({
    messages: z.array(z.string().trim().min(1).max(1000)).min(1).max(50),
    knownIncidents: z.array(KnownIncidentSchema).max(20).optional()
  })
  .strict();

export type TriageRequest = z.infer<typeof TriageRequestSchema>;

export type VulnerableGroup =
  "elderly" | "child" | "pregnant" | "medical_dependency" | "disability";

export type ResponseTarget = "15 min" | "1 hour" | "4 hours" | "12 hours";

export interface TraceEntry {
  agent: string;
  version: string;
  source: "ai" | "rules" | "cache";
  model?: string;
  note?: string;
}

export interface PlaceRef {
  key: string;
  name: string;
}

export interface ResourceSuggestion {
  unitId: string;
  label: string;
  rationale: string;
}

/** One card the UI receives. */
export interface TriageResult {
  id: string; // "m1", "m2", ... in input order
  originalText: string; // PII-masked
  report: ExtractedReport;
  source: "ai" | "fallback";
  needsVerification: boolean;
  verificationReasons: string[];
  vulnerableGroups: VulnerableGroup[];
  priorityScore: number;
  responseTarget: ResponseTarget;
  place: PlaceRef | null;
  placeVerified: boolean;
  duplicateOf: string | null;
  duplicates: string[];
  mergeReason: string | null;
  relatedTo?: string[];
  relatedReason?: string | null;
  suggestions: ResourceSuggestion[];
  trace: TraceEntry[];
}
