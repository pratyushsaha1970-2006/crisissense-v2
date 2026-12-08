// Decides merges pair by pair (best matches first), keeps groups consistent with a
// group-wide veto check, and records "possibly related" links when a veto blocks the AI.
import { comparePair } from "./candidates.js";
import {
  formatIncidentTypeLabel,
  getPrimaryType,
  isStatusResolutionUpdate,
  isUpdateText
} from "./hazards.js";
import type { AiVerdicts } from "./aiVerdicts.js";
import type { DeduperCandidatePair, DeduperItemInput } from "./types.js";
import { UnionFind } from "./unionFind.js";
import { getMergeVetoReason, laterOf } from "./veto.js";

/** Rule-path merge threshold on hazard-token similarity. */
const RULES_JACCARD_THRESHOLD = 0.5;

/** Everything the merge loop learns; read later to build the outputs. */
export class MergeState {
  readonly uf: UnionFind;
  readonly mergeReasons = new Map<string, string>();
  readonly relatedIds = new Map<string, string[]>();
  readonly relatedReasons = new Map<string, string>();
  readonly vetoedIds = new Set<string>();
  private readonly knownByRoot = new Map<string, string>();

  constructor(
    readonly items: readonly DeduperItemInput[],
    readonly tokensById: ReadonlyMap<string, Set<string>>
  ) {
    this.uf = new UnionFind(items.map((i) => i.id));
    for (const item of items.filter((i) => i.isKnown)) {
      this.knownByRoot.set(item.id, item.id);
    }
  }

  /** Links two reports both ways as "possibly related" and flags them for review. */
  relate(a: string, b: string, reason: string): void {
    for (const [from, other] of [
      [a, b],
      [b, a]
    ] as const) {
      const list = this.relatedIds.get(from) ?? [];
      if (!list.includes(other)) {
        list.push(other);
        this.relatedIds.set(from, list);
      }
      if (!this.relatedReasons.has(from)) {
        this.relatedReasons.set(from, reason);
      }
      this.vetoedIds.add(from);
    }
  }

  /** Members of the group with this root, in input order. */
  members(root: string): DeduperItemInput[] {
    return this.items.filter((item) => this.uf.find(item.id) === root);
  }

  /** The known incident in a group, if any. */
  knownIn(root: string): string | undefined {
    return this.knownByRoot.get(root);
  }

  /** Joins the two groups, keeping the known incident (if any) attached to the new root. */
  join(pair: DeduperCandidatePair, reason: string, keptKnown: string | undefined): void {
    this.uf.union(pair.a.id, pair.b.id);
    if (keptKnown !== undefined) {
      this.knownByRoot.set(this.uf.find(pair.a.id), keptKnown);
    }
    for (const id of [pair.a.id, pair.b.id]) {
      if (!this.mergeReasons.has(id)) {
        this.mergeReasons.set(id, reason);
      }
    }
  }
}

/** Best matches first: equal people counts, then higher similarity, then input order. */
export function orderPairs(pairs: readonly DeduperCandidatePair[]): DeduperCandidatePair[] {
  return pairs
    .map((pair, originalIndex) => ({ pair, originalIndex }))
    .sort((x, y) => {
      if (x.pair.equalPeopleCount !== y.pair.equalPeopleCount) {
        return Number(y.pair.equalPeopleCount) - Number(x.pair.equalPeopleCount);
      }
      if (y.pair.jaccard !== x.pair.jaccard) {
        return y.pair.jaccard - x.pair.jaccard;
      }
      return x.originalIndex - y.originalIndex;
    })
    .map((entry) => entry.pair);
}

/** Rule-path decision for a pair that passed the veto; returns the merge reason or null. */
function rulesMergeReason(pair: DeduperCandidatePair): string | null {
  const eitherStatusUpdate = isStatusResolutionUpdate(pair.a) || isStatusResolutionUpdate(pair.b);
  const similar =
    pair.jaccard >= RULES_JACCARD_THRESHOLD ||
    (pair.equalPeopleCount && pair.sharedHazardToken) ||
    isUpdateText(laterOf(pair).maskedText);
  if (!pair.hasDuplicateFlag && (eitherStatusUpdate || !similar)) {
    return null;
  }
  const primaryType = getPrimaryType(pair.a) ?? getPrimaryType(pair.b);
  return `same place, same incident: ${formatIncidentTypeLabel(primaryType)}`;
}

/**
 * Should this pair merge? With AI verdicts, the AI decides and a veto turns a "same" into
 * a related link. Without AI, rules decide among pairs that pass the veto.
 */
function pairMergeReason(
  pair: DeduperCandidatePair,
  state: MergeState,
  ai: AiVerdicts
): string | null {
  const veto = getMergeVetoReason(
    pair,
    state.tokensById.get(pair.a.id)!,
    state.tokensById.get(pair.b.id)!
  );
  if (!ai.usedAi) {
    return veto === null ? rulesMergeReason(pair) : null;
  }
  const verdict = ai.byPair.get(pair.pairId);
  if (!verdict?.same) {
    return null;
  }
  if (veto !== null) {
    state.relate(pair.a.id, pair.b.id, veto);
    return null;
  }
  return verdict.reason;
}

/** Checks every cross pair of the two groups so a chain can't sneak past a veto. */
function groupVetoReason(
  state: MergeState,
  groupA: readonly DeduperItemInput[],
  groupB: readonly DeduperItemInput[]
): string | null {
  for (const mA of groupA) {
    for (const mB of groupB) {
      const tokens = { a: state.tokensById.get(mA.id)!, b: state.tokensById.get(mB.id)! };
      const veto = getMergeVetoReason(
        comparePair(mA, mB, tokens, `${mA.id}+${mB.id}`),
        tokens.a,
        tokens.b
      );
      if (veto !== null) {
        return veto;
      }
    }
  }
  return null;
}

function tryMerge(
  pair: DeduperCandidatePair,
  reason: string,
  state: MergeState,
  usedAi: boolean
): void {
  const rootA = state.uf.find(pair.a.id);
  const rootB = state.uf.find(pair.b.id);
  if (rootA === rootB) {
    return;
  }
  const knownA = state.knownIn(rootA);
  const knownB = state.knownIn(rootB);
  // Two different known incidents are never merged together.
  if (knownA !== undefined && knownB !== undefined && knownA !== knownB) {
    return;
  }
  const crossVeto = groupVetoReason(state, state.members(rootA), state.members(rootB));
  if (crossVeto !== null) {
    if (usedAi) {
      state.relate(pair.a.id, pair.b.id, crossVeto);
    }
    return;
  }
  state.join(pair, reason, knownA ?? knownB);
}

/** Runs the merge loop over all candidate pairs and returns the resulting state. */
export function mergePairs(
  state: MergeState,
  pairs: readonly DeduperCandidatePair[],
  ai: AiVerdicts
): MergeState {
  for (const pair of orderPairs(pairs)) {
    const reason = pairMergeReason(pair, state, ai);
    if (reason !== null) {
      tryMerge(pair, reason, state, ai.usedAi);
    }
  }
  return state;
}
