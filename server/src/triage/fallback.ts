// Rule backup ("fallback") extractor: a deterministic report used when the AI is off,
// failing or out of time. Confidence is always low (0.3) so a human verifies it.
// The pieces live in ./fallback/ (keywords, language, location, people, injuries, urgency, resources, evidence).
import { collectEvidence } from "./fallback/evidence.js";
import { extractInjuries } from "./fallback/injuries.js";
import { NEGATION_RE, STATUS_UPDATE_RE } from "./fallback/keywords.js";
import { detectLanguage } from "./fallback/language.js";
import { extractLocation } from "./fallback/location.js";
import { extractPeopleCountWithSpan } from "./fallback/people.js";
import { inferResources } from "./fallback/resources.js";
import {
  addCriticalInjuries,
  collectHits,
  tierUrgency,
  type KeywordHit,
  type TierHits
} from "./fallback/urgency.js";
import type { ExtractedReport } from "./schema.js";

export { LANGUAGE_MARKERS } from "./fallback/keywords.js";
export { detectLanguage } from "./fallback/language.js";

const RULE_BACKUP_CONFIDENCE = 0.3;
const MAX_REASON_CHARS = 240;

type Urgency = ExtractedReport["urgency"];
type Flag = ExtractedReport["flags"][number];

/**
 * After "nobody injured" or "under control", urgency is capped at medium, and a pure
 * status update with nothing else becomes low and "not an emergency".
 */
function applyNegation(
  urgency: Urgency,
  tiers: TierHits,
  statusUpdate: RegExpExecArray | null
): { urgency: Urgency; notAnEmergency: boolean } {
  const capped = urgency === "critical" || urgency === "high" ? "medium" : urgency;
  const anyHit = tiers.critical.length > 0 || tiers.high.length > 0 || tiers.medium.length > 0;
  if (!anyHit && statusUpdate !== null) {
    return { urgency: "low", notAnEmergency: true };
  }
  return { urgency: capped, notAnEmergency: false };
}

function buildReason(allMatches: readonly KeywordHit[], negationSpan: string | undefined): string {
  const summary =
    allMatches.length > 0 ? allMatches.map((m) => m.keyword).join(", ") : (negationSpan ?? "none");
  return `AI unavailable, rule-based estimate: matched ${summary}`.slice(0, MAX_REASON_CHARS);
}

/**
 * Builds a report from keyword rules only. Unknown stays unknown: location only from the
 * gazetteer, people count only when stated, evidence only as verbatim spans.
 */
export function ruleBasedReport(id: string, text: string): ExtractedReport {
  const nfcText = text.normalize("NFC");
  const injuryNegation = NEGATION_RE.exec(nfcText);
  const statusUpdate = STATUS_UPDATE_RE.exec(nfcText);
  const negatedOrStatus = injuryNegation !== null || statusUpdate !== null;

  const tiers = collectHits(nfcText, negatedOrStatus);
  const location = extractLocation(text);
  const people = extractPeopleCountWithSpan(text);
  const injuries = extractInjuries(text, injuryNegation !== null);
  addCriticalInjuries(tiers, injuries, negatedOrStatus);

  let urgency = tierUrgency(tiers);
  const flags: Flag[] = [];
  if (negatedOrStatus) {
    const negated = applyNegation(urgency, tiers, statusUpdate);
    urgency = negated.urgency;
    if (negated.notAnEmergency) {
      flags.push("not_an_emergency");
    }
  }
  const allMatches = [...tiers.critical, ...tiers.high, ...tiers.medium];
  if (allMatches.length === 0 && !negatedOrStatus) {
    flags.push("insufficient_info");
  }

  const negationSpan = injuryNegation?.[0] ?? statusUpdate?.[0];
  return {
    id,
    language: detectLanguage(text),
    location,
    peopleCount: people.count,
    injuries,
    resourcesNeeded: inferResources(nfcText, injuries, flags.includes("not_an_emergency")),
    urgency,
    confidence: RULE_BACKUP_CONFIDENCE,
    reason: buildReason(allMatches, negationSpan),
    evidence: collectEvidence(nfcText, [
      location,
      people.span,
      ...injuries,
      ...allMatches.map((h) => h.span),
      injuryNegation?.[0],
      statusUpdate?.[0]
    ]),
    flags
  };
}
