// Turns triage output into scored records, prints the console table and writes
// eval/results/latest-<mode>.json.
import fs from "node:fs";
import path from "node:path";
import type { TriageOutput } from "../../server/src/triage/triageService.js";
import { scoreItem, type LabelledSet } from "./dataset.js";
import {
  collectMismatchedIds,
  confusionMatrix,
  summarizePerLanguage,
  summarizeRecords,
  type AggregateMetrics,
  type ItemEvalRecord
} from "./metrics.js";

type AgentSources = Record<string, { ai: number; rules: number; cache: number }>;

/** Scores every labelled item against its triage result. */
export function buildRecords(dataset: LabelledSet, output: TriageOutput): ItemEvalRecord[] {
  return dataset.items.map((item, idx) => {
    const res = output.results[idx]!;
    const groundStat = output.groundingStats[idx]!;
    return {
      id: item.id,
      category: item.category,
      source: res.source,
      expected: item.expected,
      predicted: res.report,
      assertedFacts: groundStat.assertedFacts,
      score: scoreItem(item.expected, res.report, groundStat.removedFacts)
    };
  });
}

function summarizeByCategory(records: readonly ItemEvalRecord[]): Record<string, AggregateMetrics> {
  const byCategory = new Map<string, ItemEvalRecord[]>();
  for (const rec of records) {
    byCategory.set(rec.category, [...(byCategory.get(rec.category) ?? []), rec]);
  }
  return Object.fromEntries(
    [...byCategory].map(([category, recs]) => [category, summarizeRecords(recs)])
  );
}

/** How often each agent ran on AI, rules or cache across all results. */
function countAgentSources(output: TriageOutput): AgentSources {
  const sources: AgentSources = {};
  for (const step of output.results.flatMap((res) => res.trace)) {
    const entry = sources[step.agent] ?? { ai: 0, rules: 0, cache: 0 };
    entry[step.source] += 1;
    sources[step.agent] = entry;
  }
  return sources;
}

function fmtPct(value: number | null): string {
  return value === null ? "n/a" : `${(value * 100).toFixed(1)}%`;
}

function tableRow(category: string, m: AggregateMetrics): Record<string, string | number> {
  return {
    category,
    n: m.count,
    urgency: fmtPct(m.urgencyAccuracy),
    critRecall: fmtPct(m.criticalRecall),
    location: fmtPct(m.locationAccuracy),
    unknownOk: fmtPct(m.unknownStaysUnknownRate),
    people: fmtPct(m.peopleAccuracy),
    injection: fmtPct(m.injectionDetection),
    prank: fmtPct(m.prankDetection),
    hallucRate: fmtPct(m.hallucinationRate),
    fallback: m.fallbackCount
  };
}

/** Scores, prints and saves one eval run. Returns the path of the written file. */
export function writeReport(
  dataset: LabelledSet,
  output: TriageOutput,
  mode: "ai" | "offline"
): string {
  const records = buildRecords(dataset, output);
  const byCategory = summarizeByCategory(records);
  const totals = summarizeRecords(records);
  const agentSources = countAgentSources(output);

  console.log(`\nCrisisSense Eval (${mode}) - ${dataset.version} (${records.length} items)`);
  console.table([
    ...Object.entries(byCategory).map(([c, m]) => tableRow(c, m)),
    tableRow("TOTAL", totals)
  ]);
  console.log("Agent sources:", agentSources);

  const summary = {
    version: dataset.version,
    mode,
    evaluatedAt: new Date().toISOString(),
    meta: output.meta,
    agentSources,
    totals,
    perLanguage: summarizePerLanguage(records),
    confusionMatrix: confusionMatrix(records),
    mismatchedIds: collectMismatchedIds(records),
    byCategory,
    items: records
  };
  const outDir = path.join(process.cwd(), "eval", "results");
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, `latest-${mode}.json`);
  fs.writeFileSync(outPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  return outPath;
}
