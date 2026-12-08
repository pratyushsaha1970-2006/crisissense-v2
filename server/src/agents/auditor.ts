// Auditor agent: last check on every card. Deterministic checks always run (numbers in the
// reason must be in the message, fire service needs a fire/rescue word, flagged messages can
// not be critical without a life threat); AI issues are added when the AI is available.
import { z } from "zod";
import { AUDIT_ISSUE_TYPES, geminiAuditorSchema } from "../triage/geminiSchema.js";
import { hasNumberInText } from "../triage/groundCheck.js";
import type { LlmClient } from "../triage/llm.js";
import { loadPrompt } from "../triage/promptBuilder.js";
import type { ExtractedReport, ResourceSuggestion, TraceEntry } from "../triage/schema.js";
import { hasLifeThreatKeyword } from "./priorityRules.js";

export const name = "auditor";
export const version = 1;

const AUDITOR_TIMEOUT_MS = 20_000;
const MAX_LOGGED_ERROR_CHARS = 200;
const RULES_ONLY_NOTE = "Auditor AI unavailable, deterministic checks only";
const FIRE_OR_RESCUE_RE =
  /\b(?:fire|aag|flame|smoke|burn|burning|collapse|collapsed|debris|rubble|wall|building|trapped|rescue|electrocution|sparks|chemical|gas leak|bhenge|chapa|atke|dhas|malba|phanse|tree|fallen\s+tree|ped|gaach|branch|road\s+blocked)\b|আগুন|ভেঙে|ধসে|চাপা|আটকে|গাছ|आग|ढह|गिरा|मलबा|फंसे|चिंगारी|केमिकल|पेड़/iu;

const AuditIssueSchema = z
  .object({
    type: z.enum(AUDIT_ISSUE_TYPES),
    detail: z.string().trim().min(1).max(200)
  })
  .strict();

const AuditEntrySchema = z
  .object({
    id: z.string().min(1).max(20),
    verdict: z.enum(["pass", "review"]),
    issues: z.array(AuditIssueSchema).max(10)
  })
  .strict();

const AuditorResponseSchema = z
  .object({
    audits: z.array(AuditEntrySchema).max(50)
  })
  .strict();

export type AuditIssue = z.infer<typeof AuditIssueSchema>;

export interface AuditorItemInput {
  id: string;
  maskedText: string;
  report: ExtractedReport;
  suggestions?: readonly ResourceSuggestion[];
}

export interface AuditorItemOutput {
  id: string;
  issues: AuditIssue[];
  verificationReasons: string[];
  needsVerification: boolean;
  traceEntry: TraceEntry;
}

