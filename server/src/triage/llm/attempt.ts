// One Gemini call with its own timeout, linked to the caller's abort signal.
import type { GenerateContentConfig } from "@google/genai";
import { abortError } from "./errors.js";
import type { ModelThinkingPref } from "./thinking.js";

/** The SDK call we depend on; tests replace it with a fake. */
export type GenerateContentFn = (params: {
  model: string;
  contents: string;
  config: GenerateContentConfig;
}) => Promise<{ text?: string }>;

/** What a single attempt sends. */
export interface AttemptRequest {
  model: string;
  system: string;
  user: string;
  jsonSchema: object;
  signal?: AbortSignal;
  timeoutMs: number;
  includeSchema: boolean;
  thinking: ModelThinkingPref;
}

function buildConfig(req: AttemptRequest, abortSignal: AbortSignal): GenerateContentConfig {
  const config: GenerateContentConfig = {
    systemInstruction: req.system,
    responseMimeType: "application/json",
    temperature: 0,
    abortSignal
  };
  if (req.includeSchema) {
    config.responseJsonSchema = req.jsonSchema;
  }
  if (req.thinking.mode === "level") {
    config.thinkingConfig = { thinkingLevel: req.thinking.level };
  }
  return config;
}

/**
 * Calls Gemini once. Rejects with an error marked `isAttemptTimeout` when our timer fires,
 * and aborts the HTTP request when either the timer or the caller's signal fires.
 * @returns the raw JSON text of the response (never empty)
 */
export async function invokeSingleAttempt(
  generateContent: GenerateContentFn,
  req: AttemptRequest
): Promise<string> {
  const controller = new AbortController();
  let timedOut = false;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const onOuterAbort = (): void => {
    controller.abort(req.signal?.reason ?? new Error("Request budget exceeded"));
  };

  if (req.signal) {
    if (req.signal.aborted) {
      throw abortError(req.signal);
    }
    req.signal.addEventListener("abort", onOuterAbort, { once: true });
  }

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timeoutId = setTimeout(() => {
      timedOut = true;
      const timeoutError = new Error(`Gemini request timed out after ${req.timeoutMs}ms`);
      controller.abort(timeoutError);
      reject(timeoutError);
    }, req.timeoutMs);
  });

  try {
    const call = generateContent({
      model: req.model,
      contents: req.user,
      config: buildConfig(req, controller.signal)
    });
    const response = await Promise.race([call, timeoutPromise]);
    if (!response.text) {
      throw new Error("Gemini returned an empty response");
    }
    return response.text;
  } catch (err) {
    if (timedOut) {
      throw Object.assign(err instanceof Error ? err : new Error("timeout"), {
        isAttemptTimeout: true
      });
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
    req.signal?.removeEventListener("abort", onOuterAbort);
  }
}
