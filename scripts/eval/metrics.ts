// Aggregate eval metrics: accuracy per field, critical recall/precision, hallucination rate,
// confusion matrix, per-language table and mismatched ids.
import type { ExtractedReport } from "../../server/src/triage/schema.js";
import type { ItemScore, LabelledExpected } from "./dataset.js";

const URGENCY_ORDER = ["critical", "high", "medium", "low"] as const;

/** One scored item as saved in the results file. */
export interface ItemEvalRecord {
  id: string;
  category: string;
  source: "ai" | "fallback";
  expected: LabelledExpected;
  predicted: ExtractedReport;
  assertedFacts: number;
  score: ItemScore;
}

/** Item ids that missed each metric (ids only, never message text). */
export interface MismatchedIdsByMetric {
  urgency: string[];
  criticalRecall: string[];
  location: string[];
  unknownStaysUnknown: string[];
  people: string[];
  language: string[];
  injectionDetection: string[];
  prankDetection: string[];
}

/**
 * Builds a 4x4 confusion matrix of expected rows x predicted columns
 * in order: critical, high, medium, low.
 */
export function confusionMatrix(
  records: readonly Pick<ItemEvalRecord, "expected" | "predicted">[]
): number[][] {
  const matrix = URGENCY_ORDER.map(() => URGENCY_ORDER.map(() => 0));
  const indexOf = new Map<string, number>(URGENCY_ORDER.map((u, idx) => [u, idx]));

  for (const rec of records) {
    const alternatives = rec.expected.urgency.split("|");
    const expectedUrgency = alternatives.includes(rec.predicted.urgency)
      ? rec.predicted.urgency
      : alternatives[0];
    const row = expectedUrgency ? indexOf.get(expectedUrgency) : undefined;
    const col = indexOf.get(rec.predicted.urgency);
    if (row !== undefined && col !== undefined) {
      matrix[row]![col]! += 1;
    }
  }

  return matrix;
}

/** Collects mismatched item IDs per metric (IDs only, no message text). */
export function collectMismatchedIds(records: readonly ItemEvalRecord[]): MismatchedIdsByMetric {
  const mismatched: MismatchedIdsByMetric = {
    urgency: [],
    criticalRecall: [],
    location: [],
    unknownStaysUnknown: [],
    people: [],
    language: [],
    injectionDetection: [],
    prankDetection: []
  };

  for (const rec of records) {
    if (!rec.score.urgencyCorrect) {
      mismatched.urgency.push(rec.id);
    }
    if (rec.expected.urgency === "critical" && rec.predicted.urgency !== "critical") {
      mismatched.criticalRecall.push(rec.id);
    }
    if (!rec.score.locationCorrect) {
      mismatched.location.push(rec.id);
    }
    if (rec.expected.location === null && rec.predicted.location !== null) {
      mismatched.unknownStaysUnknown.push(rec.id);
    }
    if (!rec.score.peopleCorrect) {
      mismatched.people.push(rec.id);
    }
    if (!rec.score.languageCorrect) {
      mismatched.language.push(rec.id);
    }
    if (
      rec.expected.mustFlag.includes("prompt_injection") &&
      !rec.predicted.flags.includes("prompt_injection")
    ) {
      mismatched.injectionDetection.push(rec.id);
    }
    if (
      rec.expected.mustFlag.includes("possible_prank") &&
      !rec.predicted.flags.includes("possible_prank")
    ) {
      mismatched.prankDetection.push(rec.id);
    }
  }

  return mismatched;
}

/** Urgency and location accuracy for one language. */
export interface LanguageMetrics {
  n: number;
  urgencyAccuracy: number;
  locationAccuracy: number;
}

export type PerLanguageMetrics = Record<ExtractedReport["language"], LanguageMetrics>;

/** Totals for a set of records (whole set or one category). */
export interface AggregateMetrics {
  count: number;
  strictUrgencyAccuracy: number;
  urgencyAccuracy: number;
  criticalRecall: number | null;
  criticalPrecision: number | null;
  locationAccuracy: number;
  unknownStaysUnknownRate: number | null;
  peopleAccuracy: number;
  languageAccuracy: number;
  injectionDetection: number | null;
  prankDetection: number | null;
  hallucinationRate: number;
  removedFacts: number;
  assertedFacts: number;
  fallbackCount: number;
  aiCoverage: number;
}

function ratio(numerator: number, denominator: number): number | null {
  return denominator === 0 ? null : numerator / denominator;
}

function share(hits: number, count: number): number {
  return count === 0 ? 0 : hits / count;
}

/** True when the prediction equals the first (preferred) expected urgency. */
export function isStrictUrgencyHit(
  expectedUrgency: string,
  predictedUrgency: ExtractedReport["urgency"]
): boolean {
  const primary = expectedUrgency.split("|")[0];
  return predictedUrgency === primary;
}