export interface AuditorRunOptions {
  llm: LlmClient | null;
  useAi: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

function escapeTagContent(text: string): string {
  return text.replace(/</g, "＜").replace(/>/g, "＞");
}

/** Cases as JSON inside <cases> tags, with tags in citizen text escaped. */
function buildAuditorUserContent(items: readonly AuditorItemInput[]): string {
  const payload = items.map((item) => ({
    id: item.id,
    text: item.maskedText,
    report: {
      location: item.report.location,
      peopleCount: item.report.peopleCount,
      injuries: item.report.injuries,
      urgency: item.report.urgency,
      reason: item.report.reason,
      resourcesNeeded: item.report.resourcesNeeded,
      flags: item.report.flags
    },
    suggestions: item.suggestions ?? []
  }));

  const json = escapeTagContent(JSON.stringify(payload));
  return `<cases>\n${json}\n</cases>`;
}

/** The always-on checks; each finding becomes a verification reason on the card. */
function runDeterministicAudit(
  maskedText: string,
  report: ExtractedReport,
  suggestions: readonly ResourceSuggestion[] = []
): AuditIssue[] {
  const issues: AuditIssue[] = [];

  // 1. Check if reason mentions a number not found in the original masked text
  const reasonNumbers = report.reason.match(/\b\d+\b/g) ?? [];
  for (const numStr of reasonNumbers) {
    const num = Number(numStr);
    if (Number.isInteger(num) && !hasNumberInText(num, maskedText)) {
      issues.push({
        type: "reason_mismatch",
        detail: `Reason mentions number ${numStr} not found in message`
      });
      break;
    }
  }

  // 2. fire_service suggested (by Extractor or Planner) with no fire word in text
  const suggestedFire =
    report.resourcesNeeded.includes("fire_service") ||
    suggestions.some((s) => s.unitId === "fire_service");
  if (suggestedFire && !FIRE_OR_RESCUE_RE.test(maskedText)) {
    issues.push({
      type: "resource_mismatch",
      detail: "fire_service suggested with no fire mentioned in message"
    });
  }

  // 3. Critical urgency on an item flagged prank or injection without a life-threat keyword
  const flaggedManip =
    report.flags.includes("possible_prank") || report.flags.includes("prompt_injection");
  if (report.urgency === "critical" && flaggedManip && !hasLifeThreatKeyword(maskedText).matched) {
    issues.push({
      type: "urgency_mismatch",
      detail: "Critical urgency on flagged prank or injection without life threat"
    });
  }

  return issues;
}

type AiAudit = z.infer<typeof AuditEntrySchema>;

/** First AI audit per id and the model that made them; empty when AI was not used. */
interface AiAudits {
  byId: Map<string, AiAudit>;
  model?: string;
}

async function fetchAiAudits(
  items: readonly AuditorItemInput[],
  options: AuditorRunOptions
): Promise<AiAudits> {
  if (!options.useAi || options.llm === null) {
    return { byId: new Map() };
  }
  try {
    const response = await options.llm.generateJson({
      system: loadPrompt(name, version),
      user: buildAuditorUserContent(items),
      jsonSchema: geminiAuditorSchema,
      timeoutMs: options.timeoutMs ?? AUDITOR_TIMEOUT_MS,
      signal: options.signal
    });
    const validated = AuditorResponseSchema.safeParse(JSON.parse(response.text) as unknown);
    if (!validated.success) {
      const issueMsg = validated.error.issues
        .slice(0, 2)
        .map((i) => `${i.path.join(".") || "<root>"}: ${i.message}`)
        .join("; ");
      console.warn(`[auditor] invalid AI schema: ${issueMsg}`);
      return { byId: new Map() };
    }
    const byId = new Map<string, AiAudit>();
    for (const audit of validated.data.audits) {
      if (!byId.has(audit.id)) {
        byId.set(audit.id, audit);
      }
    }
    return { byId, model: response.modelUsed };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[auditor] AI failed: ${msg.slice(0, MAX_LOGGED_ERROR_CHARS)}`);
    return { byId: new Map() };
  }
}

/** Deterministic issues first, then AI issues that are not exact duplicates. */
function mergeIssues(
  deterministic: readonly AuditIssue[],
  aiIssues: readonly AuditIssue[]
): AuditIssue[] {
  const combined = [...deterministic];
  for (const issue of aiIssues) {
    if (!combined.some((e) => e.type === issue.type && e.detail === issue.detail)) {
      combined.push(issue);
    }
  }
  return combined;
}

function auditorTrace(model: string | undefined, issueCount: number): TraceEntry {
  const base = { agent: "Auditor", version: `v${version}` } as const;
  if (model === undefined) {
    return { ...base, source: "rules", note: RULES_ONLY_NOTE };
  }
  return {
    ...base,
    source: "ai",
    model,
    note: issueCount > 0 ? `review (${issueCount} issues)` : "pass"
  };
}

/**
 * Audits every card, in input order. Any issue sets needsVerification.
 * Guardrail: the deterministic checks run even when the AI says "pass".
 */
export async function run(
  items: readonly AuditorItemInput[],
  options: AuditorRunOptions
): Promise<AuditorItemOutput[]> {
  if (items.length === 0) {
    return [];
  }
  const ai = await fetchAiAudits(items, options);
  return items.map((item) => {
    const aiAudit = ai.byId.get(item.id);
    const issues = mergeIssues(
      runDeterministicAudit(item.maskedText, item.report, item.suggestions),
      aiAudit?.issues ?? []
    );
    return {
      id: item.id,
      issues,
      verificationReasons: issues.map((issue) => `Auditor: ${issue.type}: ${issue.detail}`),
      needsVerification: issues.length > 0,
      traceEntry: auditorTrace(aiAudit !== undefined ? ai.model : undefined, issues.length)
    };
  });
}
