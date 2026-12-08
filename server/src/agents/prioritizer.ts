// Prioritizer agent: sets urgency, priority score, response target and a reason for each
// report. The AI proposes; the deterministic guardrails in priorityRules.ts always have the last word.
import { z } from "zod";
import { geminiPrioritizerSchema } from "../triage/geminiSchema.js";
import type { LlmClient } from "../triage/llm.js";
import { loadPrompt } from "../triage/promptBuilder.js";
import {
  URGENCY,
  type ExtractedReport,
  type ResponseTarget,
  type TraceEntry,
  type VulnerableGroup
} from "../triage/schema.js";
import { applyPriorityRules, PRIORITY_RULES_VERSION } from "./priorityRules.js";

export const name = "prioritizer";
export const version = 1;

const PRIORITIZER_TIMEOUT_MS = 20_000;
const MAX_LOGGED_ERROR_CHARS = 200;
const UNAVAILABLE_NOTE = `Prioritizer AI unavailable, ${PRIORITY_RULES_VERSION} applied`;
const RULES_ONLY_NOTE = `${PRIORITY_RULES_VERSION} applied`;

const PrioritizerDecisionSchema = z
  .object({
    id: z.string().min(1).max(20),
    urgency: z.enum(URGENCY),
    priorityScore: z.number().int().min(0).max(100),
    reason: z.string().trim().min(1).max(240)
  })
  .strict();

const PrioritizerResponseSchema = z
  .object({
    decisions: z.array(PrioritizerDecisionSchema).max(50)
  })
  .strict();

/** One report to prioritise. */
export interface PrioritizerItemInput {
  id: string;
  maskedText: string;
  report: ExtractedReport;
  vulnerableGroups: readonly VulnerableGroup[];
}

/** Final priority for one report and its trace step. */
export interface PrioritizerItemOutput {
  id: string;
  urgency: ExtractedReport["urgency"];
  priorityScore: number;
  responseTarget: ResponseTarget;
  reason: string;
  traceEntry: TraceEntry;
}

/** Same option shape as the other agents. */
export interface PrioritizerRunOptions {
  llm: LlmClient | null;
  useAi: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}

function escapeTagContent(text: string): string {
  return text.replace(/</g, "＜").replace(/>/g, "＞");
}

/** Reports as JSON inside <reports> tags, with tags in citizen text escaped. */
function buildPrioritizerUserContent(items: readonly PrioritizerItemInput[]): string {
  const payload = items.map((item) => ({
    id: item.id,
    text: item.maskedText,
    location: item.report.location,
    peopleCount: item.report.peopleCount,
    injuries: item.report.injuries,
    resourcesNeeded: item.report.resourcesNeeded,
    extractorUrgency: item.report.urgency,
    flags: item.report.flags,
    vulnerableGroups: item.vulnerableGroups
  }));

  const json = escapeTagContent(JSON.stringify(payload));
  return `<reports>\n${json}\n</reports>`;
}

type AiDecision = z.infer<typeof PrioritizerDecisionSchema>;

/** First AI decision per id and the model that made them; empty when AI was not used. */
interface AiDecisions {
  byId: Map<string, AiDecision>;
  model?: string;
}

/** Asks the AI once for all reports; any failure or invalid answer means no AI decisions. */
async function fetchAiDecisions(
  items: readonly PrioritizerItemInput[],
  options: PrioritizerRunOptions
): Promise<AiDecisions> {
  if (!options.useAi || options.llm === null) {
    return { byId: new Map() };
  }
  try {
    const response = await options.llm.generateJson({
      system: loadPrompt(name, version),
      user: buildPrioritizerUserContent(items),
      jsonSchema: geminiPrioritizerSchema,
      timeoutMs: options.timeoutMs ?? PRIORITIZER_TIMEOUT_MS,
      signal: options.signal
    });
    const validated = PrioritizerResponseSchema.safeParse(JSON.parse(response.text) as unknown);
    if (!validated.success) {
      const issueMsg = validated.error.issues
        .slice(0, 2)
        .map((i) => `${i.path.join(".") || "<root>"}: ${i.message}`)
        .join("; ");
      console.warn(`[prioritizer] invalid AI schema: ${issueMsg}`);
      return { byId: new Map() };
    }
    const byId = new Map<string, AiDecision>();
    for (const decision of validated.data.decisions) {
      if (!byId.has(decision.id)) {
        byId.set(decision.id, decision);
      }
    }
    return { byId, model: response.modelUsed };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[prioritizer] AI failed: ${msg.slice(0, MAX_LOGGED_ERROR_CHARS)}`);
    return { byId: new Map() };
  }
}

function prioritizerTrace(model: string | undefined, notes: readonly string[]): TraceEntry {
  const base = { agent: "Prioritizer", version: `v${version}` } as const;
  const note = notes.length > 0 ? { note: notes.join("; ") } : {};
  return model !== undefined
    ? { ...base, source: "ai", model, ...note }
    : { ...base, source: "rules", ...note };
}

/**
 * Prioritises every report, in input order.
 * Guardrail: every result goes through applyPriorityRules (life-safety floor, ceilings, score bands).
 */
export async function run(
  items: readonly PrioritizerItemInput[],
  options: PrioritizerRunOptions
): Promise<PrioritizerItemOutput[]> {
  if (items.length === 0) {
    return [];
  }
  const ai = await fetchAiDecisions(items, options);
  // AI switched off on purpose reads "rules applied"; any other reason reads "AI unavailable".
  const ruleNote = options.llm !== null && !options.useAi ? RULES_ONLY_NOTE : UNAVAILABLE_NOTE;
  return items.map((item) => {
    const aiDecision = ai.byId.get(item.id) ?? null;
    const usedAi = aiDecision !== null && ai.model !== undefined;
    const result = applyPriorityRules({
      maskedText: item.maskedText,
      report: item.report,
      vulnerableGroups: item.vulnerableGroups,
      aiDecision,
      fallbackNote: usedAi ? undefined : ruleNote
    });
    return {
      id: item.id,
      urgency: result.urgency,
      priorityScore: result.priorityScore,
      responseTarget: result.responseTarget,
      reason: result.reason,
      traceEntry: prioritizerTrace(usedAi ? ai.model : undefined, result.ruleNotes)
    };
  });
}
