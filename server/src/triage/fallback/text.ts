// Small text helpers shared by the rule-backup extractors.
import { BENGALI_ZERO, DEVANAGARI_ZERO } from "./keywords.js";

/** Escapes a literal string for use inside a RegExp. */
export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Converts Devanagari and Bengali digits to ASCII digits. */
export function normalizeDigits(value: string): string {
  return value
    .replace(/[०-९]/g, (ch) => String(ch.charCodeAt(0) - DEVANAGARI_ZERO))
    .replace(/[০-৯]/g, (ch) => String(ch.charCodeAt(0) - BENGALI_ZERO));
}

/** NFC-normalised, whitespace-collapsed, lower-cased text for containment checks. */
export function normalizeForMatch(text: string): string {
  return text.normalize("NFC").trim().replace(/\s+/g, " ").toLowerCase();
}
