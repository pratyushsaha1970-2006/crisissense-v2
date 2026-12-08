// Resources for the rule backup, checked in a fixed order. A boat is only suggested
// when the text has both a water word and a rescue signal; water alone means evacuation.
import type { ExtractedReport } from "../schema.js";
import { ELECTRIC_HAZARD_NATIVE_RE, FLOOD_CAMP_RE } from "./keywords.js";

type Resource = ExtractedReport["resourcesNeeded"][number];

const MAX_RESOURCES = 8;

const WATER_WORD_RE =
  /\b(?:water\s+rising|water\s+entering|jol|jal|pani|dube|drowning|capsized|flood|river|trawler|boat|boat\s+ulte)\b|জল|নৌকা|पानी|नाव|बाढ़/iu;
const BOAT_RESCUE_SIGNAL_RE =
  /\b(?:trapped|stuck|stranded|atke|phanse|roof|chad|chhat|missing|nikhoj|nikhonj|not\s+returned|no\s+radio\s+contact|capsized|drowning|dube|beh\s+gaya|cannot\s+reach|send\s+(?:a\s+)?boat|boat\s+chai|boat\s+ulte|naav\s+palat|nauka\s+palat)\b|फंसे|आठके|আটকে|ছাদে|নিখোঁজ|लापता/iu;
const AMBULANCE_RE =
  /\b(?:ambulance|bleeding|rokto|unconscious|behosh|breathing|saans|labour|snake\s*bite|chot|injured)\b|রক্ত|खून/iu;

/** Resource rules after the water/boat rule, in the order their resources are listed. */
const RESOURCE_RULES: ReadonlyArray<{
  resource: Resource;
  test: (text: string, injuries: readonly string[]) => boolean;
}> = [
  {
    resource: "ambulance",
    test: (text, injuries) => injuries.length > 0 || AMBULANCE_RE.test(text)
  },
  {
    resource: "medical_team",
    test: (text) =>
      /\b(?:insulin|oxygen|dialysis|concentrator|ventilator|diabetic|medicine|oshudh)\b/i.test(text)
  },
  {
    resource: "fire_service",
    test: (text) =>
      /\b(?:fire|aag|collapse|collapsed|bhenge|deyal|chemical|gas|ped\s+gir)\b|आग|आगुन|ঢह|चिंगारी|केमिकल/iu.test(
        text
      )
  },
  {
    resource: "evacuation",
    test: (text) => /\b(?:stuck|stranded|trapped|atke|phanse)\b|আটকে|फंसे/iu.test(text)
  },
  {
    resource: "power_restoration",
    test: (text) => ELECTRIC_HAZARD_NATIVE_RE.test(text) || /\bpower\s+cut\b/i.test(text)
  },
  {
    resource: "police",
    test: (text) =>
      /\b(?:missing|laapata|lapata|nikhonj|not\s+returned|no\s+radio\s+contact)\b|নিখোঁজ|लापता/iu.test(
        text
      )
  },
  {
    resource: "drinking_water",
    test: (text) => /\b(?:drinking\s+water|peene\s+ka\s+pani)\b/i.test(text)
  },
  { resource: "food", test: (text) => /\b(?:food|khana|khabar|ration|ors)\b/i.test(text) },
  { resource: "shelter", test: (text) => /\b(?:shelter|sone\s+ki\s+jagah)\b/i.test(text) }
];

/** Boat when water + rescue signal, evacuation when only water ("flood camp" is not water). */
function waterResource(text: string): Resource | null {
  const hasWaterWord = WATER_WORD_RE.test(text.replace(FLOOD_CAMP_RE, " "));
  if (!hasWaterWord) {
    return null;
  }
  return BOAT_RESCUE_SIGNAL_RE.test(text) ? "rescue_boat" : "evacuation";
}

/**
 * Resources the text asks for or clearly implies, max 8, no duplicates.
 * Guardrail: status-only or "not an emergency" messages get no resources.
 */
export function inferResources(
  text: string,
  injuries: readonly string[],
  isNegatedOrStatusOnly: boolean
): Resource[] {
  if (isNegatedOrStatusOnly) {
    return [];
  }
  const candidates = [
    waterResource(text),
    ...RESOURCE_RULES.filter((rule) => rule.test(text, injuries)).map((rule) => rule.resource)
  ];
  const out: Resource[] = [];
  for (const res of candidates) {
    if (res !== null && !out.includes(res) && out.length < MAX_RESOURCES) {
      out.push(res);
    }
  }
  return out;
}
