// Asks the AI whether each candidate pair is the same incident. Any failure or invalid
// answer means "no AI verdicts" and the deterministic rules decide instead.
import { z } from "zod";
import { geminiDeduperSchema } from "../../triage/geminiSchema.js";
import { buildUserContent, loadPrompt } from "../../triage/promptBuilder.js";
import type { ExtractedReport } from "../../triage/schema.js";
import {
  DEDUPER_VERSION,
  type AiVerdict,
  type DeduperCandidatePair,
  type DeduperItemInput,
  type DeduperRunOptions
} from "./types.js";

const DEDUPER_TIMEOUT_MS = 20_000;
const MAX_LOGGED_ERROR_CHARS = 200;

const DeduperVerdictSchema = z
  .object({
    pairId: z.string().min(1).max(30),
    same: z.boolean(),
    reason: z.string().trim().min(1).max(240)
  })
  .strict();

const DeduperResponseSchema = z
  .object({
    verdicts: z.array(DeduperVerdictSchema).max(100)
  })
  .strict();

/** AI verdicts by pair id; `usedAi` is false when the AI was off, failed or answered badly. */
export interface AiVerdicts {
  usedAi: boolean;
  model?: string;
  byPair: Map<string, AiVerdict>;
}

function escapeTagContent(text: string): string {
  return text.replace(/</g, "＜").replace(/>/g, "＞");
}

function describeItem(item: DeduperItemInput): Record<string, unknown> {
  const report: ExtractedReport = item.report;
  return {
    id: item.id,
    text: buildUserContent([{ id: item.id, text: item.maskedText }]),
    location: report.location ? escapeTagContent(report.location) : null,
    peopleCount: report.peopleCount,
    injuries: report.injuries.map(escapeTagContent),
    urgency: report.urgency
  };
}

/** Pairs as JSON inside <pairs> tags; citizen text stays inside <message> tags (data only). */
export function buildDeduperUserContent(pairs: readonly DeduperCandidatePair[]): string {
  const payload = pairs.map((p) => ({
    pairId: p.pairId,
    a: describeItem(p.a),
    b: describeItem(p.b)
  }));
  return `<pairs>\n${JSON.stringify(payload)}\n</pairs>`;
}

/** Calls the AI once for all pairs, validating the answer with Zod. */
export async function fetchAiVerdicts(
  pairs: readonly DeduperCandidatePair[],
  options: DeduperRunOptions
): Promise<AiVerdicts> {
  const none: AiVerdicts = { usedAi: false, byPair: new Map() };
  if (!options.useAi || options.llm === null) {
    return none;
  }
  try {
    const response = await options.llm.generateJson({
      system: loadPrompt("deduper", DEDUPER_VERSION),
      user: buildDeduperUserContent(pairs),
      jsonSchema: geminiDeduperSchema,
      timeoutMs: options.timeoutMs ?? DEDUPER_TIMEOUT_MS,
      signal: options.signal
    });
    const validated = DeduperResponseSchema.safeParse(JSON.parse(response.text) as unknown);
    if (!validated.success) {
      console.warn("[deduper] invalid AI schema, using deterministic fallback");
      return none;
    }
    const byPair = new Map(
      validated.data.verdicts.map((v) => [v.pairId, { same: v.same, reason: v.reason }])
    );
    return { usedAi: true, model: response.modelUsed, byPair };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[deduper] AI failed: ${msg.slice(0, MAX_LOGGED_ERROR_CHARS)}`);
    return none;
  }
}
