// Finds candidate duplicate pairs: same or overlapping location plus at least one shared signal.
import { extractSituationTokens } from "./hazards.js";
import type { DeduperCandidatePair, DeduperItemInput } from "./types.js";

/** Jaccard similarity of two token sets (0 when both are empty). */
export function jaccardSimilarity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 && b.size === 0) {
    return 0;
  }
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) {
      intersection += 1;
    }
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function normalizeLoc(loc: string): string {
  return loc.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}

/** Hazard tokens for every item, computed once per batch. */
export function tokensFor(items: readonly DeduperItemInput[]): Map<string, Set<string>> {
  return new Map(items.map((item) => [item.id, extractSituationTokens(item)]));
}

/** Builds the comparison signals for two items (location is checked by the caller). */
export function comparePair(
  a: DeduperItemInput,
  b: DeduperItemInput,
  tokens: { a: ReadonlySet<string>; b: ReadonlySet<string> },
  pairId: string
): DeduperCandidatePair {
  return {
    pairId,
    a,
    b,
    samePlaceKey: a.place !== null && b.place !== null && a.place.key === b.place.key,
    jaccard: jaccardSimilarity(tokens.a, tokens.b),
    sharedHazardToken: [...tokens.a].some((t) => tokens.b.has(t)),
    equalPeopleCount:
      a.report.peopleCount !== null && a.report.peopleCount === b.report.peopleCount,
    sharedResource: a.report.resourcesNeeded.some(
      (res) => res !== "other" && b.report.resourcesNeeded.includes(res)
    ),
    hasDuplicateFlag:
      a.report.flags.includes("possible_duplicate") || b.report.flags.includes("possible_duplicate")
  };
}

function locationsOverlap(a: DeduperItemInput, b: DeduperItemInput): boolean {
  if (a.report.location === null || b.report.location === null) {
    return false;
  }
  const samePlaceKey = a.place !== null && b.place !== null && a.place.key === b.place.key;
  const locA = normalizeLoc(a.report.location);
  const locB = normalizeLoc(b.report.location);
  return samePlaceKey || locA.includes(locB) || locB.includes(locA);
}

function hasSharedSignal(pair: DeduperCandidatePair): boolean {
  return (
    pair.sharedHazardToken || pair.equalPeopleCount || pair.sharedResource || pair.hasDuplicateFlag
  );
}

/**
 * Lists pairs worth checking, ids p1, p2, ... in input order.
 * Guardrail: a report without a location is never a candidate, and two known incidents are never paired.
 */
export function findCandidatePairs(items: readonly DeduperItemInput[]): DeduperCandidatePair[] {
  const tokensById = tokensFor(items);
  const pairs: DeduperCandidatePair[] = [];
  items.forEach((a, i) => {
    for (const b of items.slice(i + 1)) {
      if ((a.isKnown && b.isKnown) || !locationsOverlap(a, b)) {
        continue;
      }
      const tokens = { a: tokensById.get(a.id)!, b: tokensById.get(b.id)! };
      const pair = comparePair(a, b, tokens, `p${pairs.length + 1}`);
      if (hasSharedSignal(pair)) {
        pairs.push(pair);
      }
    }
  });
  return pairs;
}
