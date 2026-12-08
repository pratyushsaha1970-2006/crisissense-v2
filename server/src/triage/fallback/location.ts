// Location for the rule backup: only places in the gazetteer, plus a known suffix
// such as "bus stand" when it follows the place name in the text.
import { findPlaceInText } from "../../knowledge/gazetteer.js";
import { PLACE_SUFFIXES } from "./keywords.js";
import { escapeRegExp } from "./text.js";

const SUFFIX_PATTERN = PLACE_SUFFIXES.map((s) => s.replace(/\s+/g, "\\s+")).join("|");

/** The place as written in the text, or null when no gazetteer place is mentioned. */
export function extractLocation(text: string): string | null {
  const baseAlias = findPlaceInText(text);
  if (baseAlias === null) {
    return null;
  }
  const locationPattern = new RegExp(
    `(?<![\\p{L}\\p{M}\\p{N}])${escapeRegExp(baseAlias)}(?:\\s+(?:${SUFFIX_PATTERN}))?(?![\\p{L}\\p{M}\\p{N}])`,
    "iu"
  );
  const match = locationPattern.exec(text.normalize("NFC"));
  return match?.[0] ? match[0].replace(/\s+/g, " ").trim() : baseAlias;
}
