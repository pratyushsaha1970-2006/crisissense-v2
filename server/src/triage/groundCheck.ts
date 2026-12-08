import type { ExtractedReport } from "./schema.js";

const NUMBER_WORDS: Readonly<Record<number, readonly string[]>> = {
  0: ["zero", "shunya", "shunno"],
  1: ["one", "ek", "एक", "এক"],
  2: ["two", "do", "dui", "du", "दो", "দুই", "দু"],
  3: ["three", "teen", "tin", "तीन", "তিন"],
  4: ["four", "char", "chaar", "चार", "চার"],
  5: ["five", "paanch", "panch", "pach", "पांच", "पाँच", "পাঁচ"],
  6: ["six", "chhe", "chhah", "choy", "chhoy", "छह", "छः", "ছয়", "ছয়"],
  7: ["seven", "saat", "sat", "सात", "সাত"],
  8: ["eight", "aath", "aat", "at", "आठ", "আট"],
  9: ["nine", "nau", "noy", "नौ", "নয়", "নয়"],
  10: ["ten", "das", "dosh", "दस", "দশ"],
  11: ["eleven"],
  12: ["twelve"],
  13: ["thirteen"],
  14: ["fourteen"],
  15: ["fifteen"],
  16: ["sixteen"],
  17: ["seventeen"],
  18: ["eighteen"],
  19: ["nineteen"],
  20: ["twenty"]
};

const DEVANAGARI_ZERO = 0x0966;
const BENGALI_ZERO = 0x09e6;

function normalizeWhitespace(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function normalizeDigits(value: string): string {
  return value
    .replace(/[\u0966-\u096F]/g, (ch) => String(ch.charCodeAt(0) - DEVANAGARI_ZERO))
    .replace(/[\u09E6-\u09EF]/g, (ch) => String(ch.charCodeAt(0) - BENGALI_ZERO));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function hasNumberInText(count: number, originalText: string): boolean {
  const normalizedText = normalizeWhitespace(originalText);
  const digitNormalized = normalizeDigits(normalizedText);
  const digitRegex = new RegExp(`(?<!\\d)${count}(?!\\d)`);
  if (digitRegex.test(digitNormalized)) {
    return true;
  }

  const words = NUMBER_WORDS[count];
  if (!words) {
    return false;
  }

  return words.some((word) => {
    const wordRegex = new RegExp(
      `(?<![\\p{L}\\p{M}\\p{N}])${escapeRegExp(word)}(?:jon|jan|জন)?(?![\\p{L}\\p{M}\\p{N}])`,
      "iu"
    );
    return wordRegex.test(normalizedText);
  });
}

/** What the grounding check removed from one AI report. */
export interface GroundingRemovals {
  location: boolean;
  peopleCount: boolean;
  injuries: number;
  evidence: number;
  total: number;
}

/** The grounded report, verification reasons, and the removal counts used for the hallucination rate. */
export interface GroundCheckResult {
  report: ExtractedReport;
  reasons: string[];
  removals: GroundingRemovals;
}

/** Keeps only phrases that appear (whitespace-normalised) in the message; counts the rest. */
function keepGrounded(
  phrases: readonly string[],
  normalizedOriginal: string
): { kept: string[]; removed: number } {
  const kept = phrases.filter((phrase) => {
    const normalized = normalizeWhitespace(phrase);
    return normalized.length > 0 && normalizedOriginal.includes(normalized);
  });
  return { kept, removed: phrases.length - kept.length };
}

function groundLocation(location: string | null, normalizedOriginal: string): string | null {
  if (location === null) {
    return null;
  }
  const normalized = normalizeWhitespace(location);
  return normalized && normalizedOriginal.includes(normalized) ? location : null;
}

/**
 * Zero-hallucination check on an AI report: location, injuries and evidence must appear in the
 * message and the people count must be stated in it; anything else becomes unknown (null/removed).
 */
export function groundReport(report: ExtractedReport, originalText: string): GroundCheckResult {
  const normalizedOriginal = normalizeWhitespace(originalText);
  const reasons: string[] = [];

  const location = groundLocation(report.location, normalizedOriginal);
  const locationRemoved = report.location !== null && location === null;
  if (locationRemoved) {
    reasons.push("location not found in message");
  }
  const injuries = keepGrounded(report.injuries, normalizedOriginal);
  const evidence = keepGrounded(report.evidence, normalizedOriginal);
  if (injuries.removed > 0 || evidence.removed > 0) {
    reasons.push("removed unsupported detail");
  }
  const peopleRemoved =
    report.peopleCount !== null && !hasNumberInText(report.peopleCount, normalizedOriginal);
  if (peopleRemoved) {
    reasons.push("people count not found in message");
  }

  return {
    report: {
      ...report,
      location,
      peopleCount: peopleRemoved ? null : report.peopleCount,
      injuries: injuries.kept,
      evidence: evidence.kept
    },
    reasons,
    removals: {
      location: locationRemoved,
      peopleCount: peopleRemoved,
      injuries: injuries.removed,
      evidence: evidence.removed,
      total: Number(locationRemoved) + Number(peopleRemoved) + injuries.removed + evidence.removed
    }
  };
}
