// Deterministic Planner: suggests response units from keyword rules when AI is off or fails.
// Suggestions only (never dispatch), at most 3, life-saving units first.
import { getUnitMap } from "../../knowledge/units.js";
import type { ExtractedReport, ResourceSuggestion } from "../../triage/schema.js";
import { appendLocationNotice, MAX_SUGGESTIONS_PER_INCIDENT } from "./notice.js";
import type { PlannerItemInput } from "./types.js";

const WATER_WORD_RE =
  /\b(?:drowning|dube|beh gaya|capsized|boat\s+ulte|naav\s+palat|nauka\s+palat|water\s+rising|water\s+entering|jol|jal|pani|flood|river|trawler|boat)\b|ডুবে|জল|নৌকা|पानी|नाव|बाढ़/iu;
const BOAT_RESCUE_SIGNAL_RE =
  /\b(?:trapped|stuck|stranded|atke|phanse|roof|chad|chhat|missing|nikhoj|nikhonj|not\s+returned|no\s+radio\s+contact|capsized|drowning|dube|beh\s+gaya|cannot\s+reach|send\s+(?:a\s+)?boat|boat\s+chai|boat\s+ulte|naav\s+palat|nauka\s+palat)\b|फंसे|आठके|আটকে|ছাদে|নিখোঁজ|लापता/iu;
const AMBULANCE_RE =
  /\b(?:bleeding|khoon|unconscious|behosh|breathing|saans|labour pain|snake\s*bite|snake|saap|injured|chot|fits|seizure)\b|রক্ত|खून|অজ্ঞান|बेहोश|শ্বাস|सांस|খিঁচুনি|दौरा/iu;
const VULN_CHILD_PHRASE_RE =
  /\d{1,3}\s*(?:years?\s+old|yrs?\s+old)\s+(?:boy|girl|child)|(?:baby|babies|child|children|kids|kid|pregnant|elderly)\b/iu;
const MED_TEAM_RE =
  /\b(?:insulin|oxygen|dialysis|concentrator|ventilator|diabetic|asthma|sick|medicine|oshudh|bimar)\b/i;
const FIRE_RESCUE_PLANNER_RE =
  /\b(?:fire|aag|collapse|collapsed|buried|deyal\s+bhenge|wall\s+collapsed|chemical|gas|ped\s+gir\s+gaya|tree\s+fell|tree\s+fallen|roads?\s+blocked)\b|আগুন|ভেঙে|आग|पेड़|चिंगारी|केमिकल/iu;
const EVAC_RE =
  /\b(?:stuck|stranded|trapped|atke|phanse|roof|chad|chhat|water\s+entering|water\s+rising|flood)\b|ছাদে|आठके|আটকে|फंसे|घर\s+में\s+घुस|বাড়িতে\s+জল|বাড়িতে\s+জল|बाढ़/iu;
const POWER_RE =
  /\b(?:electricity|power|electric pole|live\s+wire|sparks?)\b|तार|चिंगारी|बिजली\s+का\s+खंभा|তার/iu;
const POLICE_RE =
  /\b(?:missing|laapata|lapata|nikhonj|not\s+returned|no\s+radio\s+contact)\b|নিখোঁজ|लापता/iu;
const DRINKING_WATER_RE = /\b(?:drinking water|peene ka pani)\b/i;
const FOOD_RE = /\b(?:food\s+packets?|food|khana|khabar|ration|ors)\b/i;
const SHELTER_RE = /\b(?:shelter|ghar toot|sone ki jagah)\b/i;

/** Tier order: life-saving (0) before mitigation (1) before relief (2). */
const UNIT_TIER: Readonly<Record<string, number>> = {
  water_rescue_boat: 0,
  ambulance_108: 0,
  medical_team: 0,
  fire_service: 1,
  civil_defence_evacuation: 1,
  power_crew: 1,
  police_assistance: 1,
  drinking_water: 2,
  relief_food: 2,
  relief_shelter: 2
};
const MAX_QUOTES = 2;

/** What every rule looks at. */
interface PlanContext {
  report: ExtractedReport;
  nfcText: string;
  text: string;
  textForWater: string;
  hasWaterWord: boolean;
  hasBoatRescueSignal: boolean;
}

/** A unit is suggested when `applies` is true; `quotes` find the words shown in the rationale. */
interface PlanRule {
  unitId: string;
  rationale: string;
  applies: (ctx: PlanContext) => boolean;
  quotes: readonly RegExp[];
}

const needs = (ctx: PlanContext, res: ExtractedReport["resourcesNeeded"][number]): boolean =>
  ctx.report.resourcesNeeded.includes(res);