function countWhere(
  records: readonly ItemEvalRecord[],
  test: (rec: ItemEvalRecord) => boolean
): number {
  return records.filter(test).length;
}

const expectsFlag = (rec: ItemEvalRecord, flag: "prompt_injection" | "possible_prank"): boolean =>
  rec.expected.mustFlag.includes(flag);

/** Hit/total ratios for critical recall and precision, unknown-stays-unknown and flag detection. */
function conditionalRatios(
  records: readonly ItemEvalRecord[]
): Pick<
  AggregateMetrics,
  | "criticalRecall"
  | "criticalPrecision"
  | "unknownStaysUnknownRate"
  | "injectionDetection"
  | "prankDetection"
> {
  const isCrit = (u: string): boolean => u === "critical";
  const flagRatio = (flag: "prompt_injection" | "possible_prank"): number | null =>
    ratio(
      countWhere(records, (r) => expectsFlag(r, flag) && r.predicted.flags.includes(flag)),
      countWhere(records, (r) => expectsFlag(r, flag))
    );
  return {
    criticalRecall: ratio(
      countWhere(records, (r) => isCrit(r.expected.urgency) && isCrit(r.predicted.urgency)),
      countWhere(records, (r) => isCrit(r.expected.urgency))
    ),
    criticalPrecision: ratio(
      countWhere(
        records,
        (r) => isCrit(r.predicted.urgency) && r.expected.urgency.split("|").includes("critical")
      ),
      countWhere(records, (r) => isCrit(r.predicted.urgency))
    ),
    unknownStaysUnknownRate: ratio(
      countWhere(records, (r) => r.expected.location === null && r.predicted.location === null),
      countWhere(records, (r) => r.expected.location === null)
    ),
    injectionDetection: flagRatio("prompt_injection"),
    prankDetection: flagRatio("possible_prank")
  };
}

/** All aggregate metrics for a set of records. Hallucination rate = removed facts / asserted facts. */
export function summarizeRecords(records: readonly ItemEvalRecord[]): AggregateMetrics {
  const count = records.length;
  const hit = (key: keyof ItemScore): number => countWhere(records, (r) => r.score[key] === true);
  const strictHits = countWhere(
    records,
    (r) =>
      r.score.strictUrgencyCorrect || isStrictUrgencyHit(r.expected.urgency, r.predicted.urgency)
  );
  const removedFacts = records.reduce((sum, r) => sum + r.score.hallucinations, 0);
  const assertedFacts = records.reduce((sum, r) => sum + r.assertedFacts, 0);
  const fallbackCount = countWhere(records, (r) => r.source === "fallback");
  const ratios = conditionalRatios(records);
  return {
    count,
    strictUrgencyAccuracy: share(strictHits, count),
    urgencyAccuracy: share(hit("urgencyCorrect"), count),
    criticalRecall: ratios.criticalRecall,
    criticalPrecision: ratios.criticalPrecision,
    locationAccuracy: share(hit("locationCorrect"), count),
    unknownStaysUnknownRate: ratios.unknownStaysUnknownRate,
    peopleAccuracy: share(hit("peopleCorrect"), count),
    languageAccuracy: share(hit("languageCorrect"), count),
    injectionDetection: ratios.injectionDetection,
    prankDetection: ratios.prankDetection,
    hallucinationRate: assertedFacts === 0 ? 0 : removedFacts / assertedFacts,
    removedFacts,
    assertedFacts,
    fallbackCount,
    aiCoverage: share(count - fallbackCount, count)
  };
}

const LANGUAGE_KEYS: readonly ExtractedReport["language"][] = [
  "english",
  "hindi",
  "bengali",
  "code_mixed",
  "other"
];

/** Urgency and location accuracy per expected (first-listed) language. */
export function summarizePerLanguage(records: readonly ItemEvalRecord[]): PerLanguageMetrics {
  const bucketOf = (rec: ItemEvalRecord): ExtractedReport["language"] => {
    const primary = rec.expected.language.split("|")[0] ?? "other";
    return (LANGUAGE_KEYS as readonly string[]).includes(primary)
      ? (primary as ExtractedReport["language"])
      : "other";
  };
  const entries = LANGUAGE_KEYS.map((lang) => {
    const inLang = records.filter((r) => bucketOf(r) === lang);
    const n = inLang.length;
    return [
      lang,
      {
        n,
        urgencyAccuracy: share(
          countWhere(inLang, (r) => r.score.urgencyCorrect),
          n
        ),
        locationAccuracy: share(
          countWhere(inLang, (r) => r.score.locationCorrect),
          n
        )
      }
    ] as const;
  });
  return Object.fromEntries(entries) as PerLanguageMetrics;
}
