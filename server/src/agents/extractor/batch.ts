// One Extractor batch call: send up to 4 messages, validate the JSON with Zod, keep only
// reports whose id was in the batch. A bad answer gets one more try.
import { geminiExtractorSchema } from "../../triage/geminiSchema.js";
import {
  isBreakerFailureError,
  isRateLimitFailFastError,
  type LlmClient
} from "../../triage/llm.js";
import { buildUserContent, type PromptMessageItem } from "../../triage/promptBuilder.js";
import { type ExtractedReport, ExtractorResponseSchema } from "../../triage/schema.js";

const MAX_PARSE_ATTEMPTS = 2;
const MAX_LOGGED_ERROR_CHARS = 200;
const MAX_LOGGED_ISSUE_CHARS = 240;
/** Assumed number of busy models when an error doesn't say (two-model chain). */
const DEFAULT_BUSY_MODEL_COUNT = 2;

/** Success with reports and model, or a failure classified for the circuit breaker. */
export type BatchAttemptOutcome =
  | { ok: true; reports: Map<string, ExtractedReport>; modelUsed: string }
  | { ok: false; breakerFailure: boolean; rateLimited: boolean; busyModelCount: number };

/** A failure that neither trips the breaker nor counts as a rate limit. */
export function neutralFailure(): BatchAttemptOutcome {
  return { ok: false, breakerFailure: false, rateLimited: false, busyModelCount: 0 };
}

/** What a batch call needs besides the messages. */
export interface BatchCall {
  label: string;
  system: string;
  llm: LlmClient;
  signal: AbortSignal;
  timeoutMs: number;
}

/** Short log text for an error, with the API key redacted. */
export function formatSafeError(err: unknown): string {
  const errName = err instanceof Error ? err.name : typeof err;
  const status =
    typeof err === "object" && err !== null && "status" in err && typeof err.status === "number"
      ? err.status
      : undefined;
  const rawMessage = err instanceof Error ? err.message : String(err);
  const apiKey = process.env.GEMINI_API_KEY;
  const redacted =
    apiKey && apiKey.length > 0 ? rawMessage.split(apiKey).join("[REDACTED]") : rawMessage;
  const message = redacted.replace(/\s+/g, " ").trim().slice(0, MAX_LOGGED_ERROR_CHARS);
  if (
    errName === "TimeoutError" ||
    errName === "AbortError" ||
    message.toLowerCase().includes("timeout")
  ) {
    return "timeout";
  }
  return status !== undefined
    ? `status=${status} ${message}`.trim()
    : `${errName} ${message}`.trim();
}

function busyModelCount(err: unknown): number {
  if (
    typeof err === "object" &&
    err !== null &&
    "busyModelCount" in err &&
    typeof err.busyModelCount === "number"
  ) {
    return err.busyModelCount;
  }
  return DEFAULT_BUSY_MODEL_COUNT;
}

function callFailure(err: unknown): BatchAttemptOutcome {
  return {
    ok: false,
    breakerFailure: isBreakerFailureError(err),
    rateLimited: isRateLimitFailFastError(err),
    busyModelCount: busyModelCount(err)
  };
}

/** Parses and validates the answer; null (after logging) when it is unusable. */
function parseReports(
  rawText: string,
  validIds: ReadonlySet<string>,
  log: string
): Map<string, ExtractedReport> | null {
  try {
    const validated = ExtractorResponseSchema.safeParse(JSON.parse(rawText) as unknown);
    if (!validated.success) {
      const issues = validated.error.issues
        .slice(0, 3)
        .map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
        .join("; ")
        .replace(/\s+/g, " ")
        .slice(0, MAX_LOGGED_ISSUE_CHARS);
      console.warn(`${log} failed: ZodError ${issues}`);
      return null;
    }
    const byId = new Map<string, ExtractedReport>();
    for (const report of validated.data.reports) {
      if (validIds.has(report.id) && !byId.has(report.id)) {
        byId.set(report.id, report);
      }
    }
    return byId;
  } catch (err) {
    console.warn(`${log} failed: ${formatSafeError(err)}`);
    return null;
  }
}

/**
 * Extracts one batch. A call error ends the batch at once (the model chain already retried);
 * an invalid answer is retried once.
 */
export async function extractBatch(
  batch: readonly PromptMessageItem[],
  call: BatchCall
): Promise<BatchAttemptOutcome> {
  const user = buildUserContent(batch);
  const validIds = new Set(batch.map((item) => item.id));
  for (let attempt = 1; attempt <= MAX_PARSE_ATTEMPTS; attempt++) {
    if (call.signal.aborted) {
      return neutralFailure();
    }
    let response: { text: string; modelUsed: string };
    try {
      response = await call.llm.generateJson({
        system: call.system,
        user,
        jsonSchema: geminiExtractorSchema,
        timeoutMs: call.timeoutMs,
        signal: call.signal
      });
    } catch (err) {
      console.warn(
        `[extractor] batch=${call.label} attempt=${attempt} failed: ${formatSafeError(err)}`
      );
      return callFailure(err);
    }
    const log = `[extractor] model=${response.modelUsed} batch=${call.label} attempt=${attempt}`;
    const reports = parseReports(response.text, validIds, log);
    if (reports !== null) {
      return { ok: true, reports, modelUsed: response.modelUsed };
    }
  }
  return neutralFailure();
}
