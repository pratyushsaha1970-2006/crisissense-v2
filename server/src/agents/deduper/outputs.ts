// Turns the merge groups into one DeduperItemOutput per report, with a readable trace note.
import type { TraceEntry } from "../../triage/schema.js";
import { formatIncidentTypeLabel, getPrimaryType } from "./hazards.js";
import type { MergeState } from "./merge.js";
import {
  DEDUPER_VERSION,
  type DeduperBatchStats,
  type DeduperItemInput,
  type DeduperItemOutput
} from "./types.js";

/** Trace entry for every Deduper output: AI with model when AI verdicts were used, else rules. */
export function deduperTrace(note: string, ai: { usedAi: boolean; model?: string }): TraceEntry {
  const base = { agent: "Deduper", version: `v${DEDUPER_VERSION}` } as const;
  return ai.usedAi
    ? { ...base, source: "ai", model: ai.model, note }
    : { ...base, source: "rules", note };
}

/** Merge groups keyed by root, in first-seen input order. */
export function buildGroups(state: MergeState): DeduperItemInput[][] {
  const groups = new Map<string, DeduperItemInput[]>();
  for (const item of state.items) {
    const root = state.uf.find(item.id);
    groups.set(root, [...(groups.get(root) ?? []), item]);
  }
  return [...groups.values()];
}

/** Pairs checked and reports merged away (group size - 1, summed). */
export function batchStats(
  groups: readonly DeduperItemInput[][],
  pairsChecked: number
): DeduperBatchStats {
  const merged = groups.reduce((sum, g) => sum + Math.max(0, g.length - 1), 0);
  return { pairsChecked, merged };
}

/** A known incident stays primary; otherwise the highest priority wins (earlier on ties). */
function pickPrimary(group: readonly DeduperItemInput[]): DeduperItemInput {
  const known = group.find((m) => m.isKnown);
  if (known) {
    return known;
  }
  return group.reduce((best, m) => (m.priorityScore > best.priorityScore ? m : best), group[0]!);
}

interface OutputContext {
  state: MergeState;
  stats: DeduperBatchStats;
  ai: { usedAi: boolean; model?: string };
}

function baseOutput(
  id: string,
  ctx: OutputContext
): Omit<DeduperItemOutput, "duplicateOf" | "duplicates" | "mergeReason" | "traceEntry"> {
  return {
    id,
    relatedTo: ctx.state.relatedIds.get(id) ?? [],
    relatedReason: ctx.state.relatedReasons.get(id) ?? null,
    addPossibleDuplicateFlag: ctx.state.vetoedIds.has(id),
    batchStats: ctx.stats
  };
}

function singleOutput(item: DeduperItemInput, ctx: OutputContext): DeduperItemOutput {
  const base = baseOutput(item.id, ctx);
  const note =
    base.relatedTo.length > 0 && base.relatedReason
      ? `possibly related to ${base.relatedTo.join(", ")} (${base.relatedReason})`
      : "unique";
  return {
    ...base,
    duplicateOf: null,
    duplicates: [],
    mergeReason: null,
    traceEntry: deduperTrace(note, ctx.ai)
  };
}

function groupOutputs(group: readonly DeduperItemInput[], ctx: OutputContext): DeduperItemOutput[] {
  const primary = pickPrimary(group);
  const otherIds = group.filter((m) => m.id !== primary.id).map((m) => m.id);
  const label = formatIncidentTypeLabel(getPrimaryType(primary));
  const reason =
    ctx.state.mergeReasons.get(primary.id) ??
    ctx.state.mergeReasons.get(otherIds[0]!) ??
    `same place, same incident: ${label}`;
  const countLabel = otherIds.length === 1 ? "1 report" : `${otherIds.length} reports`;
  const primaryOut: DeduperItemOutput = {
    ...baseOutput(primary.id, ctx),
    duplicateOf: null,
    duplicates: otherIds,
    mergeReason: reason,
    traceEntry: deduperTrace(`merged ${countLabel} (same place, same incident: ${label})`, ctx.ai)
  };
  const memberOuts = group
    .filter((m) => m.id !== primary.id)
    .map((m) => ({
      ...baseOutput(m.id, ctx),
      duplicateOf: primary.id,
      duplicates: [],
      mergeReason: reason,
      traceEntry: deduperTrace(
        `merged into ${primary.id} (same place, same incident: ${label})`,
        ctx.ai
      )
    }));
  return [primaryOut, ...memberOuts];
}

/** One output per input item, in input order. */
export function buildOutputs(
  state: MergeState,
  pairsChecked: number,
  ai: OutputContext["ai"]
): DeduperItemOutput[] {
  const groups = buildGroups(state);
  const ctx: OutputContext = { state, stats: batchStats(groups, pairsChecked), ai };
  const byId = new Map<string, DeduperItemOutput>();
  for (const group of groups) {
    const outs = group.length === 1 ? [singleOutput(group[0]!, ctx)] : groupOutputs(group, ctx);
    for (const out of outs) {
      byId.set(out.id, out);
    }
  }
  return state.items.map((item) => byId.get(item.id)!);
}