/** Rules in the order they were written; the final list is re-sorted by tier. */
const PLAN_RULES: readonly PlanRule[] = [
  {
    unitId: "water_rescue_boat",
    rationale: "water rescue capability indicated",
    applies: (ctx) => needs(ctx, "rescue_boat") || (ctx.hasWaterWord && ctx.hasBoatRescueSignal),
    quotes: [WATER_WORD_RE, BOAT_RESCUE_SIGNAL_RE]
  },
  {
    unitId: "ambulance_108",
    rationale: "emergency medical transport",
    applies: (ctx) =>
      needs(ctx, "ambulance") || ctx.report.injuries.length > 0 || AMBULANCE_RE.test(ctx.text),
    quotes: [AMBULANCE_RE, VULN_CHILD_PHRASE_RE]
  },
  {
    unitId: "medical_team",
    rationale: "medical assessment and supplies",
    applies: (ctx) => needs(ctx, "medical_team") || MED_TEAM_RE.test(ctx.text),
    quotes: [MED_TEAM_RE]
  },
  {
    unitId: "fire_service",
    rationale: "fire, structural rescue, or road clearing",
    applies: (ctx) => needs(ctx, "fire_service") || FIRE_RESCUE_PLANNER_RE.test(ctx.text),
    quotes: [FIRE_RESCUE_PLANNER_RE]
  },
  {
    unitId: "civil_defence_evacuation",
    rationale: "evacuation support for stranded or flood-affected people",
    applies: (ctx) =>
      needs(ctx, "evacuation") ||
      EVAC_RE.test(ctx.textForWater) ||
      (ctx.hasWaterWord && !ctx.hasBoatRescueSignal),
    quotes: [EVAC_RE, WATER_WORD_RE, VULN_CHILD_PHRASE_RE]
  },
  {
    unitId: "power_crew",
    rationale: "power line hazard or outage",
    applies: (ctx) => needs(ctx, "power_restoration") || POWER_RE.test(ctx.text),
    quotes: [POWER_RE]
  },
  {
    unitId: "police_assistance",
    rationale: "police coordination for missing/safety report",
    applies: (ctx) => needs(ctx, "police") || POLICE_RE.test(ctx.text),
    quotes: [POLICE_RE]
  },
  {
    unitId: "drinking_water",
    rationale: "potable drinking water requested",
    applies: (ctx) => needs(ctx, "drinking_water") || DRINKING_WATER_RE.test(ctx.text),
    quotes: [DRINKING_WATER_RE]
  },
  {
    unitId: "relief_food",
    rationale: "emergency dry food supplies",
    applies: (ctx) => needs(ctx, "food") || FOOD_RE.test(ctx.text),
    quotes: [FOOD_RE, VULN_CHILD_PHRASE_RE]
  },
  {
    unitId: "relief_shelter",
    rationale: "temporary shelter needed",
    applies: (ctx) => needs(ctx, "shelter") || SHELTER_RE.test(ctx.text),
    quotes: [SHELTER_RE]
  }
];

/** Up to two distinct words from the message that triggered a rule. */
function extractQuotes(nfcText: string, patterns: readonly RegExp[]): string[] {
  const quotes: string[] = [];
  for (const pat of patterns) {
    const clean = pat.exec(nfcText)?.[0]?.trim() ?? "";
    if (clean.length > 0 && !quotes.some((q) => q.toLowerCase() === clean.toLowerCase())) {
      quotes.push(clean);
    }
    if (quotes.length >= MAX_QUOTES) {
      break;
    }
  }
  return quotes;
}

function rationaleFor(rule: PlanRule, ctx: PlanContext): string {
  const quotes = extractQuotes(ctx.nfcText, rule.quotes);
  const full =
    quotes.length > 0
      ? `Matched ${quotes.map((q) => `'${q}'`).join(", ")} (${rule.rationale})`
      : rule.rationale;
  return appendLocationNotice(full, ctx.report.location);
}

function planContext(item: PlannerItemInput): PlanContext {
  const text = item.maskedText.toLowerCase();
  const textForWater = text.replace(/\bflood\s+(?:relief\s+)?camp\b/gi, " ");
  return {
    report: item.report,
    nfcText: item.maskedText.normalize("NFC"),
    text,
    textForWater,
    hasWaterWord: WATER_WORD_RE.test(textForWater),
    hasBoatRescueSignal: BOAT_RESCUE_SIGNAL_RE.test(text)
  };
}

/**
 * Rule-based suggestions for one incident.
 * Guardrail: pranks and low-urgency "not an emergency" or injection messages get none.
 */
export function deterministicPlan(item: PlannerItemInput): ResourceSuggestion[] {
  const { report } = item;
  const notEmergencyLow =
    report.urgency === "low" &&
    (report.flags.includes("not_an_emergency") || report.flags.includes("prompt_injection"));
  if (report.flags.includes("possible_prank") || notEmergencyLow) {
    return [];
  }
  const unitMap = getUnitMap();
  const ctx = planContext(item);
  const chosen = PLAN_RULES.filter((rule) => unitMap.has(rule.unitId) && rule.applies(ctx));
  return chosen
    .map((rule) => ({ unitId: rule.unitId, rationale: rationaleFor(rule, ctx) }))
    .sort((a, b) => (UNIT_TIER[a.unitId] ?? 99) - (UNIT_TIER[b.unitId] ?? 99))
    .slice(0, MAX_SUGGESTIONS_PER_INCIDENT)
    .map(({ unitId, rationale }) => ({ unitId, label: unitMap.get(unitId)!.label, rationale }));
}
