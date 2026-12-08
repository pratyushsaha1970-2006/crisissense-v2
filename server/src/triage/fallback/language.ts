// Language detection for the rule backup: script first, then romanized marker words.
import type { ExtractedReport } from "../schema.js";
import { BENGALI_REGEX, DEVANAGARI_REGEX, LANGUAGE_MARKERS } from "./keywords.js";

type Language = ExtractedReport["language"];

/** Marker words needed before we call text romanized Hindi or Bengali. */
const MIN_MARKERS = 2;
/** Common English words that make romanized text count as code-mixed. */
const MIN_ENGLISH_FOR_MIXED = 3;
/** Share of ASCII letters needed to call text English. */
const MIN_ASCII_SHARE = 0.5;

function fromScript(
  hasBengali: boolean,
  hasDevanagari: boolean,
  latinWords: readonly string[]
): Language {
  if (hasBengali && hasDevanagari) {
    return "code_mixed";
  }
  const englishWordCount = latinWords.filter((word) => word.length >= 2).length;
  if (englishWordCount >= 2) {
    return "code_mixed";
  }
  return hasBengali ? "bengali" : "hindi";
}

function countMarkers(words: ReadonlySet<string>, markers: readonly string[]): number {
  return markers.filter((word) => words.has(word)).length;
}

function fromRomanized(latinWords: readonly string[]): Language | null {
  const wordSet = new Set(latinWords);
  const bengaliCount = countMarkers(wordSet, LANGUAGE_MARKERS.bengali);
  const hindiCount = countMarkers(wordSet, LANGUAGE_MARKERS.hindi);
  if (bengaliCount >= MIN_MARKERS && hindiCount >= MIN_MARKERS) {
    return "code_mixed";
  }
  if (bengaliCount < MIN_MARKERS && hindiCount < MIN_MARKERS) {
    return null;
  }
  const englishCount = countMarkers(wordSet, LANGUAGE_MARKERS.englishCommon);
  if (englishCount >= MIN_ENGLISH_FOR_MIXED) {
    return "code_mixed";
  }
  return bengaliCount >= MIN_MARKERS ? "bengali" : "hindi";
}

function isMostlyAscii(text: string): boolean {
  const nonSpace = text.replace(/\s+/g, "");
  const asciiLetters = (nonSpace.match(/[a-zA-Z]/g) ?? []).length;
  return (
    nonSpace.length > 0 && asciiLetters > 0 && asciiLetters / nonSpace.length >= MIN_ASCII_SHARE
  );
}

/** Best-guess language: script, then romanized marker words, then the ASCII share. */
export function detectLanguage(text: string): Language {
  const hasDevanagari = DEVANAGARI_REGEX.test(text);
  const hasBengali = BENGALI_REGEX.test(text);
  const latinWords = text.toLowerCase().match(/\b[a-z]+\b/g) ?? [];
  if (hasBengali || hasDevanagari) {
    return fromScript(hasBengali, hasDevanagari, latinWords);
  }
  return fromRomanized(latinWords) ?? (isMostlyAscii(text) ? "english" : "other");
}
