// Hazard vocabulary for the Deduper: which incident types a message mentions, its primary
// type, and whether it reads as an update or a "situation resolved" note.
import type { DeduperItemInput } from "./types.js";

/** Hazard buckets, ordered by incident specificity (most specific first). */
export const HAZARD_BUCKETS: ReadonlyArray<{ token: string; pattern: RegExp }> = [
  {
    token: "boat_capsized",
    pattern:
      /\b(?:capsized|ulte\s+geche|ulte|naav\s+palat|nauka\s+palat|boat\s+palat|palat\s+gayi|boat\s+sunk|boat\s+sinking)\b|নৌকা\s*(?:ডুব|উল্টে)|नाव\s*पलट/iu
  },
  {
    token: "missing",
    pattern: /\b(?:missing|laapata|lapata|nikhoj|nikhonj|washed\s+away)\b|নিখোঁজ|लापता/iu
  },
  {
    token: "collapse",
    pattern:
      /\b(?:collapse|collapsed|buried|mud\s*slide|gir\s+gaya|bhenge|chapa|deyal|dhose|malba)\b|ভেঙে|गिर|ढह|मलबा|দেয়াল|চাপা/iu
  },
  {
    token: "fire",
    pattern: /\b(?:fire|aag|smoke|burn)\b|আগুন|आग/iu
  },
  {
    token: "chemical",
    pattern: /\b(?:chemical|gas|leak|smell|fumes|dizzy|chakkar)\b|केमिकल|गैस|गंध|चक्कर|গ্যাস/iu
  },
  {
    token: "trapped_roof",
    pattern:
      /\b(?:trapped|stuck|stranded|atke|phanse|roof|chad|chhat|terrace)\b|ছাদে|আটকে|आठके|अटके|फंसे|छत/iu
  },
  {
    token: "medical_bleeding",
    pattern:
      /\b(?:bleeding|khoon|rokto|injured|chot|unconscious|behosh|breathing|saans|labour|snake|saap|insulin|oxygen|diabetic|fits|fever)\b|খুন|खून|রক্ত|অজ্ঞান|শ্বাস/iu
  },
  {
    token: "power",
    pattern: /\b(?:electricity|power|electric\s+pole)\b/i
  },
  {
    token: "flood_water",
    pattern: /\b(?:water|flood|jol|jal|pani|dube|drowning)\b|জল|বাঁধ|पानी|बाढ़/iu
  },
  {
    token: "food_water_relief",
    pattern: /\b(?:food|khana|khabar|drinking\s+water|shelter)\b/i
  }
];

const UPDATE_MARKER_RE = /\b(?:update|found|rescued|still\s+missing|ab|ekhon)\b|অবশেষে|अपडेट/iu;

/** Hazard tokens found in the text, injuries and resources of one item. */
export function extractSituationTokens(item: DeduperItemInput): Set<string> {
  const combined = `${item.maskedText} ${item.report.injuries.join(" ")} ${item.report.resourcesNeeded.join(" ")}`;
  const tokens = new Set<string>();
  for (const bucket of HAZARD_BUCKETS) {
    if (bucket.pattern.test(combined)) {
      tokens.add(bucket.token);
    }
  }
  return tokens;
}

/** The most specific hazard type in the item (bucket order), or null. */
export function getPrimaryType(item: DeduperItemInput): string | null {
  const tokens = extractSituationTokens(item);
  return HAZARD_BUCKETS.find((bucket) => tokens.has(bucket.token))?.token ?? null;
}

/** Human label for a hazard token ("boat_capsized" -> "boat capsized"). */
export function formatIncidentTypeLabel(typeToken: string | null): string {
  return typeToken ? typeToken.replace(/_/g, " ") : "same incident";
}

/** True when the text reads like an update ("update", "found", "still missing", ...). */
export function isUpdateText(text: string): boolean {
  return UPDATE_MARKER_RE.test(text);
}

/** True for "all clear" style messages, which are never merged on similarity alone. */
export function isStatusResolutionUpdate(item: DeduperItemInput): boolean {
  if (item.report.flags.includes("not_an_emergency")) {
    return true;
  }
  return /\b(?:under\s+control|roads?\s+clear|cleared|all\s+safe)\b/i.test(item.maskedText);
}
