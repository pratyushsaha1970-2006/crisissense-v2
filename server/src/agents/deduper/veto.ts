// Deterministic merge vetoes. Even when the AI says "same incident", these rules can block
// a merge: different place, different incident type, conflicting people counts or people.
import { detectVulnerableGroups } from "../../security/vulnerability.js";
import type { VulnerableGroup } from "../../triage/schema.js";
import { getPrimaryType, isUpdateText } from "./hazards.js";
import type { DeduperCandidatePair, DeduperItemInput } from "./types.js";

const PERSON_DEMOGRAPHIC_GROUPS = new Set<VulnerableGroup>(["elderly", "child", "pregnant"]);

/** The later message of a pair: a new item is always "later" than a known incident. */
export function laterOf(pair: DeduperCandidatePair): DeduperItemInput {
  return pair.b.isKnown && !pair.a.isKnown ? pair.a : pair.b;
}

function isSameIncidentType(
  pair: DeduperCandidatePair,
  tokensA: ReadonlySet<string>,
  tokensB: ReadonlySet<string>
): boolean {
  const laterIsB = laterOf(pair) === pair.b;
  const laterTokens = laterIsB ? tokensB : tokensA;
  const earlierTokens = laterIsB ? tokensA : tokensB;
  const isLaterUpdate = isUpdateText(laterOf(pair).maskedText);
  const typeA = getPrimaryType(pair.a);
  const typeB = getPrimaryType(pair.b);
  const laterPrimary = laterIsB ? typeB : typeA;
  return (
    (typeA !== null && typeB !== null && typeA === typeB) ||
    // An update may name a hazard that the earlier report already mentioned.
    (isLaterUpdate && laterPrimary !== null && earlierTokens.has(laterPrimary)) ||
    (isLaterUpdate && [...laterTokens].some((t) => earlierTokens.has(t)))
  );
}

function hasPeopleCountConflict(pair: DeduperCandidatePair): boolean {
  const countA = pair.a.report.peopleCount;
  const countB = pair.b.report.peopleCount;
  const isLaterUpdate = isUpdateText(laterOf(pair).maskedText);
  return countA !== null && countB !== null && countA !== countB && !isLaterUpdate;
}

/** True when both reports name vulnerable people and they share no group (e.g. child vs elderly). */
function hasVulnerableConflict(pair: DeduperCandidatePair): boolean {
  const groupsA = pair.a.vulnerableGroups ?? detectVulnerableGroups(pair.a.maskedText);
  const groupsB = pair.b.vulnerableGroups ?? detectVulnerableGroups(pair.b.maskedText);
  if (groupsA.length === 0 || groupsB.length === 0 || groupsA.some((g) => groupsB.includes(g))) {
    return false;
  }
  const aHasPerson = groupsA.some((g) => PERSON_DEMOGRAPHIC_GROUPS.has(g));
  const bHasPerson = groupsB.some((g) => PERSON_DEMOGRAPHIC_GROUPS.has(g));
  return aHasPerson && bHasPerson;
}

/**
 * Why two reports must NOT be merged, or null if a merge is allowed.
 * Guardrail: never merge without location evidence (same gazetteer place, both non-null).
 */
export function getMergeVetoReason(
  pair: DeduperCandidatePair,
  tokensA: ReadonlySet<string>,
  tokensB: ReadonlySet<string>
): string | null {
  if (!pair.samePlaceKey || pair.a.report.location === null || pair.b.report.location === null) {
    return "different location";
  }
  if (!isSameIncidentType(pair, tokensA, tokensB)) {
    return "different incident type";
  }
  if (hasPeopleCountConflict(pair)) {
    return "different people count";
  }
  if (hasVulnerableConflict(pair)) {
    return "conflicting vulnerable groups";
  }
  return null;
}
