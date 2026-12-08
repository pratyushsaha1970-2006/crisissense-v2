// Urgency for the rule backup: keyword tiers (critical/high/medium) plus combination rules
// (stuck on a roof with water, seizure in a child, live wire with contact, ...).
// Negations and "all clear" updates cancel life-safety matches and cap urgency.
import type { ExtractedReport } from "../schema.js";
import {
  BOAT_CAPSIZED_STRICT_RE,
  CHILD_OR_NO_HOSPITAL_RE,
  CRITICAL_KEYWORDS,
  ELECTRIC_CONTACT_OR_INJURY_RE,
  ELECTRIC_HAZARD_NATIVE_RE,
  HIGH_KEYWORDS,
  MEDICAL_TRANSPORT_CONTEXT_RE,
  MEDIUM_KEYWORDS,
  ROAD_BLOCKED_CAUSE_RE,
  ROOF_SURFACE_RE,
  SEIZURE_NATIVE_RE,
  STUCK_OR_STRANDED_RE,
  WATER_PRESENT_RE
} from "./keywords.js";
import { escapeRegExp, normalizeForMatch } from "./text.js";

type Urgency = ExtractedReport["urgency"];

/** A matched rule: what it means, and the exact text that matched (kept as evidence). */
export interface KeywordHit {
  keyword: string;
  span: string;
}

/** Matches grouped by urgency tier. */
export interface TierHits {
  critical: KeywordHit[];
  high: KeywordHit[];
  medium: KeywordHit[];
}

const CRITICAL_INJURY_WORDS = new Set(["bleeding", "rokto", "snake bite"]);

function findKeywordMatches(nfcText: string, keywords: readonly string[]): KeywordHit[] {
  const hits: KeywordHit[] = [];
  for (const keyword of keywords) {
    const m = new RegExp(`\\b${escapeRegExp(keyword)}\\b`, "i").exec(nfcText);
    if (m?.[0]) {
      hits.push({ keyword, span: m[0] });
    }
  }
  return hits;
}

/** Plain keyword matches; a negation or status update drops fire and injury matches. */
function keywordTiers(nfcText: string, negatedOrStatus: boolean): TierHits {
  const tiers: TierHits = {
    critical: findKeywordMatches(nfcText, CRITICAL_KEYWORDS),
    high: findKeywordMatches(nfcText, HIGH_KEYWORDS),
    medium: findKeywordMatches(nfcText, MEDIUM_KEYWORDS)
  };
  if (negatedOrStatus) {
    tiers.critical = tiers.critical.filter((h) => h.keyword !== "fire" && h.keyword !== "aag");
    tiers.high = tiers.high.filter((h) => h.keyword !== "injured" && h.keyword !== "chot");
  }
  return tiers;
}

/** Only a capsized boat (not "ulte" alone) counts as a critical boat accident. */
function addBoatCapsized(tiers: TierHits, nfcText: string, negatedOrStatus: boolean): void {
  if (negatedOrStatus || tiers.critical.some((h) => h.keyword === "capsized")) {
    return;
  }
  const m = BOAT_CAPSIZED_STRICT_RE.exec(nfcText);
  if (m?.[0]) {
    tiers.critical.push({ keyword: "boat capsized", span: m[0] });
  }
}

/** Stuck on a roof is critical with water around, high without. */
function addStuckOnRoof(tiers: TierHits, nfcText: string): void {
  const normalized = normalizeForMatch(nfcText);
  if (!STUCK_OR_STRANDED_RE.test(normalized) || !ROOF_SURFACE_RE.test(normalized)) {
    return;
  }
  const span = STUCK_OR_STRANDED_RE.exec(nfcText)?.[0] ?? "stuck";
  if (WATER_PRESENT_RE.test(normalized)) {
    tiers.critical.push({ keyword: "stuck on roof + water", span });
  } else {
    tiers.high.push({ keyword: "stuck on roof", span });
  }
}

/** A seizure is critical for a child or when no hospital can be reached, high otherwise. */
function addSeizure(tiers: TierHits, nfcText: string): void {
  const m = SEIZURE_NATIVE_RE.exec(nfcText);
  if (!m?.[0]) {
    return;
  }
  if (CHILD_OR_NO_HOSPITAL_RE.test(nfcText)) {
    tiers.critical.push({ keyword: "seizure + child/no hospital", span: m[0] });
  } else if (!tiers.high.some((h) => h.keyword === m[0].toLowerCase())) {
    tiers.high.push({ keyword: "seizure", span: m[0] });
  }
}

/** Live electricity is critical with contact or injury, high otherwise. */
function addElectric(tiers: TierHits, nfcText: string, negatedOrStatus: boolean): void {
  const m = ELECTRIC_HAZARD_NATIVE_RE.exec(nfcText);
  if (!m?.[0]) {
    return;
  }
  if (!negatedOrStatus && ELECTRIC_CONTACT_OR_INJURY_RE.test(nfcText)) {
    tiers.critical.push({ keyword: "live electricity + injury/contact", span: m[0] });
  } else {
    tiers.high.push({ keyword: "live electricity", span: m[0] });
  }
}

/** A blocked road is high when it stops an ambulance or a hospital trip. */
function addRoadBlockedMedical(tiers: TierHits, nfcText: string): void {
  const m = ROAD_BLOCKED_CAUSE_RE.exec(nfcText);
  if (m?.[0] && MEDICAL_TRANSPORT_CONTEXT_RE.test(nfcText)) {
    tiers.high.push({ keyword: "road blocked + medical access", span: m[0] });
  }
}

/** Every rule match for the text, by tier (the order is the order shown in the reason). */
export function collectHits(nfcText: string, negatedOrStatus: boolean): TierHits {
  const tiers = keywordTiers(nfcText, negatedOrStatus);
  addBoatCapsized(tiers, nfcText, negatedOrStatus);
  addStuckOnRoof(tiers, nfcText);
  addSeizure(tiers, nfcText);
  addElectric(tiers, nfcText, negatedOrStatus);
  addRoadBlockedMedical(tiers, nfcText);
  return tiers;
}

/** Heavy bleeding and snake bite found as injuries also count as critical. */
export function addCriticalInjuries(
  tiers: TierHits,
  injuries: readonly string[],
  negatedOrStatus: boolean
): void {
  if (negatedOrStatus) {
    return;
  }
  for (const injurySpan of injuries) {
    const lower = injurySpan.toLowerCase();
    if (
      CRITICAL_INJURY_WORDS.has(lower) &&
      !tiers.critical.some((h) => h.span.toLowerCase() === lower)
    ) {
      tiers.critical.push({ keyword: lower, span: injurySpan });
    }
  }
}

/** Highest tier with a match. Relief-only requests (food, water, shelter) top out at medium. */
export function tierUrgency(tiers: TierHits): Urgency {
  if (tiers.critical.length > 0) {
    return "critical";
  }
  if (tiers.high.length > 0) {
    return "high";
  }
  return tiers.medium.length > 0 ? "medium" : "low";
}
