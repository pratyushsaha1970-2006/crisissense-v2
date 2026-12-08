// Planner agent: suggests response units for each primary incident from the unit catalog.
// Suggestions only, never dispatch. AI when allowed, keyword rules otherwise (./planner/).
import { fetchAiPlans } from "./planner/ai.js";
import { deterministicPlan } from "./planner/rules.js";
import type { PlannerItemInput, PlannerItemOutput, PlannerRunOptions } from "./planner/types.js";

export type { PlannerItemInput, PlannerItemOutput, PlannerRunOptions } from "./planner/types.js";

export const name = "planner";
export const version = 1;

const TRACE_BASE = { agent: "Planner", version: `v${version}` } as const;

/**
 * Plans every incident, in input order. Merged duplicates are skipped (their primary is planned).
 * Guardrail: only catalog units, max 3, and "location must be confirmed" when location is unknown.
 */
export async function run(
  items: readonly PlannerItemInput[],
  options: PlannerRunOptions
): Promise<PlannerItemOutput[]> {
  if (items.length === 0) {
    return [];
  }
  const ai = await fetchAiPlans(
    items.filter((item) => item.duplicateOf === null),
    options
  );
  return items.map((item) => {
    if (item.duplicateOf !== null) {
      const note = `skipped (merged into ${item.duplicateOf})`;
      return { id: item.id, suggestions: [], traceEntry: { ...TRACE_BASE, source: "rules", note } };
    }
    const aiSuggestions = ai.byId.get(item.id);
    if (aiSuggestions !== undefined && ai.model !== undefined) {
      return {
        id: item.id,
        suggestions: aiSuggestions,
        traceEntry: { ...TRACE_BASE, source: "ai", model: ai.model }
      };
    }
    return {
      id: item.id,
      suggestions: deterministicPlan(item),
      traceEntry: { ...TRACE_BASE, source: "rules" }
    };
  });
}
