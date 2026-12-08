// Deduper agent: merges reports of the same incident so the operator sees one card.
// Candidate pairs need location evidence; the AI (when allowed) judges each pair, and
// deterministic vetoes always win. Modules live in ./deduper/.
import { fetchAiVerdicts } from "./deduper/aiVerdicts.js";
import { findCandidatePairs, tokensFor } from "./deduper/candidates.js";
import { MergeState, mergePairs } from "./deduper/merge.js";
import { buildOutputs, deduperTrace } from "./deduper/outputs.js";
import {
  DEDUPER_VERSION,
  type DeduperItemInput,
  type DeduperItemOutput,
  type DeduperRunOptions
} from "./deduper/types.js";

export { findCandidatePairs } from "./deduper/candidates.js";
export type {
  DeduperBatchStats,
  DeduperCandidatePair,
  DeduperItemInput,
  DeduperItemOutput,
  DeduperRunOptions
} from "./deduper/types.js";

export const name = "deduper";
export const version = DEDUPER_VERSION;

function allUnique(items: readonly DeduperItemInput[]): DeduperItemOutput[] {
  const batchStats = { pairsChecked: 0, merged: 0 };
  return items.map((item) => ({
    id: item.id,
    duplicateOf: null,
    duplicates: [],
    mergeReason: null,
    relatedTo: [],
    relatedReason: null,
    addPossibleDuplicateFlag: false,
    batchStats,
    traceEntry: deduperTrace("unique", { usedAi: false })
  }));
}

/**
 * Groups duplicate reports. Returns one output per item, in input order.
 * Guardrail: never merges without location evidence; known incidents always stay primary.
 */
export async function run(
  items: readonly DeduperItemInput[],
  options: DeduperRunOptions
): Promise<DeduperItemOutput[]> {
  if (items.length === 0) {
    return [];
  }
  const pairs = findCandidatePairs(items);
  if (pairs.length === 0) {
    return allUnique(items);
  }
  const ai = await fetchAiVerdicts(pairs, options);
  const state = mergePairs(new MergeState(items, tokensFor(items)), pairs, ai);
  return buildOutputs(state, pairs.length, { usedAi: ai.usedAi, model: ai.model });
}
