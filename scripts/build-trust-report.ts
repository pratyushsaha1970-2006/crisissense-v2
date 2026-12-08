import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  confusionMatrix,
  summarizePerLanguage,
  summarizeRecords,
  type ItemEvalRecord,
  type PerLanguageMetrics
} from "./eval.js";

export interface TrustReportTotals {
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

export interface TrustReportEntry {
  version: string;
  evaluatedAt: string;
  mode: "ai" | "offline";
  modelsUsed: string[];
  count: number;
  totals: TrustReportTotals;
  perLanguage: PerLanguageMetrics;
  confusionMatrix: number[][];
  fallbackCount: number;
}

export interface TrustReport {
  offline: TrustReportEntry | null;
  ai: TrustReportEntry | null;
}

export interface EvalResultInput {
  version: string;
  evaluatedAt: string;
  mode: "ai" | "offline";
  meta?: {
    modelsUsed?: string[];
  };
  totals: Omit<TrustReportTotals, "strictUrgencyAccuracy" | "criticalPrecision" | "aiCoverage"> & {
    strictUrgencyAccuracy?: number;
    criticalPrecision?: number | null;
    aiCoverage?: number;
  };
  perLanguage?: PerLanguageMetrics;
  confusionMatrix?: number[][];
  items?: ItemEvalRecord[];
}

function criticalPrecisionFromMatrix(matrix: readonly number[][]): number | null {
  let predictedCritical = 0;
  for (const row of matrix) {
    predictedCritical += row[0] ?? 0;
  }
  if (predictedCritical === 0) {
    return null;
  }
  const trueCritical = matrix[0]?.[0] ?? 0;
  return trueCritical / predictedCritical;
}

/** Saved matrix if present, else rebuilt from items, else all zeros. */
function matrixFor(raw: EvalResultInput, items: NonNullable<EvalResultInput["items"]>): number[][] {
  if (Array.isArray(raw.confusionMatrix) && raw.confusionMatrix.length === 4) {
    return raw.confusionMatrix.map((row) => [...row]);
  }
  return items.length > 0 ? confusionMatrix(items) : [0, 1, 2, 3].map(() => [0, 0, 0, 0]);
}

/** One Trust panel column from a saved eval result; older files get missing metrics derived. */
function extractTrustReportEntry(raw: EvalResultInput | null): TrustReportEntry | null {
  if (!raw) {
    return null;
  }

  const items = Array.isArray(raw.items) ? raw.items : [];
  const matrix = matrixFor(raw, items);

  const derived = items.length > 0 ? summarizeRecords(items) : null;
  const fallbackCount = raw.totals.fallbackCount;
  const count = raw.totals.count;
  const aiCoverage = raw.totals.aiCoverage ?? (count === 0 ? 0 : (count - fallbackCount) / count);

  return {
    version: raw.version,
    evaluatedAt: raw.evaluatedAt,
    mode: raw.mode,
    modelsUsed: [...(raw.meta?.modelsUsed ?? [])],
    count,
    totals: {
      ...raw.totals,
      strictUrgencyAccuracy:
        raw.totals.strictUrgencyAccuracy ??
        derived?.strictUrgencyAccuracy ??
        raw.totals.urgencyAccuracy,
      criticalPrecision:
        raw.totals.criticalPrecision !== undefined
          ? raw.totals.criticalPrecision
          : derived
            ? derived.criticalPrecision
            : criticalPrecisionFromMatrix(matrix),
      aiCoverage
    },
    perLanguage: raw.perLanguage ?? summarizePerLanguage(items),
    confusionMatrix: matrix,
    fallbackCount
  };
}

export function buildTrustReport(
  offlineRaw: EvalResultInput | null,
  aiRaw: EvalResultInput | null
): TrustReport {
  return {
    offline: extractTrustReportEntry(offlineRaw),
    ai: extractTrustReportEntry(aiRaw)
  };
}

function readJsonIfExists(filePath: string): EvalResultInput | null {
  if (!fs.existsSync(filePath)) {
    return null;
  }
  const text = fs.readFileSync(filePath, "utf8");
  return JSON.parse(text) as EvalResultInput;
}

function writeTrustReportFile(rootDir: string = process.cwd()): TrustReport {
  const resultsDir = path.join(rootDir, "eval", "results");
  const offlineRaw = readJsonIfExists(path.join(resultsDir, "latest-offline.json"));
  const aiRaw = readJsonIfExists(path.join(resultsDir, "latest-ai.json"));

  const report = buildTrustReport(offlineRaw, aiRaw);

  const outPath = path.join(rootDir, "client", "src", "data", "trust-report.json");
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return report;
}

const isMain =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const report = writeTrustReportFile();
  console.log(
    `Built client/src/data/trust-report.json (offline=${report.offline ? report.offline.count : "null"}, ai=${report.ai ? report.ai.count : "null"})`
  );
}
