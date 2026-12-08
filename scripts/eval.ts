// CLI: npm run eval -- --offline (rule backup, no key) or --ai (live Gemini, paced).
// Scores the 40-item labelled set and writes eval/results/latest-<mode>.json.
// The modules live in ./eval/ (dataset, metrics, aiRunner, report).
import "dotenv/config";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createGeminiClient, parseModelChain, type LlmClient } from "../server/src/triage/llm.js";
import { triage, TriageCache } from "../server/src/triage/triageService.js";
import { runAiEvalWithPacing } from "./eval/aiRunner.js";
import { loadLabelledSet } from "./eval/dataset.js";
import { writeReport } from "./eval/report.js";

export { parseRpmDelayMs, runAiEvalWithPacing, type AiEvalPacingOptions } from "./eval/aiRunner.js";
export {
  loadLabelledSet,
  scoreItem,
  type ItemScore,
  type LabelledExpected,
  type LabelledItem,
  type LabelledSet
} from "./eval/dataset.js";
export {
  collectMismatchedIds,
  confusionMatrix,
  isStrictUrgencyHit,
  summarizePerLanguage,
  summarizeRecords,
  type AggregateMetrics,
  type ItemEvalRecord,
  type LanguageMetrics,
  type MismatchedIdsByMetric,
  type PerLanguageMetrics
} from "./eval/metrics.js";

/** Gemini client from .env, or null (with an error) when the key or models are missing. */
function aiClientFromEnv(): LlmClient | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const models = parseModelChain({
    GEMINI_MODELS: process.env.GEMINI_MODELS,
    GEMINI_MODEL: process.env.GEMINI_MODEL,
    GEMINI_FALLBACK_MODEL: process.env.GEMINI_FALLBACK_MODEL
  });
  if (!apiKey || models.length === 0) {
    console.error("Missing GEMINI_API_KEY or GEMINI_MODELS/GEMINI_MODEL in .env for --ai eval");
    process.exitCode = 1;
    return null;
  }
  return createGeminiClient(apiKey, models, { thinking: process.env.GEMINI_THINKING });
}

async function main(): Promise<void> {
  const mode: "ai" | "offline" = process.argv.slice(2).includes("--ai") ? "ai" : "offline";
  const dataset = loadLabelledSet();
  let output;
  if (mode === "ai") {
    const llm = aiClientFromEnv();
    if (llm === null) {
      return;
    }
    output = await runAiEvalWithPacing(dataset.items, llm);
  } else {
    output = await triage(
      dataset.items.map((item) => item.text),
      null,
      { cache: new TriageCache({ maxEntries: 0 }) }
    );
  }
  console.log(`Saved summary to ${writeReport(dataset, output, mode)}`);
}

const isMain =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  void main();
}
