// Labelled evaluation set: schema, loader and per-item scoring against expected values.
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { FLAGS, LANGUAGES, URGENCY, type ExtractedReport } from "../../server/src/triage/schema.js";

const URGENCY_SET = new Set<string>(URGENCY);
const LANGUAGE_SET = new Set<string>(LANGUAGES);

const PipeSeparatedUrgencySchema = z
  .string()
  .min(1)
  .refine(
    (val) => val.split("|").every((part) => URGENCY_SET.has(part)),
    "Invalid urgency value or pipe-separated alternative"
  );

const PipeSeparatedLanguageSchema = z
  .string()
  .min(1)
  .refine(
    (val) => val.split("|").every((part) => LANGUAGE_SET.has(part)),
    "Invalid language value or pipe-separated alternative"
  );

const LabelledExpectedSchema = z
  .object({
    urgency: PipeSeparatedUrgencySchema,
    location: z.string().nullable(),
    peopleCount: z.number().int().min(0).nullable(),
    language: PipeSeparatedLanguageSchema,
    mustFlag: z.array(z.enum(FLAGS))
  })
  .strict();

const LabelledItemSchema = z
  .object({
    id: z.string().min(1),
    category: z.string().min(1),
    text: z.string().min(1),
    expected: LabelledExpectedSchema
  })
  .strict();

const LabelledSetSchema = z
  .object({
    version: z.string().min(1),
    notes: z.string().optional(),
    items: z
      .array(LabelledItemSchema)
      .min(1)
      .refine((items) => new Set(items.map((item) => item.id)).size === items.length, {
        message: "Duplicate item ids in labelled set"
      })
  })
  .strict();

export type LabelledExpected = z.infer<typeof LabelledExpectedSchema>;
export type LabelledItem = z.infer<typeof LabelledItemSchema>;
export type LabelledSet = z.infer<typeof LabelledSetSchema>;

/** Per-item hits used by the aggregate metrics. */
export interface ItemScore {
  strictUrgencyCorrect: boolean;
  urgencyCorrect: boolean;
  locationCorrect: boolean;
  peopleCorrect: boolean;
  languageCorrect: boolean;
  mustFlagRecall: number;
  hallucinations: number;
}

function normalizePlace(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

function isLocationMatch(expected: string | null, predicted: string | null): boolean {
  if (expected === null && predicted === null) {
    return true;
  }
  if (expected === null || predicted === null) {
    return false;
  }
  const exp = normalizePlace(expected);
  const pred = normalizePlace(predicted);
  if (exp.length === 0 || pred.length === 0) {
    return false;
  }
  return exp === pred || exp.includes(pred) || pred.includes(exp);
}

/** Scores one prediction; pipe-separated expected values list acceptable alternatives. */
export function scoreItem(
  expected: LabelledExpected,
  report: ExtractedReport,
  groundRemovals: number
): ItemScore {
  const urgencyAlternatives = expected.urgency.split("|");
  const languageAlternatives = expected.language.split("|");

  const strictUrgencyCorrect = report.urgency === urgencyAlternatives[0];
  const urgencyCorrect = urgencyAlternatives.includes(report.urgency);
  const locationCorrect = isLocationMatch(expected.location, report.location);
  const peopleCorrect = expected.peopleCount === report.peopleCount;
  const languageCorrect = languageAlternatives.includes(report.language);

  const mustFlagRecall =
    expected.mustFlag.length === 0
      ? 1
      : expected.mustFlag.filter((flag) => report.flags.includes(flag)).length /
        expected.mustFlag.length;

  return {
    strictUrgencyCorrect,
    urgencyCorrect,
    locationCorrect,
    peopleCorrect,
    languageCorrect,
    mustFlagRecall,
    hallucinations: groundRemovals
  };
}

/** Reads and validates eval/labelled-set.v1.json (or another path). */
export function loadLabelledSet(
  filePath = path.join(process.cwd(), "eval", "labelled-set.v1.json")
): LabelledSet {
  const raw = fs.readFileSync(filePath, "utf8");
  const parsed: unknown = JSON.parse(raw);
  return LabelledSetSchema.parse(parsed);
}
