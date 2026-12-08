// Evidence for rule-backup reports: verbatim spans from the message only, so the
// grounding check never has anything to remove.
import { normalizeForMatch } from "./text.js";

const MAX_EVIDENCE = 6;
const MAX_SPAN_CHARS = 200;

/** Keeps up to six unique spans, in the order given, that appear verbatim in the text. */
export function collectEvidence(
  nfcText: string,
  spans: ReadonlyArray<string | null | undefined>
): string[] {
  const normOrig = normalizeForMatch(nfcText);
  const evidence: string[] = [];
  const seen = new Set<string>();
  for (const raw of spans) {
    const trimmed = raw?.trim() ?? "";
    const key = trimmed.toLowerCase();
    const usable =
      trimmed.length > 0 &&
      trimmed.length <= MAX_SPAN_CHARS &&
      !seen.has(key) &&
      evidence.length < MAX_EVIDENCE;
    if (usable && normOrig.includes(trimmed.replace(/\s+/g, " ").toLowerCase())) {
      seen.add(key);
      evidence.push(trimmed);
    }
  }
  return evidence;
}
