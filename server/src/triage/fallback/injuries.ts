// Injury phrases for the rule backup, skipping negated ones ("no injuries", "nobody injured").
import { INJURY_PHRASE_RE } from "./keywords.js";

/** How far back to look for a negation word before an injury phrase. */
const NEGATION_WINDOW_CHARS = 24;
const NEGATED_BY_MESSAGE = new Set(["injured", "ghayal", "chot"]);

/** Injury phrases as written, de-duplicated, in order of appearance. */
export function extractInjuries(text: string, hasInjuryNegation: boolean): string[] {
  const nfcText = text.normalize("NFC");
  const injuries: string[] = [];
  const seen = new Set<string>();
  INJURY_PHRASE_RE.lastIndex = 0;

  let match: RegExpExecArray | null;
  while ((match = INJURY_PHRASE_RE.exec(nfcText)) !== null) {
    const phrase = match[0];
    const lower = phrase.toLowerCase();
    const prefixWindow = nfcText
      .slice(Math.max(0, match.index - NEGATION_WINDOW_CHARS), match.index)
      .toLowerCase();
    const locallyNegated = /\b(?:nobody|no\s+one|no|not|koi|keu)\s+$/.test(prefixWindow);
    if (locallyNegated || (hasInjuryNegation && NEGATED_BY_MESSAGE.has(lower)) || seen.has(lower)) {
      continue;
    }
    seen.add(lower);
    injuries.push(phrase);
  }
  return injuries;
}
