// AI Planner: one call for all primary incidents. Every suggested unit must exist in the
// unit catalog; unknown units are dropped and pranks get no suggestions.
import { z } from "zod";
import { getUnitMap, getUnitsCatalog } from "../../knowledge/units.js";
import { geminiPlannerSchema } from "../../triage/geminiSchema.js";
import { loadPrompt } from "../../triage/promptBuilder.js";
import type { ResourceSuggestion } from "../../triage/schema.js";
import { appendLocationNotice, MAX_SUGGESTIONS_PER_INCIDENT } from "./notice.js";
import type { PlannerItemInput, PlannerRunOptions } from "./types.js";

const PLANNER_TIMEOUT_MS = 20_000;
const MAX_LOGGED_ERROR_CHARS = 200;

const PlannerSuggestionSchema = z
  .object({
    unitId: z.string().min(1).max(60),
    rationale: z.string().trim().min(1).max(240)
  })
  .strict();

const PlannerPlanSchema = z
  .object({
    id: z.string().min(1).max(20),
    suggestions: z.array(PlannerSuggestionSchema).max(6)
  })
  .strict();

const PlannerResponseSchema = z
  .object({
    plans: z.array(PlannerPlanSchema).max(50)
  })
  .strict();

type AiPlan = z.infer<typeof PlannerPlanSchema>;

/** AI suggestions by incident id and the model that made them (undefined when AI was not used). */
export interface AiPlans {
  byId: Map<string, ResourceSuggestion[]>;
  model?: string;
}

function escapeTagContent(text: string): string {
  return text.replace(/</g, "＜").replace(/>/g, "＞");
}

/** Incidents plus the unit catalog as JSON inside <incidents> tags, with tags escaped. */
export function buildPlannerUserContent(items: readonly PlannerItemInput[]): string {
  const incidents = items.map((item) => ({
    id: item.id,
    urgency: item.report.urgency,
    priorityScore: item.priorityScore,
    location: item.report.location,
    peopleCount: item.report.peopleCount,
    injuries: item.report.injuries,
    resourcesNeeded: item.report.resourcesNeeded,
    vulnerableGroups: item.vulnerableGroups,
    text: item.maskedText
  }));
  const json = escapeTagContent(JSON.stringify({ incidents, catalog: getUnitsCatalog() }));
  return `<incidents>\n${json}\n</incidents>`;
}

/** Keeps known, distinct units only (max 3). Guardrail: a prank never gets suggestions. */
function sanitizePlan(plan: AiPlan, item: PlannerItemInput): ResourceSuggestion[] {
  if (item.report.flags.includes("possible_prank")) {
    return [];
  }
  const unitMap = getUnitMap();
  const out: ResourceSuggestion[] = [];
  for (const suggestion of plan.suggestions) {
    const unit = unitMap.get(suggestion.unitId);
    if (!unit) {
      console.warn(`[planner] dropped unknown unitId: ${suggestion.unitId}`);
      continue;
    }
    if (out.some((s) => s.unitId === unit.unitId)) {
      continue;
    }
    out.push({
      unitId: unit.unitId,
      label: unit.label,
      rationale: appendLocationNotice(suggestion.rationale, item.report.location)
    });
    if (out.length >= MAX_SUGGESTIONS_PER_INCIDENT) {
      break;
    }
  }
  return out;
}

function collectPlans(
  plans: readonly AiPlan[],
  items: readonly PlannerItemInput[]
): Map<string, ResourceSuggestion[]> {
  const itemById = new Map(items.map((it) => [it.id, it]));
  const byId = new Map<string, ResourceSuggestion[]>();
  for (const plan of plans) {
    const item = itemById.get(plan.id);
    if (item && !byId.has(plan.id)) {
      byId.set(plan.id, sanitizePlan(plan, item));
    }
  }
  return byId;
}

/** Asks the AI for plans; on any failure returns no plans so the rules take over. */
export async function fetchAiPlans(
  items: readonly PlannerItemInput[],
  options: PlannerRunOptions
): Promise<AiPlans> {
  if (!options.useAi || options.llm === null || items.length === 0) {
    return { byId: new Map() };
  }
  try {
    const response = await options.llm.generateJson({
      system: loadPrompt("planner", 1),
      user: buildPlannerUserContent(items),
      jsonSchema: geminiPlannerSchema,
      timeoutMs: options.timeoutMs ?? PLANNER_TIMEOUT_MS,
      signal: options.signal
    });
    const validated = PlannerResponseSchema.safeParse(JSON.parse(response.text) as unknown);
    if (!validated.success) {
      console.warn("[planner] invalid AI schema, using deterministic fallback");
      return { byId: new Map() };
    }
    return { byId: collectPlans(validated.data.plans, items), model: response.modelUsed };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[planner] AI failed: ${msg.slice(0, MAX_LOGGED_ERROR_CHARS)}`);
    return { byId: new Map() };
  }
}
