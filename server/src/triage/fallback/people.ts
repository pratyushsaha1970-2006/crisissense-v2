// People count for the rule backup: "4 people", "char log", "৫ জন", "tinjon" and similar.
// Ages ("5 years") are skipped. Returns the matched span so it can be shown as evidence.
import { COUNT_UNITS, NUMBER_WORDS } from "./keywords.js";
import { escapeRegExp, normalizeDigits } from "./text.js";

const MAX_PEOPLE = 100000;
const NUMBER_WORD_KEYS = Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length);
const UNIT_PATTERN = COUNT_UNITS.map(escapeRegExp).join("|");
const NUM_WORD_PATTERN = NUMBER_WORD_KEYS.map(escapeRegExp).join("|");

const SPACED_COUNT_RE = new RegExp(
  `(?<![\\p{L}\\p{M}\\p{N}\\-])((?:[\\d०-९০-৯]+)|(?:${NUM_WORD_PATTERN}))((?:\\s+[^\\s,.;:!?]+){0,2}\\s+(?:${UNIT_PATTERN}))(?![\\p{L}\\p{M}\\p{N}])`,
  "giu"
);
const GLUED_COUNT_RE = new RegExp(
  `(?<![\\p{L}\\p{M}\\p{N}])((?:${NUM_WORD_PATTERN})(?:jon|jan|জন))(?![\\p{L}\\p{M}\\p{N}])`,
  "giu"
);
const AGE_CONTEXT_RE = /^\s*(?:years?|yrs?|yo|bochor|বছর|saal|साल)\b/iu;

/** A digit string (any script) or a number word, or null. */
function parseNumericToken(raw: string): number | null {
  const normalized = normalizeDigits(raw.trim().toLowerCase());
  if (/^\d+$/.test(normalized)) {
    const val = Number.parseInt(normalized, 10);
    return Number.isInteger(val) && val >= 0 && val <= MAX_PEOPLE ? val : null;
  }
  return NUMBER_WORDS[normalized] ?? null;
}

function spacedCount(nfcText: string): { count: number; span: string } | null {
  SPACED_COUNT_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = SPACED_COUNT_RE.exec(nfcText)) !== null) {
    if (AGE_CONTEXT_RE.test(match[2]!)) {
      continue;
    }
    const val = parseNumericToken(match[1]!);
    if (val !== null) {
      return { count: val, span: match[0] };
    }
  }
  return null;
}

function gluedCount(nfcText: string): { count: number; span: string } | null {
  GLUED_COUNT_RE.lastIndex = 0;
  const glued = GLUED_COUNT_RE.exec(nfcText);
  if (!glued) {
    return null;
  }
  const val = parseNumericToken(glued[1]!.replace(/(?:jon|jan|জন)$/iu, ""));
  return val !== null ? { count: val, span: glued[0] } : null;
}

/** The first people count in the text and the span it came from; nulls when none is stated. */
export function extractPeopleCountWithSpan(text: string): {
  count: number | null;
  span: string | null;
} {
  const nfcText = text.normalize("NFC");
  return spacedCount(nfcText) ?? gluedCount(nfcText) ?? { count: null, span: null };
}
